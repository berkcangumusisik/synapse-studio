// Spike: record ONLY a preview webContents (tab capture) with MediaRecorder H.264 MP4, with pause/resume.
// An overlapping red window must not appear in the output; content shown while paused must not appear.
const { app, BrowserWindow, session, ipcMain } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const OUT = process.env.SPIKE_OUT;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const page = `<!doctype html><meta charset=utf-8><style>
html,body{margin:0;height:100%;background:#1e40ff;overflow:hidden;font:40px system-ui;color:#fff}
#box{position:absolute;top:40%;width:80px;height:80px;background:#fff;animation:m 1s linear infinite alternate}
@keyframes m{from{left:5%}to{left:80%}}</style><div id=box></div><p>Etkinlikler — İstanbul</p>`;

app.whenReady().then(async () => {
  const server = http.createServer((_, res) => { res.setHeader('content-type', 'text/html'); res.end(page); })
    .listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${server.address().port}/`;

  const preview = new BrowserWindow({ width: 390, height: 844, x: 100, y: 60, title: 'preview',
    webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  await preview.loadURL(url);
  // Unrelated window placed ON TOP of the preview: must not be captured.
  const overlay = new BrowserWindow({ width: 300, height: 300, x: 150, y: 300, alwaysOnTop: true, frame: false,
    focusable: false, backgroundColor: '#ff0000', webPreferences: { sandbox: true } });
  overlay.loadURL('data:text/html,<body style="background:red;margin:0"></body>');

  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => cb({ video: preview.webContents.mainFrame }));
  const recorder = new BrowserWindow({ show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } }); // spike only
  await recorder.loadURL(url + 'rec'); // secure context (localhost) needed for mediaDevices

  const result = { url };
  ipcMain.handle('save', (_e, buf) => { fs.writeFileSync(OUT, Buffer.from(buf)); return true; });
  result.support = await recorder.webContents.executeJavaScript(`({
    mp4avc1: MediaRecorder.isTypeSupported('video/mp4;codecs=avc1'),
    mp4: MediaRecorder.isTypeSupported('video/mp4'),
    webmH264: MediaRecorder.isTypeSupported('video/webm;codecs=h264') })`);
  const mime = process.env.SPIKE_MIME || (result.support.mp4avc1 ? 'video/mp4;codecs=avc1' : 'video/mp4');
  await recorder.webContents.executeJavaScript(`(async () => {
    window.stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
    window.chunks = [];
    window.rec = new MediaRecorder(stream, { mimeType: '${mime}', videoBitsPerSecond: Number(process.env.SPIKE_BPS || 4e6) });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.start(250); return stream.getVideoTracks()[0].getSettings();
  })()`).then((s) => (result.trackSettings = { width: s.width, height: s.height, frameRate: s.frameRate }));

  await wait(2000);                                                      // phase 1: blue, recorded
  await recorder.webContents.executeJavaScript('rec.pause()');
  await preview.webContents.executeJavaScript(`document.body.style.background='#00c000'`); // phase 2: green, paused
  await wait(2000);
  await preview.webContents.executeJavaScript(`document.body.style.background='#1e40ff'`);
  await wait(200);
  await recorder.webContents.executeJavaScript('rec.resume()');
  await wait(2000);                                                      // phase 3: blue, recorded
  result.mimeUsed = mime;
  await recorder.webContents.executeJavaScript(`new Promise((r) => { rec.onstop = async () => {
    const buf = await new Blob(chunks, { type: '${mime}' }).arrayBuffer();
    await require('electron').ipcRenderer.invoke('save', buf); stream.getTracks().forEach(t => t.stop()); r(); };
    rec.stop(); })`);
  console.log('SPIKE_RESULT ' + JSON.stringify(result));
  server.close(); app.quit();
}).catch((e) => { console.log('SPIKE_ERROR ' + (e?.stack ?? e)); app.exit(1); });
