const { app, BrowserWindow, session, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const LIVE_URL = 'https://users-social-monetization-program-ebon.vercel.app';
const SESSION_PARTITION = 'persist:bosssocial';
const CHROME_WIN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Remove Electron / App name from global fallback User-Agent
app.userAgentFallback = CHROME_WIN_UA;

function isOAuthOrInternalUrl(rawUrl) {
  if (!rawUrl || rawUrl === 'about:blank') return true;
  if (rawUrl.startsWith(LIVE_URL) || rawUrl.startsWith('file://')) return true;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host === 'accounts.google.com' ||
      host.endsWith('.accounts.google.com') ||
      host === 'apis.google.com' ||
      host === 'oauth2.googleapis.com' ||
      host.endsWith('.firebaseapp.com') ||
      host.endsWith('.web.app') ||
      host.endsWith('.googleusercontent.com') ||
      host === 'appleid.apple.com'
    );
  } catch {
    return false;
  }
}

function configurePersistentSession() {
  const ses = session.fromPartition(SESSION_PARTITION);
  ses.setUserAgent(CHROME_WIN_UA);

  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const requestHeaders = { ...details.requestHeaders };
    requestHeaders['User-Agent'] = CHROME_WIN_UA;
    callback({ requestHeaders });
  });

  // Clear stale HTTP cache only (preserves cookies, IndexedDB & localStorage login state)
  ses.clearCache().catch(() => {});
  return ses;
}

function createWindow() {
  configurePersistentSession();

  const preloadPath = path.join(__dirname, 'preload.cjs');
  const hasPreload = fs.existsSync(preloadPath);

  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 650,
    title: 'Boss Social',
    backgroundColor: '#071917',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      partition: SESSION_PARTITION,
      ...(hasPreload ? { preload: preloadPath } : {}),
    },
  });

  win.webContents.setUserAgent(CHROME_WIN_UA);

  const localIndex = path.join(__dirname, '..', 'dist', 'index.html');
  win.loadURL(`${LIVE_URL}/?t=${Date.now()}`, { userAgent: CHROME_WIN_UA }).catch(() => {
    if (fs.existsSync(localIndex)) win.loadFile(localIndex);
  });

  win.webContents.on('did-fail-load', (_event, errorCode, _desc, validatedURL, isMainFrame) => {
    if (isMainFrame && errorCode !== -3 && validatedURL && validatedURL.startsWith('http')) {
      if (fs.existsSync(localIndex)) win.loadFile(localIndex);
    }
  });

  // Allow Google / Firebase OAuth popups inside child BrowserWindow sharing persist:bosssocial
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isOAuthOrInternalUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          minWidth: 420,
          minHeight: 540,
          parent: win,
          modal: false,
          autoHideMenuBar: true,
          backgroundColor: '#071917',
          title: 'Sign in with Google — Boss Social',
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            partition: SESSION_PARTITION,
          },
        },
      };
    }

    shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  // Ensure every created OAuth popup child window inherits the clean Windows Chrome User-Agent
  win.webContents.on('did-create-window', (childWin) => {
    childWin.webContents.setUserAgent(CHROME_WIN_UA);
    childWin.webContents.setWindowOpenHandler(({ url }) => {
      if (isOAuthOrInternalUrl(url)) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 520,
            height: 680,
            autoHideMenuBar: true,
            backgroundColor: '#071917',
            webPreferences: {
              nodeIntegration: false,
              contextIsolation: true,
              partition: SESSION_PARTITION,
            },
          },
        };
      }
      shell.openExternal(url).catch(() => {});
      return { action: 'deny' };
    });
  });
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
