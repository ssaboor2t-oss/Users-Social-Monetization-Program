const { app, BrowserWindow, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const LIVE_URL = 'https://users-social-monetization-program-ebon.vercel.app';

function createWindow() {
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
      partition: 'persist:bosssocial'
    }
  });

  const localIndex = path.join(__dirname, '..', 'dist', 'index.html');
  win.loadURL(LIVE_URL).catch(() => {
    if (fs.existsSync(localIndex)) win.loadFile(localIndex);
  });
  win.webContents.on('did-fail-load', () => {
    if (fs.existsSync(localIndex)) win.loadFile(localIndex);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(LIVE_URL) || url.startsWith('file://') || url.includes('google.com')) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
