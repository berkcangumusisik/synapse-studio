// Recognizes mobile projects from their files. Nothing of the project is executed to find this out.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { get } from 'node:http';
import { join } from 'node:path';
import type { MobileApp } from '@shared/mobile';

const read = (path: string): string => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};
const json = (path: string): Record<string, unknown> => {
  try {
    return JSON.parse(read(path)) as Record<string, unknown>;
  } catch {
    return {};
  }
};
const folders = (path: string): string[] => {
  try {
    return readdirSync(path, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
};
const ID = /^[A-Za-z][\w-]*(\.[\w-]+)+$/;
const validId = (id: unknown): string | null => (typeof id === 'string' && ID.test(id) ? id : null);

export function readMobileApp(root: string): Omit<MobileApp, 'metro'> | null {
  if (/^\s*flutter\s*:/m.test(read(join(root, 'pubspec.yaml')))) {
    return { framework: 'flutter', devClient: false, ios: null, android: null, build: { ios: 'flutter run -d {device}', android: 'flutter run -d {device}' } };
  }
  const pkg = json(join(root, 'package.json'));
  const deps = { ...(pkg.dependencies as object | undefined), ...(pkg.devDependencies as object | undefined) } as Record<string, string>;
  if (!deps['react-native']) return null;
  const expo = Boolean(deps.expo);
  const devClient = expo && Boolean(deps['expo-dev-client']);

  const config = (json(join(root, 'app.json')).expo ?? {}) as { ios?: { bundleIdentifier?: string }; android?: { package?: string }; scheme?: string | string[] };
  const project = folders(join(root, 'ios')).find((name) => name.endsWith('.xcodeproj'));
  const bundleIds = [...read(join(root, 'ios', project ?? '', 'project.pbxproj')).matchAll(/PRODUCT_BUNDLE_IDENTIFIER = "?([^";]+)"?;/g)].map((m) => m[1]!);
  // Test targets have identifiers of their own, usually ending in "Tests"; an app may end in "test" too.
  const valid = bundleIds.map(validId).filter((id): id is string => id !== null);
  const bundleId = valid.find((id) => !/Tests$/.test(id)) ?? valid[0] ?? validId(config.ios?.bundleIdentifier);
  const gradle = read(join(root, 'android/app/build.gradle')) + read(join(root, 'android/app/build.gradle.kts'));
  const androidPackage = validId(/applicationId\s*=?\s*["']([^"']+)["']/.exec(gradle)?.[1]) ?? validId(config.android?.package);
  const schemes = [...read(join(root, 'android/app/src/main/AndroidManifest.xml')).matchAll(/android:scheme="([A-Za-z][\w+.-]*)"/g)].map((m) => m[1]!).filter((s) => !/^https?$/.test(s));
  const configured = [config.scheme].flat().find((s): s is string => typeof s === 'string' && /^[A-Za-z][\w+.-]*$/.test(s)) ?? null;

  const exec = existsSync(join(root, 'pnpm-lock.yaml')) ? 'pnpm exec' : existsSync(join(root, 'yarn.lock')) ? 'yarn' : existsSync(join(root, 'bun.lock')) || existsSync(join(root, 'bun.lockb')) ? 'bunx' : 'npx';
  return {
    framework: expo ? 'expo' : 'react-native',
    devClient,
    ios: bundleId ? { bundleId } : null,
    // Expo adds a scheme of its own for development builds; it is the safest to use.
    android: androidPackage ? { package: androidPackage, scheme: schemes.find((s) => s.startsWith('exp+')) ?? schemes[0] ?? configured } : null,
    build: expo
      ? { ios: `${exec} expo run:ios --no-bundler --device {device}`, android: `${exec} expo run:android --no-bundler --device {device}` }
      : { ios: `${exec} react-native run-ios --no-packager --udid {device}`, android: `${exec} react-native run-android --no-packager --deviceId {device}` },
  };
}

const real = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/** Metro answers /status and names the project it serves, so another project's bundler is never used. */
export function metroServes(port: number, root: string): Promise<boolean> {
  return new Promise((resolve) => {
    const request = get({ host: '127.0.0.1', port, path: '/status', timeout: 700 }, (res) => {
      let body = '';
      res.on('data', (d: Buffer) => (body = (body + d.toString()).slice(0, 200)));
      res.on('end', () => {
        const served = res.headers['x-react-native-project-root'];
        resolve(body.includes('packager-status:running') && typeof served === 'string' && real(served) === real(root));
      });
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(false));
  });
}

export async function detectMobile(root: string, devCommand: string | null, ports = [8081, 8082, 8083, 19000]): Promise<MobileApp | null> {
  const app = readMobileApp(root);
  if (!app) return null;
  if (app.framework === 'flutter') return { ...app, metro: null };
  const own = Number(/--port[= ](\d{2,5})/.exec(devCommand ?? '')?.[1]);
  const candidates = [...new Set([...(own ? [own] : []), ...ports])];
  const found = await Promise.all(candidates.map(async (port) => ((await metroServes(port, root)) ? port : null)));
  const port = found.find((p) => p !== null);
  return { ...app, metro: port ? `http://127.0.0.1:${port}` : null };
}
