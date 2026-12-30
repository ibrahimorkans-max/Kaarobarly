// Tijar for Windows: the same app as the phone, from a local copy of the web build,
// with silent printing to installed Windows printers (receipt, label and A4).
const { app, BrowserWindow, Menu, ipcMain, net, protocol, screen, session, shell } = require('electron');
const netSocket = require('node:net');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');

const WEB = path.join(__dirname, 'web');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

if (!app.requestSingleInstanceLock()) app.quit();

let win = null;

// Google and Facebook sign-in happens in the normal browser, which opens kaarobarly://social?code=... afterwards
if (app.isPackaged) app.setAsDefaultProtocolClient('kaarobarly');
function socialPage(argv) {
  const link = argv.find((a) => a.startsWith('kaarobarly://social'));
  if (!link) return null;
  try {
    const q = new URL(link).searchParams;
    return `app://kaarobarly/social?${new URLSearchParams({ code: q.get('code') || '', error: q.get('error') || '' })}`;
  } catch {
    return null;
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'Tijar',
    backgroundColor: '#EEF1FB',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadURL(socialPage(process.argv) || 'app://kaarobarly/');
  // links to WhatsApp, the shop page and the web open in the normal browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:|^mailto:|^tel:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://')) {
      e.preventDefault();
      void shell.openExternal(url);
    }
  });
}

app.whenReady().then(() => {
  // serve the web build; every unknown path is a screen of the app (index.html)
  protocol.handle('app', async (req) => {
    const { pathname } = new URL(req.url);
    let file = path.normalize(path.join(WEB, decodeURIComponent(pathname)));
    if (!file.startsWith(WEB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(WEB, 'index.html');
    // the same isolation headers as the web build, so the offline database can run
    const res = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(res.headers);
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
    if (file.endsWith('.html')) headers.set('Content-Type', 'text/html; charset=utf-8');
    return new Response(res.body, { status: res.status, headers });
  });

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Tijar',
        submenu: [
          { role: 'reload' },
          { role: 'togglefullscreen', label: 'Full screen (counter mode)' },
          { type: 'separator' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { role: 'resetZoom' },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
    ]),
  );

  ipcMain.handle('kb:printers', async () => {
    const list = await win.webContents.getPrintersAsync();
    return list.map((p) => ({ name: p.name, isDefault: !!p.isDefault }));
  });

  // print an HTML document: silently to the chosen printer, or with the Windows print dialog
  ipcMain.handle('kb:print', async (_e, html, opts = {}) => {
    if (typeof html !== 'string' || html.length > 20_000_000) throw new Error('Nothing to print');
    const job = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
    try {
      await job.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const options = {
        silent: !!opts.silent && !!opts.printer,
        deviceName: opts.printer || undefined,
        printBackground: true,
        margins: { marginType: 'none' },
        ...(opts.widthMicrons ? { pageSize: { width: opts.widthMicrons, height: opts.heightMicrons || 297000 } } : {}),
      };
      return await new Promise((resolve, reject) => job.webContents.print(options, (ok, reason) => (ok || reason === 'cancelled' ? resolve(ok) : reject(new Error(reason || 'Printing failed')))));
    } finally {
      job.destroy();
    }
  });

  // kitchen and receipt printers on the shop network: raw ESC/POS over TCP (usually port 9100).
  // Only addresses on the local network are allowed.
  const LAN = /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3}|[a-z0-9-]+(\.local)?)$/i;
  ipcMain.handle('kb:net-print', async (_e, host, port, base64) => {
    if (typeof host !== 'string' || !LAN.test(host)) throw new Error("Use the printer's address on the shop network, like 192.168.1.50.");
    const p = Number(port) || 9100;
    if (p < 1 || p > 65535) throw new Error('Port must be between 1 and 65535.');
    if (typeof base64 !== 'string' || base64.length > 8_000_000) throw new Error('Nothing to print');
    const bytes = Buffer.from(base64, 'base64');
    await new Promise((resolve, reject) => {
      const s = netSocket.createConnection({ host, port: p, timeout: 5000 }, () => s.end(bytes, () => resolve(true)));
      s.on('timeout', () => (s.destroy(), reject(new Error(`No answer from the printer at ${host}:${p}.`))));
      s.on('error', (err) => reject(new Error(`Could not reach the printer at ${host}:${p} (${err.code || err.message}).`)));
    });
    return true;
  });

  // USB scales (serial): the app asks for a port; the first one Windows lists is used
  session.defaultSession.on('select-serial-port', (event, ports, _wc, callback) => {
    event.preventDefault();
    callback(ports[0]?.portId ?? '');
  });
  // Electron allows permission checks by default; serial must also be allowed here explicitly
  session.defaultSession.setPermissionCheckHandler(() => true);
  session.defaultSession.setDevicePermissionHandler((d) => d.deviceType === 'serial');

  // the customer display: a second window, full screen on the second monitor when there is one
  let display = null;
  ipcMain.handle('kb:customer-display', async () => {
    if (display && !display.isDestroyed()) {
      display.focus();
      return true;
    }
    const other = screen.getAllDisplays().find((d) => d.id !== screen.getPrimaryDisplay().id);
    display = new BrowserWindow({
      title: 'Customer display',
      autoHideMenuBar: true,
      backgroundColor: '#0C2433',
      ...(other ? { x: other.bounds.x, y: other.bounds.y, fullscreen: true } : { width: 900, height: 600 }),
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    display.loadURL('app://kaarobarly/pos/display');
    display.on('closed', () => (display = null));
    return true;
  });

  createWindow();

  // "Tijar.exe --smoke": load the app, report what it sees, then quit (checks a build)
  if (process.argv.includes('--smoke')) {
    win.webContents.once('did-finish-load', () =>
      setTimeout(async () => {
        const r = await win.webContents.executeJavaScript('(async () => ({ title: document.title, text: document.body.innerText.slice(0, 120), bridge: typeof window.kaarobarlyDesktop, url: location.href, api: await fetch("https://kaarobarly.zhtrader.com/health").then((r) => r.status).catch((e) => String(e)), isolated: self.crossOriginIsolated }))()');
        const printers = await win.webContents.getPrintersAsync();
        console.log('SMOKE', JSON.stringify({ ...r, printers: printers.map((p) => p.name) }));
        app.quit();
      }, 8000),
    );
  }
});

app.on('second-instance', (_e, argv) => {
  if (win) {
    const page = socialPage(argv);
    if (page) win.loadURL(page);
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});
app.on('window-all-closed', () => app.quit());
