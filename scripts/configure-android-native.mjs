import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const LIVE_URL = 'https://users-social-monetization-program-ebon.vercel.app';
const CHROME_MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

const capConfigPath = path.join(ROOT, 'capacitor.config.json');
let config = {};
if (fs.existsSync(capConfigPath)) {
  try {
    config = JSON.parse(fs.readFileSync(capConfigPath, 'utf8'));
  } catch {
    config = {};
  }
}

const nextConfig = {
  ...config,
  appId: 'com.bosssocial.app',
  appName: 'Boss Social',
  webDir: 'dist',
  overrideUserAgent: CHROME_MOBILE_UA,
  server: {
    ...(config.server || {}),
    url: LIVE_URL,
    cleartext: true,
    androidScheme: 'https',
    allowNavigation: ['*'],
  },
  android: {
    ...(config.android || {}),
    overrideUserAgent: CHROME_MOBILE_UA,
    allowMixedContent: true,
  },
};

fs.writeFileSync(capConfigPath, `${JSON.stringify(nextConfig, null, 2)}\n`, 'utf8');
console.log('Configured capacitor.config.json with Chrome Mobile UA & Vercel live URL.');

// Patch AndroidManifest.xml if android/ exists
const manifestPath = path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  if (!manifest.includes('android.permission.INTERNET')) {
    manifest = manifest.replace(
      '<application',
      '<uses-permission android:name="android.permission.INTERNET" />\n\n    <application'
    );
  }
  if (!manifest.includes('android:usesCleartextTraffic')) {
    manifest = manifest.replace(
      '<application',
      '<application\n        android:usesCleartextTraffic="true"'
    );
  }
  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Patched AndroidManifest.xml cleanly.');
}
