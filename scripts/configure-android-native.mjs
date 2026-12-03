import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const APP_ID = 'com.aistudio.earndashboard.tzkqwm';
const LIVE_URL = 'https://users-social-monetization-program-ebon.vercel.app';
const SERVER_CLIENT_ID = '677915322754-eck6f84simtgq6dokvq1r4lqdnh83tq7.apps.googleusercontent.com';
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
  appId: APP_ID,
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
  plugins: {
    ...(config.plugins || {}),
    GoogleAuth: {
      scopes: ['profile', 'email'],
      serverClientId: SERVER_CLIENT_ID,
      clientId: SERVER_CLIENT_ID,
      androidClientId: SERVER_CLIENT_ID,
      forceCodeForRefreshToken: true,
    },
  },
};

fs.writeFileSync(capConfigPath, `${JSON.stringify(nextConfig, null, 2)}\n`, 'utf8');
console.log(`Configured capacitor.config.json for ${APP_ID} with GoogleAuth & Vercel live URL.`);

const androidAppDir = path.join(ROOT, 'android', 'app');
if (fs.existsSync(androidAppDir)) {
  // 1. Copy google-services.json into android/app/google-services.json
  const gsCandidates = [
    path.join(ROOT, 'google-services.json'),
    path.join(ROOT, 'public', 'assets', 'aistudio', 'google-services__2__59e1adb5.json'),
  ];
  const gsSrc = gsCandidates.find((p) => fs.existsSync(p));
  if (gsSrc) {
    fs.copyFileSync(gsSrc, path.join(androidAppDir, 'google-services.json'));
    console.log(`Copied ${path.basename(gsSrc)} to android/app/google-services.json.`);
  }

  // 2. Patch AndroidManifest.xml
  const manifestPath = path.join(androidAppDir, 'src', 'main', 'AndroidManifest.xml');
  if (fs.existsSync(manifestPath)) {
    let manifest = fs.readFileSync(manifestPath, 'utf8');
    const requiredPerms = [
      'android.permission.INTERNET',
      'android.permission.USE_BIOMETRIC',
      'android.permission.USE_FINGERPRINT',
    ];
    for (const perm of requiredPerms) {
      if (!manifest.includes(perm)) {
        manifest = manifest.replace(
          '<application',
          `<uses-permission android:name="${perm}" />\n    <application`
        );
      }
    }
    if (!manifest.includes('android:usesCleartextTraffic')) {
      manifest = manifest.replace(
        '<application',
        '<application\n        android:usesCleartextTraffic="true"'
      );
    }
    fs.writeFileSync(manifestPath, manifest, 'utf8');
    console.log('Patched AndroidManifest.xml with INTERNET, USE_BIOMETRIC, USE_FINGERPRINT & cleartext.');
  }

  // 3. Ensure server_client_id string resource exists in res/values/strings.xml
  const stringsPath = path.join(androidAppDir, 'src', 'main', 'res', 'values', 'strings.xml');
  if (fs.existsSync(stringsPath)) {
    let stringsXml = fs.readFileSync(stringsPath, 'utf8');
    if (!stringsXml.includes('server_client_id')) {
      stringsXml = stringsXml.replace(
        '</resources>',
        `    <string name="server_client_id">${SERVER_CLIENT_ID}</string>\n</resources>`
      );
      fs.writeFileSync(stringsPath, stringsXml, 'utf8');
      console.log('Added server_client_id to Android strings.xml.');
    }
  }

  // 4. Register GoogleAuth and BiometricAuthNative plugins explicitly in MainActivity.java
  const pkgPath = path.join(androidAppDir, 'src', 'main', 'java', ...APP_ID.split('.'));
  fs.mkdirSync(pkgPath, { recursive: true });
  const mainActivityPath = path.join(pkgPath, 'MainActivity.java');
  const mainActivityCode = `package ${APP_ID};

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.codetrixstudio.capacitor.GoogleAuth.GoogleAuth;
import com.aparajita.capacitor.biometricauth.BiometricAuthNative;

public class MainActivity extends BridgeActivity {
  @Override
  public void onCreate(Bundle savedInstanceState) {
    registerPlugin(GoogleAuth.class);
    registerPlugin(BiometricAuthNative.class);
    super.onCreate(savedInstanceState);
  }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivityCode, 'utf8');
  console.log('Registered GoogleAuth & BiometricAuthNative plugins in MainActivity.java.');

  // 5. Configure release signing in android/app/build.gradle if not present
  const appGradlePath = path.join(androidAppDir, 'build.gradle');
  if (fs.existsSync(appGradlePath)) {
    let gradle = fs.readFileSync(appGradlePath, 'utf8');
    if (!gradle.includes('signingConfigs')) {
      gradle = gradle.replace(
        '    buildTypes {',
        `    signingConfigs {
        release {
            storeFile file('release.keystore')
            storePassword 'bosssocial123'
            keyAlias 'bosssocial'
            keyPassword 'bosssocial123'
        }
    }
    buildTypes {`
      );
    }
    if (!gradle.includes('signingConfig signingConfigs.release')) {
      gradle = gradle.replace(
        /buildTypes\s*\{\s*release\s*\{/,
        `buildTypes {\n        release {\n            signingConfig signingConfigs.release`
      );
    }
    fs.writeFileSync(appGradlePath, gradle, 'utf8');
    console.log('Configured release signingConfig in android/app/build.gradle.');
  }
}
