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
  const fakes = createFakeAgents();
  fakes.configure({ claude: { writes: [{ path: 'src/price.ts', content: 'export const total = (items: any[]) =>\n  items.reduce((n, i) => n + (i.price?.amount ?? 0), 0);\n' }], doneText: 'Eksik fiyat artık 0 sayılıyor.' } });
  const repo = createRepo('mobile');
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'mobile', dependencies: { expo: '~54', 'react-native': '0.81', 'expo-dev-client': '~6' } }));
  mkdirSync(join(repo, 'ios/Mini.xcodeproj'), { recursive: true });
  writeFileSync(join(repo, 'ios/Mini.xcodeproj/project.pbxproj'), `PRODUCT_BUNDLE_IDENTIFIER = ${BUNDLE};\n`);
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'src/price.ts'), 'export const total = (items: any[]) =>\n  items.reduce((n, i) => n + i.price.amount, 0);\n');
  // Stands in for Metro: names its project, lists the app on the simulator and passes one crash on.
  writeFileSync(
    join(repo, 'metro.js'),
    `const { WebSocketServer } = require(${JSON.stringify(join(process.cwd(), 'node_modules/ws'))});
const server = require('http').createServer((q, r) => {
  r.setHeader('X-React-Native-Project-Root', __dirname);
  if (q.url === '/json/list') return r.end(JSON.stringify([{ deviceName: 'iPhone 17e', webSocketDebuggerUrl: 'ws://localhost:${PORT}/inspector/debug?device=a&page=1' }]));
  if (q.url === '/symbolicate') return r.end(JSON.stringify({ stack: [{ file: __dirname + '/src/price.ts', lineNumber: 2, methodName: 'total' }] }));
  r.end('packager-status:running');
}).listen(${PORT}, '127.0.0.1', () => console.log('Waiting on http://localhost:${PORT}'));
new WebSocketServer({ server }).on('connection', (s) => s.on('message', () => s.send(JSON.stringify({ method: 'Runtime.exceptionThrown', params: { exceptionDetails: { text: 'Uncaught', exception: { description: "TypeError: Cannot read property 'amount' of undefined\\n    at total (http://127.0.0.1:${PORT}/index.bundle:9:9)" } } } }))));`,
  );

  const sims = JSON.parse(simctl('list', 'devices', 'available', '-j')) as { devices: Record<string, { udid: string; name: string; state: string }[]> };
  const off = Object.entries(sims.devices).filter(([os]) => /iOS/.test(os)).flatMap(([, list]) => list).find((d) => /^iPhone \d+e$/.test(d.name) && d.state === 'Shutdown')!;
  const userData = mkdtempSync(join(tmpdir(), 'synapse-dev-'));
  const app = await electron.launch({ args: ['.'], env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SYNAPSE_USER_DATA: userData, SYNAPSE_TEST_QUIET: '1', SYNAPSE_TEST_PATH: fakes.path, SYNAPSE_TEST_PICK_FOLDER: repo } });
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

    // The app's crash appears with its place in the code; one click has it fixed, with permission as always.
    const errors = p.getByRole('complementary', { name: 'Uygulama hataları' });
    await expect(errors).toContainText("Cannot read property 'amount' of undefined", { timeout: 20_000 });
    await expect(errors).toContainText('src/price.ts:2');
    await expect(p.getByRole('tab', { name: 'Önizleme · 1 uygulama hatası' })).toBeVisible();
    await p.screenshot({ path: join('test-results', 'screenshots', '43-app-error-tr.png') });
    await errors.getByRole('button', { name: 'Düzelttir' }).click();
    await expect(p.getByRole('button', { name: 'Evet', exact: true })).toBeVisible({ timeout: 20_000 });
    expect(readFileSync(join(repo, 'src/price.ts'), 'utf8')).toContain('i.price.amount');
    expect(String(fakes.calls().find((c) => c.kind === 'turn')!.text)).toBe("TypeError: Cannot read property 'amount' of undefined\n\nBu hata uygulama iPhone 17e üzerinde çalışırken oluştu. Nedenini bul ve düzelt.\n\nYer: src/price.ts:2");
    await p.screenshot({ path: join('test-results', 'screenshots', '44-app-error-fix-tr.png') });
    await p.getByRole('button', { name: 'Evet', exact: true }).click();
    await expect(p.getByText('Eksik fiyat artık 0 sayılıyor.')).toBeVisible();
    expect(readFileSync(join(repo, 'src/price.ts'), 'utf8')).toContain('?? 0');

    // One row above the device: the bar is no taller than its buttons, and the rest is in its menu.
    const bar = (await p.getByRole('toolbar', { name: 'iPhone 17e' }).boundingBox())!;
    expect(bar.height).toBeLessThan(36);
    await p.getByRole('button', { name: 'Cihaz seçenekleri' }).click();
    await p.screenshot({ path: join('test-results', 'screenshots', '49-device-menu-tr.png') });
    await p.keyboard.press('Escape');

    // Editing on screen: the simulator's own picture is frozen, marked and sent on in the same chat.
    fakes.configure({ claude: { writes: [{ path: 'src/title.ts', content: 'export const size = 32;\n' }], doneText: 'Yazı büyüdü.' } });
    await p.getByRole('button', { name: 'Ekrandan düzenle' }).click();
    const box = (await p.getByTestId('mark-picture').boundingBox())!;
    await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await p.keyboard.type('Bu yazıyı büyüt');
    await p.screenshot({ path: join('test-results', 'screenshots', '47-mark-device-tr.png') });
    await p.keyboard.press('Enter');
    await expect(p.getByRole('button', { name: 'Evet', exact: true })).toBeVisible({ timeout: 20_000 });
    expect(fakes.calls().find((c) => c.kind === 'image')).toMatchObject({ mediaType: 'image/jpeg' });
    expect(String(fakes.calls().filter((c) => c.kind === 'turn').at(-1)!.text)).toBe('Bu yazıyı büyüt\n\nEkran görüntüsü iPhone 17e üzerinden. İstek kırmızı çerçeveyle işaretli yer için.');
    await expect(p.locator('[data-testid^="task-"]')).toHaveCount(1);
    const sent = p.getByRole('img', { name: 'İşaretlenen ekran görüntüsü' });
    await expect(sent).toBeVisible();
    // The app's orange background: it really is the simulator's screen.
    const [r, g, b] = await sent.evaluate((el) => {
      const img = el as HTMLImageElement;
      const canvas = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return [...ctx.getImageData(img.naturalWidth / 2, img.naturalHeight * 0.8, 1, 1).data];
    });
    expect(r! > 220 && g! > 110 && g! < 190 && b! < 90).toBe(true);
    await p.screenshot({ path: join('test-results', 'screenshots', '48-mark-device-sent-tr.png') });
  } finally {
    try { simctl('uninstall', off.udid, BUNDLE); } catch { /* never installed */ }
    await app.close(); // shuts down only the simulator Synapse started
  }
  await expect.poll(() => simctl('list', 'devices', 'booted').includes(off.udid), { timeout: 60_000 }).toBe(false);
});
