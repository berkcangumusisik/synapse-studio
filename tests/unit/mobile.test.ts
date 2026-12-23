import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { detectMobile, readMobileApp } from '../../src/core/mobile';

let dir: string;
let server: Server | null = null;
const put = (path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const deps = (d: Record<string, string>) => put('package.json', JSON.stringify({ dependencies: d }));
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'synapse-mobile-'));
});
afterEach(() => {
  server?.close();
  server = null;
  rmSync(dir, { recursive: true, force: true });
});

it('reads an Expo development build from its native projects', () => {
  deps({ expo: '~54', 'react-native': '0.81', 'expo-dev-client': '~6' });
  put('pnpm-lock.yaml', '');
  put('ios/App.xcodeproj/project.pbxproj', 'PRODUCT_BUNDLE_IDENTIFIER = com.example.appTests;\nPRODUCT_BUNDLE_IDENTIFIER = "com.example.app";\n');
  put('android/app/build.gradle', "android { defaultConfig { applicationId 'com.example.app' } }");
  put('android/app/src/main/AndroidManifest.xml', '<data android:scheme="https"/><data android:scheme="myapp"/><data android:scheme="exp+my-app"/>');
  expect(readMobileApp(dir)).toEqual({
    framework: 'expo',
    devClient: true,
    ios: { bundleId: 'com.example.app' },
    android: { package: 'com.example.app', scheme: 'exp+my-app' },
    build: { ios: 'pnpm exec expo run:ios --no-bundler --device {device}', android: 'pnpm exec expo run:android --no-bundler --device {device}' },
  });
});
it('keeps an app whose own identifier ends in "test"', () => {
  deps({ 'react-native': '0.81' });
  put('ios/A.xcodeproj/project.pbxproj', 'PRODUCT_BUNDLE_IDENTIFIER = dev.x.mytest;\nPRODUCT_BUNDLE_IDENTIFIER = dev.x.mytestTests;\n');
  expect(readMobileApp(dir)!.ios).toEqual({ bundleId: 'dev.x.mytest' });
});
it('reads app.json when there are no native folders, and ignores values that are not identifiers', () => {
  deps({ expo: '~54', 'react-native': '0.81' });
  put('app.json', JSON.stringify({ expo: { ios: { bundleIdentifier: 'com.example.go' }, android: { package: 'com.x; rm -rf /' } } }));
  expect(readMobileApp(dir)).toMatchObject({ devClient: false, ios: { bundleId: 'com.example.go' }, android: null });
});
it('tells web, React Native and Flutter projects apart', () => {
  deps({ react: '19' });
  expect(readMobileApp(dir)).toBeNull();
  deps({ 'react-native': '0.81' });
  expect(readMobileApp(dir)).toMatchObject({ framework: 'react-native', build: { ios: expect.stringContaining('react-native run-ios') } });
  put('pubspec.yaml', 'name: x\nflutter:\n  uses-material-design: true\n');
  expect(readMobileApp(dir)).toMatchObject({ framework: 'flutter' });
});
it('connects to the bundler of this project only', async () => {
  deps({ 'react-native': '0.81' });
  let root = '/somewhere/else';
  server = createServer((_req, res) => res.setHeader('X-React-Native-Project-Root', root).end('packager-status:running'));
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  expect((await detectMobile(dir, null, [port]))!.metro).toBeNull();
  root = dir;
  expect((await detectMobile(dir, null, [port]))!.metro).toBe(`http://127.0.0.1:${port}`);
  expect((await detectMobile(dir, `expo start --port ${port}`, []))!.metro).toBe(`http://127.0.0.1:${port}`);
});
