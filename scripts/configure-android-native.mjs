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
  // 0. Always force-write live Vercel server.url into android/app/src/main/assets/capacitor.config.json
  const androidAssetsDir = path.join(androidAppDir, 'src', 'main', 'assets');
  fs.mkdirSync(androidAssetsDir, { recursive: true });
  const androidCapConfigPath = path.join(androidAssetsDir, 'capacitor.config.json');
  fs.writeFileSync(androidCapConfigPath, `${JSON.stringify(nextConfig, null, 2)}\n`, 'utf8');
  console.log(`Synced live Vercel server.url into ${androidCapConfigPath}.`);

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
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.codetrixstudio.capacitor.GoogleAuth.GoogleAuth;
import com.aparajita.capacitor.biometricauth.BiometricAuthNative;

public class MainActivity extends BridgeActivity {
  private void enforceFreshWebView() {
    try {
      if (this.bridge != null && this.bridge.getWebView() != null) {
        WebView webView = this.bridge.getWebView();
        webView.clearCache(true);
        WebSettings settings = webView.getSettings();
        if (settings != null) {
          settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        }
      }
    } catch (Exception ignored) {
      // Non-fatal fallback
    }
  }

  @Override
  public void onCreate(Bundle savedInstanceState) {
    registerPlugin(GoogleAuth.class);
    registerPlugin(BiometricAuthNative.class);
    super.onCreate(savedInstanceState);
    enforceFreshWebView();
  }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivityCode, 'utf8');
  console.log('Registered GoogleAuth & BiometricAuthNative plugins + WebView LOAD_NO_CACHE/clearCache in MainActivity.java.');

  // 5. Prioritize google() and mavenCentral() (with Google Maven mirror) before repo.maven.apache.org in android/build.gradle & android/settings.gradle
  const androidDir = path.join(ROOT, 'android');
  const prioritizeRepositories = (content) => {
    return content.replace(
      /repositories\s*\{([\s\S]*?)\}/g,
      (fullMatch, inner) => {
        if (inner.includes('maven-central.storage-download.googleapis.com')) {
          return fullMatch;
        }
        const cleanedLines = inner
          .split('\n')
          .map((l) => l.trimEnd())
          .filter((l) => {
            const t = l.trim();
            return t !== 'google()' && t !== 'mavenCentral()';
          })
          .join('\n');
        return `repositories {
        google()
        maven { url "https://maven-central.storage-download.googleapis.com/maven2/" }
        mavenCentral()${cleanedLines ? `\n${cleanedLines}` : ''}
    }`;
      }
    );
  };

  for (const gradleFile of ['build.gradle', 'settings.gradle']) {
    const targetPath = path.join(androidDir, gradleFile);
    if (fs.existsSync(targetPath)) {
      const original = fs.readFileSync(targetPath, 'utf8');
      const updated = prioritizeRepositories(original);
      if (updated !== original) {
        fs.writeFileSync(targetPath, updated, 'utf8');
        console.log(`Prioritized google() and mavenCentral() in android/${gradleFile}.`);
      }
    }
  }

  // Tune android/gradle.properties to reduce concurrent connection bursts (429 rate-limits)
  const androidGradlePropsPath = path.join(androidDir, 'gradle.properties');
  if (fs.existsSync(androidGradlePropsPath)) {
    let props = fs.readFileSync(androidGradlePropsPath, 'utf8');
    const tuningLines = [
      'org.gradle.daemon=false',
      'org.gradle.parallel=true',
      'systemProp.http.keepAlive=true',
      'systemProp.http.maxConnections=5',
    ];
    for (const line of tuningLines) {
      const key = line.split('=')[0];
      if (!props.includes(key)) {
        props += `${props.endsWith('\n') ? '' : '\n'}${line}\n`;
      }
    }
    fs.writeFileSync(androidGradlePropsPath, props, 'utf8');
  }

  // 6. Configure release signing, minifyEnabled true, and shrinkResources true in android/app/build.gradle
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
    // Enforce minifyEnabled true and shrinkResources true for lightweight release APK (~6-8 MB)
    if (/minifyEnabled\s+false/.test(gradle)) {
      gradle = gradle.replace(/minifyEnabled\s+false/g, 'minifyEnabled true');
    } else if (!/minifyEnabled\s+true/.test(gradle)) {
      gradle = gradle.replace(
        /buildTypes\s*\{\s*release\s*\{/,
        `buildTypes {\n        release {\n            minifyEnabled true`
      );
    }
    if (/shrinkResources\s+false/.test(gradle)) {
      gradle = gradle.replace(/shrinkResources\s+false/g, 'shrinkResources true');
    } else if (!/shrinkResources\s+true/.test(gradle)) {
      gradle = gradle.replace(
        /minifyEnabled\s+true/,
        `minifyEnabled true\n            shrinkResources true`
      );
    }
    // Inject dynamic versionCode & versionName for seamless over-the-air APK updates
    const runNum = Number(process.env.GITHUB_RUN_NUMBER || 1);
    const dynamicCode = 100 + runNum;
    const dynamicName = `2.4.${runNum}`;
    if (/versionCode\s+\d+/.test(gradle)) {
      gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${dynamicCode}`);
    }
    if (/versionName\s+"[^"]+"/.test(gradle)) {
      gradle = gradle.replace(/versionName\s+"[^"]+"/, `versionName "${dynamicName}"`);
    } else if (/defaultConfig\s*\{/.test(gradle)) {
      gradle = gradle.replace(
        /defaultConfig\s*\{/,
        `defaultConfig {\n        versionCode ${dynamicCode}\n        versionName "${dynamicName}"`
      );
    }

    fs.writeFileSync(appGradlePath, gradle, 'utf8');
    console.log(`Configured release signingConfig, minifyEnabled true, shrinkResources true, versionCode ${dynamicCode}, versionName "${dynamicName}" in android/app/build.gradle.`);
  }

  // 7. Preserve Capacitor, GoogleAuth & BiometricAuth classes under R8/ProGuard minification
  const proguardPath = path.join(androidAppDir, 'proguard-rules.pro');
  const keepRules = `
# Boss Social Capacitor Native Plugin Keep Rules
-keep class com.getcapacitor.** { *; }
-keep class com.codetrixstudio.capacitor.GoogleAuth.** { *; }
-keep class com.aparajita.capacitor.biometricauth.** { *; }
-keep class com.google.android.gms.** { *; }
-dontwarn com.google.android.gms.**
`;
  const existingProguard = fs.existsSync(proguardPath)
    ? fs.readFileSync(proguardPath, 'utf8')
    : '';
  if (!existingProguard.includes('com.codetrixstudio.capacitor.GoogleAuth')) {
    fs.writeFileSync(proguardPath, `${existingProguard.trimEnd()}\n${keepRules}`, 'utf8');
    console.log('Updated android/app/proguard-rules.pro with Capacitor plugin keep rules.');
  }
}
