// Processus principal Electron du Reliability Virtual Office (mode démonstration).
//
// Point d'entrée DISTINCT de l'application upstream (src/main/index.ts) : il n'active ni le Hive,
// ni les terminaux, ni Slack, tunnels, webhooks, télémétrie ou mise à jour automatique. Il ouvre une
// seule fenêtre sandboxée qui charge l'écran RVO. Aucune capacité système n'est exposée au renderer.
// Lancement : `npm run rvo:electron` (après `npm ci`).
import { app, BrowserWindow, session, shell } from 'electron';
import { join } from 'node:path';

const APP_ID = 'tn.gabes.methodes.rvo.demo';

function isAllowedUrl(url: string, devUrl: string | undefined): boolean {
  if (devUrl) return url.startsWith(devUrl);
  return url.startsWith('file://');
}

function createWindow(): void {
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  const win = new BrowserWindow({
    width: 1366,
    height: 800,
    minWidth: 1024,
    minHeight: 640,
    title: 'Reliability Virtual Office — démonstration',
    backgroundColor: '#1b2940',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/rvo.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false
    }
  });
  win.once('ready-to-show', () => win.show());

  // Navigation externe et nouvelles fenêtres bloquées par défaut.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!isAllowedUrl(url, devUrl)) e.preventDefault(); });
  win.webContents.on('will-redirect', (e, url) => { if (!isAllowedUrl(url, devUrl)) e.preventDefault(); });
  // Pause du rendu quand la fenêtre est réduite (économie d'énergie) : géré par Chromium
  // (backgroundThrottling par défaut) et par la scène (visibilitychange).

  if (devUrl) void win.loadURL(`${devUrl.replace(/\/$/, '')}/rvo.html`);
  else void win.loadFile(join(__dirname, '../renderer/rvo.html'));
}

app.setAppUserModelId(APP_ID);
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (e) => e.preventDefault());
});

void app.whenReady().then(() => {
  // Aucune permission (caméra, micro, notifications, géolocalisation…) n'est accordée.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  // En mode démonstration, aucune requête réseau sortante n'est autorisée hors du renderer local.
  session.defaultSession.webRequest.onBeforeRequest((details, cb) => {
    const u = details.url;
    const local = u.startsWith('file://') || u.startsWith('devtools://') || u.startsWith('data:') || u.startsWith('blob:') ||
      /^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u);
    cb({ cancel: !local });
  });
  void shell; // shell.openExternal n'est volontairement jamais utilisé.
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
