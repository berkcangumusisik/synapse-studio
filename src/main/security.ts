// Security baseline applied to every web contents the app creates.
import { app, session, type WebContents } from 'electron';

export function isAllowedAppUrl(url: string, devServerUrl: string | undefined): boolean {
  if (devServerUrl) {
    const dev = new URL(devServerUrl);
    try {
      const target = new URL(url);
      return target.origin === dev.origin && (dev.hostname === '127.0.0.1' || dev.hostname === 'localhost');
    } catch {
      return false;
    }
  }
  return url.startsWith('file://');
}

export function applySecurityBaseline(
  devServerUrl: string | undefined,
  isPreview: (contents: WebContents) => boolean = () => false,
  allowCapture: (contents: WebContents | null, permission: string) => boolean = () => false,
): void {
  // No web permission (camera, microphone, notifications, geolocation…) is granted, except screen capture
  // of a preview while the user has armed a recording in the main window.
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => callback(allowCapture(wc, permission)));
  session.defaultSession.setPermissionCheckHandler((wc, permission) => allowCapture(wc, permission));

  app.on('web-contents-created', (_event, contents: WebContents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Previews apply their own, stricter loopback/prototype rules (see preview.ts).
    contents.on('will-navigate', (event, url) => {
      if (!isPreview(contents) && !isAllowedAppUrl(url, devServerUrl)) event.preventDefault();
    });
    contents.on('will-redirect', (event, url) => {
      if (!isPreview(contents) && !isAllowedAppUrl(url, devServerUrl)) event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });
}
