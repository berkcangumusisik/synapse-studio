// Screen recordings of exactly one target (or a side-by-side comparison of chosen previews), never the
// whole desktop. Web previews are captured frame-accurately from their own web contents in the renderer;
// iOS Simulator and Android Emulator record only the device screen with their own tools. Everything is
// normalised to a phone-compatible H.264 MP4 with the user's own ffmpeg. Temporary files are app-owned and
// removed after export or discard.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DeviceTarget } from '@shared/recording';
import { agentEnv, findExecutables, resolveLoginPath } from '../core/agents/env';

const run = (file: string, args: string[], env: NodeJS.ProcessEnv, timeout = 120_000) =>
  new Promise<{ code: number; stdout: string; stderr: string }>((res) => {
    execFile(file, args, { env, timeout, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) =>
      res({ code: error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1) : 0, stdout: String(stdout), stderr: String(stderr) }),
    );
  });

export interface TranscodeOptions {
  trimStart?: number;
  trimEnd?: number;
}

/** Normalises any input to H.264 High, yuv420p, 30 fps, even dimensions, faststart, no audio. */
export function transcodeArgs(inputs: string[], output: string, options: TranscodeOptions = {}, listFile?: string): string[] {
  const args = ['-v', 'error', '-y'];
  if (inputs.length > 1 && listFile) args.push('-f', 'concat', '-safe', '0', '-i', listFile);
  else args.push('-i', inputs[0]!);
  if (options.trimStart && options.trimStart > 0) args.push('-ss', options.trimStart.toFixed(3));
  if (options.trimEnd && options.trimEnd > 0) args.push('-to', options.trimEnd.toFixed(3));
  args.push(
    '-map', '0:v:0',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=30,format=yuv420p',
    '-c:v', 'h264_videotoolbox', '-profile:v', 'high', '-b:v', '8M',
    '-an', '-movflags', '+faststart', output,
  );
  return args;
}

interface DeviceSession {
  id: string;
  target: DeviceTarget;
  dir: string;
  segments: string[];
  current: ChildProcess | null;
  currentFile: string | null;
}

export class Recorder {
  private ffmpeg: string | null | undefined;
  private devices = new Map<string, DeviceSession>();

  constructor(private root: () => string) {}

  private dir(id: string): string {
    const dir = join(this.root(), id);
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  async env(): Promise<NodeJS.ProcessEnv> {
    return agentEnv(await resolveLoginPath({ tools: true }));
  }

  /** The user's own ffmpeg, if installed. Synapse does not ship or install one. */
  async findFfmpeg(): Promise<string | null> {
    if (this.ffmpeg !== undefined) return this.ffmpeg;
    const [found] = await findExecutables('ffmpeg', await resolveLoginPath({ tools: true }));
    this.ffmpeg = found?.path ?? null;
    return this.ffmpeg;
  }

  /** Web recording: the renderer's VP9 WebM → H.264 MP4 (trimmed). Returns the MP4 bytes path. */
  async transcodeWeb(webm: Buffer, options: TranscodeOptions): Promise<string> {
    const ffmpeg = await this.findFfmpeg();
    if (!ffmpeg) throw new Error('ffmpeg_missing');
    const dir = this.dir(randomUUID());
    const input = join(dir, 'capture.webm');
    const output = join(dir, 'recording.mp4');
    writeFileSync(input, webm);
    const result = await run(ffmpeg, transcodeArgs([input], output, options), await this.env(), 300_000);
    rmSync(input, { force: true });
    if (result.code !== 0 || !existsSync(output)) throw new Error(`transcode_failed: ${result.stderr.slice(-300)}`);
    return output;
  }

  // ---- devices ----------------------------------------------------------------------------------

  /** Booted iOS simulators and running Android emulators. Nothing is booted or installed here. */
  async listDevices(): Promise<DeviceTarget[]> {
    const env = await this.env();
    const targets: DeviceTarget[] = [];
    const sims = await run('/usr/bin/xcrun', ['simctl', 'list', 'devices', 'booted', '-j'], env, 15_000);
    if (sims.code === 0) {
      try {
        const data = JSON.parse(sims.stdout) as { devices: Record<string, { udid: string; name: string; state: string }[]> };
        for (const [runtime, list] of Object.entries(data.devices))
          for (const d of list) if (d.state === 'Booted') targets.push({ kind: 'ios', id: d.udid, name: `${d.name} (${runtime.split('.').pop()?.replace(/-/g, ' ')})` });
      } catch {
        /* no simulators */
      }
    }
    const [adb] = await findExecutables('adb', env.PATH ?? '');
    if (adb) {
      const list = await run(adb.path, ['devices'], env, 15_000);
      for (const line of list.stdout.split('\n').slice(1)) {
        const [serial, state] = line.trim().split(/\s+/);
        if (serial && state === 'device' && serial.startsWith('emulator-')) targets.push({ kind: 'android', id: serial, name: serial });
      }
    }
    return targets;
  }

  /** Starts a new device recording; pause/resume are separate segments joined at the end. */
  async startDevice(target: DeviceTarget): Promise<string> {
    const id = randomUUID();
    const session: DeviceSession = { id, target, dir: this.dir(id), segments: [], current: null, currentFile: null };
    this.devices.set(id, session);
    await this.startSegment(session);
    return id;
  }

  private async startSegment(session: DeviceSession): Promise<void> {
    const env = await this.env();
    const n = session.segments.length + 1;
    if (session.target.kind === 'ios') {
      const file = join(session.dir, `segment-${n}.mov`);
      session.currentFile = file;
      session.current = spawn('/usr/bin/xcrun', ['simctl', 'io', session.target.id, 'recordVideo', '--codec=h264', '--force', file], { env, stdio: 'ignore' });
    } else {
      // The emulator's own recorder writes VP9 WebM on the host with wall-clock timing (spike S5).
      const [adb] = await findExecutables('adb', env.PATH ?? '');
      if (!adb) throw new Error('adb_missing');
      const file = join(session.dir, `segment-${n}.webm`);
      session.currentFile = file;
      session.current = spawn(adb.path, ['-s', session.target.id, 'emu', 'screenrecord', 'start', '--time-limit', '1800', file], { env, stdio: 'ignore' });
    }
  }

  private async stopSegment(session: DeviceSession): Promise<void> {
    const file = session.currentFile;
    const child = session.current;
    session.current = null;
    session.currentFile = null;
    if (!file) return;
    if (session.target.kind === 'ios') {
      await new Promise<void>((res) => {
        if (!child || child.exitCode !== null) return res();
        child.once('exit', () => res());
        child.kill('SIGINT'); // simctl finishes writing on SIGINT
        setTimeout(() => res(), 15_000);
      });
    } else {
      const env = await this.env();
      const [adb] = await findExecutables('adb', env.PATH ?? '');
      if (adb) await run(adb.path, ['-s', session.target.id, 'emu', 'screenrecord', 'stop'], env, 15_000);
      await new Promise((r) => setTimeout(r, 800));
    }
    if (existsSync(file) && statSync(file).size > 0) session.segments.push(file);
  }

  async pauseDevice(id: string): Promise<void> {
    const session = this.devices.get(id);
    if (session?.current) await this.stopSegment(session);
  }

  async resumeDevice(id: string): Promise<void> {
    const session = this.devices.get(id);
    if (session && !session.current) await this.startSegment(session);
  }

  /** Stops and joins all segments into one MP4; returns its path (inside the app's recordings folder). */
  async finishDevice(id: string, options: TranscodeOptions = {}): Promise<string> {
    const session = this.devices.get(id);
    if (!session) throw new Error('recording_not_found');
    if (session.current) await this.stopSegment(session);
    if (session.segments.length === 0) throw new Error('nothing_recorded');
    return this.join(session.segments, session.dir, options);
  }

  /** Joins segments (each normalised first, so different encoders concatenate cleanly) and trims. */
  async join(segments: string[], dir: string, options: TranscodeOptions = {}): Promise<string> {
    const ffmpeg = await this.findFfmpeg();
    if (!ffmpeg) throw new Error('ffmpeg_missing');
    const env = await this.env();
    const normalised: string[] = [];
    for (const [i, segment] of segments.entries()) {
      const out = join(dir, `norm-${i + 1}.mp4`);
      const r = await run(ffmpeg, transcodeArgs([segment], out), env, 300_000);
      if (r.code !== 0) throw new Error(`transcode_failed: ${r.stderr.slice(-300)}`);
      normalised.push(out);
    }
    const output = join(dir, 'recording.mp4');
    if (normalised.length === 1 && !options.trimStart && !options.trimEnd) {
      writeFileSync(output, readFileSync(normalised[0]!));
      return output;
    }
    const list = join(dir, 'segments.txt');
    writeFileSync(list, normalised.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));
    const r = await run(ffmpeg, transcodeArgs(normalised, output, options, normalised.length > 1 ? list : undefined), env, 300_000);
    if (r.code !== 0) throw new Error(`transcode_failed: ${r.stderr.slice(-300)}`);
    return output;
  }

  /** Removes a recording's temporary folder; only paths inside the app's recordings folder. */
  discard(path: string): void {
    const root = resolve(this.root());
    const target = resolve(path);
    const folder = target.startsWith(root + '/') ? join(root, target.slice(root.length + 1).split('/')[0]!) : null;
    if (folder) rmSync(folder, { recursive: true, force: true });
  }

  discardDevice(id: string): void {
    const session = this.devices.get(id);
    if (!session) return;
    session.current?.kill('SIGINT');
    rmSync(session.dir, { recursive: true, force: true });
    this.devices.delete(id);
  }

  /** Crash leftovers older than a day. */
  cleanup(): void {
    try {
      for (const name of readdirSync(this.root())) {
        const p = join(this.root(), name);
        if (Date.now() - statSync(p).mtimeMs > 24 * 3600 * 1000) rmSync(p, { recursive: true, force: true });
      }
    } catch {
      /* nothing to clean */
    }
  }
}

/** Duration, size and codec of a recording, via ffprobe next to ffmpeg. */
export async function probe(ffmpeg: string, file: string, env: NodeJS.ProcessEnv): Promise<{ codec: string; width: number; height: number; duration: number } | null> {
  const ffprobe = ffmpeg.replace(/ffmpeg$/, 'ffprobe');
  const r = await run(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height:format=duration', '-of', 'json', file], env, 30_000);
  if (r.code !== 0) return null;
  const data = JSON.parse(r.stdout) as { streams: { codec_name: string; width: number; height: number }[]; format: { duration: string } };
  const s = data.streams[0];
  return s ? { codec: s.codec_name, width: s.width, height: s.height, duration: Number(data.format.duration) } : null;
}
