// Real iOS Simulators and Android Emulators inside Synapse: listed from the installed SDKs, booted only when
// the user asks, shown live in the app, and shut down only if Synapse started them. Android receives taps,
// swipes, text and keys through adb; iOS has no supported input API, so its window opens for interaction.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeviceInfo, DeviceInput } from '@shared/recording';
import type { MobileApp, RunAppResult } from '@shared/mobile';
import { agentEnv, findExecutables, resolveLoginPath } from '../core/agents/env';

const run = (file: string, args: string[], env: NodeJS.ProcessEnv, timeout = 60_000, encoding: 'utf8' | 'buffer' = 'utf8') =>
  new Promise<{ code: number; stdout: string; raw: Buffer }>((res) => {
    execFile(file, args, { env, timeout, maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' }, (error, stdout) => {
      const raw = stdout as unknown as Buffer;
      res({ code: error ? 1 : 0, stdout: encoding === 'utf8' ? raw.toString('utf8') : '', raw });
    });
  });

export class DeviceHub {
  /** Devices this app booted; only these are shut down by Synapse. */
  private started = new Set<string>();
  private emulatorProcesses = new Map<string, ChildProcess>();
  private shotDir = mkdtempSync(join(tmpdir(), 'synapse-device-'));

  async env(): Promise<NodeJS.ProcessEnv> {
    const path = await resolveLoginPath({ tools: true });
    const sdk = join(homedir(), 'Library/Android/sdk');
    return { ...agentEnv(`${path}:${join(sdk, 'platform-tools')}:${join(sdk, 'emulator')}`), ANDROID_SDK_ROOT: sdk };
  }

  private async tool(name: string): Promise<string | null> {
    const env = await this.env();
    return (await findExecutables(name, env.PATH ?? ''))[0]?.path ?? null;
  }

  async list(): Promise<DeviceInfo[]> {
    const env = await this.env();
    const devices: DeviceInfo[] = [];
    const sims = await run('/usr/bin/xcrun', ['simctl', 'list', 'devices', 'available', '-j'], env, 20_000);
    if (sims.code === 0) {
      try {
        const data = JSON.parse(sims.stdout) as { devices: Record<string, { udid: string; name: string; state: string }[]> };
        for (const [runtime, list] of Object.entries(data.devices)) {
          const os = runtime.split('.').pop()!.replace(/-/g, ' ').replace(/^iOS (\d+) (\d+)/, 'iOS $1.$2');
          if (!/iOS/.test(os)) continue;
          for (const d of list) devices.push({ kind: 'ios', id: d.udid, name: d.name, os, running: d.state === 'Booted', startedBySynapse: this.started.has(d.udid), interactive: false });
        }
      } catch {
        /* no simulators */
      }
    }
    const emulator = await this.tool('emulator');
    const adb = await this.tool('adb');
    if (emulator) {
      const avds = (await run(emulator, ['-list-avds'], env, 20_000)).stdout.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('INFO'));
      const running = new Map<string, string>();
      if (adb) {
        for (const line of (await run(adb, ['devices'], env, 15_000)).stdout.split('\n').slice(1)) {
          const [serial, state] = line.trim().split(/\s+/);
          if (!serial?.startsWith('emulator-') || state !== 'device') continue;
          const name = (await run(adb, ['-s', serial, 'emu', 'avd', 'name'], env, 10_000)).stdout.split('\n')[0]?.trim();
          if (name) running.set(name, serial);
        }
      }
      for (const avd of avds) {
        const serial = running.get(avd);
        devices.push({ kind: 'android', id: serial ?? `avd:${avd}`, name: avd.replace(/_/g, ' '), os: 'Android', running: Boolean(serial), startedBySynapse: this.started.has(avd), interactive: true, avd });
      }
    }
    return devices;
  }

  /** Boots a device the user chose. Android runs headless: its screen and input live inside Synapse. */
  async boot(device: DeviceInfo, opts: { window?: boolean } = {}): Promise<void> {
    const env = await this.env();
    if (device.kind === 'ios') {
      const boot = async (limit: number) => {
        const r = await run('/usr/bin/xcrun', ['simctl', 'boot', device.id], env, 120_000);
        if (r.code === 0) this.started.add(device.id);
        // Someone else started it meanwhile: use it, but it is not ours to restart or shut down.
        else if (!(await this.list()).some((d) => d.id === device.id && d.running)) throw new Error('boot_failed');
        return (await run('/usr/bin/xcrun', ['simctl', 'bootstatus', device.id, '-b'], env, limit)).code === 0;
      };
      // Simulators sometimes hang while starting ("Waiting on System App"); a restart usually clears it.
      if (!(await boot(75_000))) {
        if (!this.started.has(device.id)) throw new Error('boot_timeout');
        await run('/usr/bin/xcrun', ['simctl', 'shutdown', device.id], env, 60_000);
        if (!(await boot(150_000))) throw new Error('boot_timeout');
      }
      if (opts.window) await this.openWindow(device);
      return;
    }
    const emulator = await this.tool('emulator');
    if (!emulator || !device.avd) throw new Error('android_sdk_missing');
    const args = ['-avd', device.avd, '-no-snapshot-save', '-no-boot-anim', '-no-audio'];
    if (!opts.window) args.push('-no-window');
    const child = spawn(emulator, args, { env, stdio: 'ignore', detached: true });
    child.unref();
    this.emulatorProcesses.set(device.avd, child);
    this.started.add(device.avd);
    const adb = await this.tool('adb');
    if (!adb) throw new Error('adb_missing');
    // Wait for this AVD to finish booting.
    const deadline = Date.now() + 240_000;
    while (Date.now() < deadline) {
      const found = (await this.list()).find((d) => d.kind === 'android' && d.avd === device.avd && d.running);
      if (found) {
        const done = (await run(adb, ['-s', found.id, 'shell', 'getprop', 'sys.boot_completed'], env, 10_000)).stdout.trim();
        if (done === '1') return;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw new Error('boot_timeout');
  }

  /** Shuts down a device only if Synapse booted it. */
  async shutdown(device: DeviceInfo): Promise<void> {
    const key = device.kind === 'ios' ? device.id : device.avd!;
    if (!this.started.has(key)) throw new Error('not_started_by_synapse');
    const env = await this.env();
    if (device.kind === 'ios') await run('/usr/bin/xcrun', ['simctl', 'shutdown', device.id], env, 60_000);
    else {
      const adb = await this.tool('adb');
      if (adb && device.running) await run(adb, ['-s', device.id, 'emu', 'kill'], env, 20_000);
      this.emulatorProcesses.delete(device.avd!);
    }
    this.started.delete(key);
  }

  async shutdownAllStarted(): Promise<void> {
    for (const d of await this.list()) if (d.running && d.startedBySynapse) await this.shutdown(d).catch(() => undefined);
  }

  async openWindow(device: DeviceInfo): Promise<void> {
    if (device.kind === 'ios') execFile('/usr/bin/open', ['-a', 'Simulator', '--args', '-CurrentDeviceUDID', device.id]);
  }

  /** One frame of the device screen (JPEG for iOS, PNG for Android). */
  async frame(device: DeviceInfo): Promise<{ mime: string; data: Buffer } | null> {
    const env = await this.env();
    if (device.kind === 'ios') {
      const file = join(this.shotDir, `${device.id}.jpg`);
      const r = await run('/usr/bin/xcrun', ['simctl', 'io', device.id, 'screenshot', '--type=jpeg', file], env, 15_000);
      if (r.code !== 0 || !existsSync(file)) return null;
      return { mime: 'image/jpeg', data: readFileSync(file) };
    }
    const adb = await this.tool('adb');
    if (!adb) return null;
    const r = await run(adb, ['-s', device.id, 'exec-out', 'screencap', '-p'], env, 15_000, 'buffer');
    return r.code === 0 && r.raw.length > 100 ? { mime: 'image/png', data: r.raw } : null;
  }

  /** Android input in device pixels. */
  async input(device: DeviceInfo, action: DeviceInput): Promise<void> {
    if (device.kind !== 'android') throw new Error('input_not_supported');
    const adb = await this.tool('adb');
    if (!adb) throw new Error('adb_missing');
    const env = await this.env();
    const r = Math.round;
    const args =
      action.type === 'tap'
        ? ['input', 'tap', String(r(action.x)), String(r(action.y))]
        : action.type === 'swipe'
          ? ['input', 'swipe', String(r(action.x1)), String(r(action.y1)), String(r(action.x2)), String(r(action.y2)), String(r(action.ms))]
          : action.type === 'text'
            ? ['input', 'text', action.text.replace(/ /g, '%s').replace(/[^\p{L}\p{N}%._@-]/gu, '')]
            : ['input', 'keyevent', { back: '4', home: '3', recents: '187' }[action.key]];
    await run(adb, ['-s', device.id, 'shell', ...args], env, 15_000);
  }

  /** Opens a local dev server address in the device's browser. Only loopback http URLs are allowed. */
  async openUrl(device: DeviceInfo, url: string): Promise<void> {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(parsed.hostname)) throw new Error('url_not_local');
    const port = parsed.port || '80';
    const env = await this.env();
    if (device.kind === 'ios') {
      // The simulator shares the Mac's network, so 127.0.0.1 is the Mac itself.
      await run('/usr/bin/xcrun', ['simctl', 'openurl', device.id, parsed.href], env, 15_000);
      return;
    }
    const adb = await this.tool('adb');
    if (!adb) throw new Error('adb_missing');
    // adb reverse maps the emulator's own 127.0.0.1:port to the Mac's port.
    await run(adb, ['-s', device.id, 'reverse', `tcp:${port}`, `tcp:${port}`], env, 15_000);
    await run(adb, ['-s', device.id, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `http://127.0.0.1:${port}${parsed.pathname}${parsed.search}`], env, 15_000);
  }

  private async installed(device: DeviceInfo, id: string): Promise<boolean> {
    const env = await this.env();
    if (device.kind === 'ios') {
      const r = await run('/usr/bin/xcrun', ['simctl', 'get_app_container', device.id, id], env, 20_000);
      // simctl may still name the folder of an app that was just removed.
      return r.code === 0 && existsSync(r.stdout.trim());
    }
    const adb = await this.tool('adb');
    if (!adb) throw new Error('adb_missing');
    return (await run(adb, ['-s', device.id, 'shell', 'pm', 'path', id], env, 20_000)).stdout.includes('package:');
  }

  /** Right after a boot or an install, devices answer wrongly or refuse to open apps for a few seconds. */
  private async settle(check: () => Promise<boolean>, tries: number): Promise<boolean> {
    for (let i = 0; i < tries; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 900));
      if (await check()) return true;
    }
    return false;
  }

  /**
   * Opens the project's own app on the device, connected to its bundler. The app is restarted if it is
   * already open, nothing is installed, and no other app is touched.
   */
  async runApp(device: DeviceInfo, app: MobileApp): Promise<RunAppResult> {
    if (app.framework === 'flutter') return 'not_installed'; // `flutter run` builds, installs and opens in one go
    if (!app.metro) return 'no_metro';
    const env = await this.env();
    const metro = new URL(app.metro);
    const expoGo = app.framework === 'expo' && !app.devClient;
    if (device.kind === 'ios') {
      const id = expoGo ? 'host.exp.Exponent' : app.ios?.bundleId;
      if (!id || !(await this.settle(() => this.installed(device, id), 3))) return 'not_installed';
      if (expoGo) {
        await run('/usr/bin/xcrun', ['simctl', 'openurl', device.id, `exp://127.0.0.1:${metro.port}`], env, 30_000);
        return 'opened';
      }
      // Given as a launch argument, the address needs no "Open in…?" confirmation on the simulator.
      const args = app.devClient ? ['--initialUrl', metro.origin] : [];
      const launch = async () => (await run('/usr/bin/xcrun', ['simctl', 'launch', '--terminate-running-process', device.id, id, ...args], env, 60_000)).code === 0;
      if (!(await this.settle(launch, 8))) throw new Error('launch_failed');
      return 'opened';
    }
    const adb = await this.tool('adb');
    if (!adb) throw new Error('adb_missing');
    const id = expoGo ? 'host.exp.exponent' : app.android?.package;
    if (!id || !(await this.settle(() => this.installed(device, id), 3))) return 'not_installed';
    const shell = (...args: string[]) => run(adb, ['-s', device.id, 'shell', ...args], env, 30_000);
    // The emulator's own 127.0.0.1 is mapped to this Mac's bundler.
    await run(adb, ['-s', device.id, 'reverse', `tcp:${metro.port}`, `tcp:${metro.port}`], env, 15_000);
    if (!expoGo) await shell('am', 'force-stop', id);
    const link = expoGo ? `exp://127.0.0.1:${metro.port}` : app.devClient && app.android?.scheme ? `${app.android.scheme}://expo-development-client/?url=${encodeURIComponent(metro.origin)}` : null;
    const r = link
      ? await shell('am', 'start', '-a', 'android.intent.action.VIEW', '-d', link, id)
      : await shell('monkey', '-p', id, '-c', 'android.intent.category.LAUNCHER', '1');
    if (r.code !== 0 || /Error:/.test(r.stdout)) throw new Error('launch_failed');
    return 'opened';
  }

  /** Device locale. Needs a restart of the device's UI, so the caller asks the user first. */
  async setLocale(device: DeviceInfo, locale: string): Promise<void> {
    const env = await this.env();
    const tag = locale.includes('-') ? locale : { tr: 'tr-TR', en: 'en-US', de: 'de-DE' }[locale] ?? locale;
    if (device.kind === 'ios') {
      const lang = tag.split('-')[0]!;
      await run('/usr/bin/xcrun', ['simctl', 'spawn', device.id, 'defaults', 'write', '-g', 'AppleLanguages', '-array', lang], env);
      await run('/usr/bin/xcrun', ['simctl', 'spawn', device.id, 'defaults', 'write', '-g', 'AppleLocale', '-string', tag.replace('-', '_')], env);
      // Restarting SpringBoard applies the language without rebooting the simulator.
      await run('/usr/bin/xcrun', ['simctl', 'spawn', device.id, 'launchctl', 'stop', 'com.apple.SpringBoard'], env);
      return;
    }
    const adb = await this.tool('adb');
    if (!adb) throw new Error('adb_missing');
    await run(adb, ['-s', device.id, 'shell', 'setprop', 'persist.sys.locale', tag], env);
    await run(adb, ['-s', device.id, 'shell', 'setprop', 'ctl.restart', 'zygote'], env);
  }

  dispose(): void {
    rmSync(this.shotDir, { recursive: true, force: true });
  }
}
