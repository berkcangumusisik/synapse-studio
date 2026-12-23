// A mobile project on a real iOS simulator: asks to build when the app is missing, then starts the bundler and
// opens the app connected to it. Uses a tiny app of its own and a simulator that is off; it leaves both as found.
import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeAgents, createRepo } from '../helpers/fixtures';

const BUNDLE = 'dev.synapse.minitest';
const PORT = 8097;
const simctl = (...args: string[]) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8' }).trim();

/** Shows and saves its launch arguments. */
function buildApp(): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'synapse-mini-')), 'Mini.app');
  mkdirSync(dir);
  const source = join(dir, '..', 'main.swift');
  writeFileSync(
    source,
    `import UIKit
class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?
  func application(_ app: UIApplication, didFinishLaunchingWithOptions o: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    let args = CommandLine.arguments.dropFirst().joined(separator: " ")
    try? args.write(to: FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("args.txt"), atomically: true, encoding: .utf8)
    let label = UILabel(); label.numberOfLines = 0; label.textAlignment = .center; label.font = .boldSystemFont(ofSize: 24); label.text = "Mini\\n" + args; label.backgroundColor = .systemOrange
    let c = UIViewController(); c.view = label
    window = UIWindow(frame: UIScreen.main.bounds); window!.rootViewController = c; window!.makeKeyAndVisible()
    return true
  }
}
UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(AppDelegate.self))
`,
  );
  writeFileSync(join(dir, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${BUNDLE}</string><key>CFBundleExecutable</key><string>Mini</string><key>CFBundleName</key><string>Mini</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleVersion</key><string>1</string><key>CFBundleShortVersionString</key><string>1</string><key>MinimumOSVersion</key><string>17.0</string><key>UILaunchScreen</key><dict/></dict></plist>`);
  execFileSync('xcrun', ['-sdk', 'iphonesimulator', 'swiftc', '-target', 'arm64-apple-ios17.0-simulator', source, '-o', join(dir, 'Mini')]);
  execFileSync('codesign', ['-s', '-', '--force', dir], { stdio: 'ignore' });
  return dir;
}

test('an Expo project opens as its own app, not as a web page', async () => {
  const mini = buildApp();
  const repo = createRepo('mobile');
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'mobile', dependencies: { expo: '~54', 'react-native': '0.81', 'expo-dev-client': '~6' } }));
  mkdirSync(join(repo, 'ios/Mini.xcodeproj'), { recursive: true });
  writeFileSync(join(repo, 'ios/Mini.xcodeproj/project.pbxproj'), `PRODUCT_BUNDLE_IDENTIFIER = ${BUNDLE};\n`);
  // Stands in for Metro: answers /status for this project only.
  writeFileSync(join(repo, 'metro.js'), `require('http').createServer((q, r) => { r.setHeader('X-React-Native-Project-Root', __dirname); r.end('packager-status:running'); }).listen(${PORT}, '127.0.0.1', () => console.log('Waiting on http://localhost:${PORT}'));`);

  const sims = JSON.parse(simctl('list', 'devices', 'available', '-j')) as { devices: Record<string, { udid: string; name: string; state: string }[]> };
  const off = Object.entries(sims.devices).filter(([os]) => /iOS/.test(os)).flatMap(([, list]) => list).find((d) => /^iPhone \d+e$/.test(d.name) && d.state === 'Shutdown')!;
  const userData = mkdtempSync(join(tmpdir(), 'synapse-dev-'));
  const app = await electron.launch({ args: ['.'], env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: userData, SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: createFakeAgents().path, SYNAPSE_TEST_PICK_FOLDER: repo } });
  try {
    const p = await app.firstWindow();
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.getByRole('button', { name: /^Türkçe/ }).click();
    await p.getByRole('button', { name: 'Repo bağla' }).click();
    await p.getByRole('button', { name: 'Yerel klasör seç…' }).click();
    await expect(p.getByRole('textbox', { name: /^Test komutu/ })).toBeVisible();
    await p.evaluate(async (command) => {
      const [r] = await window.synapse.request('repos.list', undefined);
      await window.synapse.request('repos.update', { id: r!.id, devCommand: command });
    }, `node metro.js --port ${PORT}`);
    await p.reload();
    await p.getByRole('tab', { name: 'Önizleme' }).click();
    await expect(p.getByText(/Expo projesi/)).toBeVisible();
    await expect(p.getByTestId('metro')).toContainText('Metro kapalı');
    await p.getByRole('button', { name: /Tümünü göster/ }).click();
    await p.screenshot({ path: join('test-results', 'screenshots', '40-mobile-tr.png') });

    // Boots the simulator, starts the bundler, finds the app missing and offers the build command.
    await p.getByTestId(`run-${off.udid}`).getByRole('button', { name: 'Başlat ve aç' }).click();
    const build = p.getByRole('region', { name: /yüklü değil/ });
    await expect(build).toContainText(`npx expo run:ios --no-bundler --device ${off.udid}`, { timeout: 300_000 });
    await expect(p.getByTestId('metro')).toContainText(`127.0.0.1:${PORT}`);
    await p.screenshot({ path: join('test-results', 'screenshots', '41-mobile-build-tr.png') });

    // Installed: one click opens it with the bundler's address, without a confirmation on the device.
    simctl('install', off.udid, mini);
    await p.getByTestId(`run-${off.udid}`).getByRole('button', { name: 'Uygulamayı aç' }).click();
    await expect(p.getByTestId('device-frame')).toBeVisible({ timeout: 60_000 });
    const args = () => readFileSync(join(simctl('get_app_container', off.udid, BUNDLE, 'data'), 'Documents/args.txt'), 'utf8');
    await expect.poll(() => { try { return args(); } catch { return ''; } }, { timeout: 30_000 }).toBe(`--initialUrl http://127.0.0.1:${PORT}`);
    await p.waitForTimeout(3000);
    await p.screenshot({ path: join('test-results', 'screenshots', '42-mobile-live-tr.png') });
    await expect(p.getByRole('button', { name: 'Uygulamayı yeniden aç' })).toBeEnabled();
  } finally {
    try { simctl('uninstall', off.udid, BUNDLE); } catch { /* never installed */ }
    await app.close(); // shuts down only the simulator Synapse started
  }
  await expect.poll(() => simctl('list', 'devices', 'booted').includes(off.udid), { timeout: 60_000 }).toBe(false);
});
