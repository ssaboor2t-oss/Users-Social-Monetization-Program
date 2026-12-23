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
    cleartext: false,
    androidScheme: 'https',
    allowNavigation: [
      'users-social-monetization-program-ebon.vercel.app',
      'localhost',
      '127.0.0.1',
    ],
  },
  android: {
    ...(config.android || {}),
    overrideUserAgent: CHROME_MOBILE_UA,
    allowMixedContent: false,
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
        '<application\n        android:usesCleartextTraffic="false"'
      );
    } else {
      manifest = manifest.replace(
        /android:usesCleartextTraffic="true"/g,
        'android:usesCleartextTraffic="false"'
      );
    }
    if (!manifest.includes('<queries>')) {
      const queriesXml = `    <queries>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <category android:name="android.intent.category.BROWSABLE" />
            <data android:scheme="https" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <category android:name="android.intent.category.BROWSABLE" />
            <data android:scheme="http" />
        </intent>
        <package android:name="com.google.android.youtube" />
        <package android:name="com.zhiliaoapp.musically" />
        <package android:name="com.ss.android.ugc.trill" />
        <package android:name="com.instagram.android" />
        <package android:name="com.facebook.katana" />
        <package android:name="com.facebook.lite" />
        <package android:name="com.whatsapp" />
        <package android:name="com.android.vending" />
        <package android:name="com.android.chrome" />
    </queries>\n\n    <application`;
      manifest = manifest.replace('<application', queriesXml);
    }
    fs.writeFileSync(manifestPath, manifest, 'utf8');
    console.log('Patched AndroidManifest.xml with permissions, cleartext, and Android 11+ <queries> for external apps.');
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

  // 4. Register GoogleAuth & BiometricAuthNative plugins + external URL interceptor in MainActivity.java
  const pkgPath = path.join(androidAppDir, 'src', 'main', 'java', ...APP_ID.split('.'));
  fs.mkdirSync(pkgPath, { recursive: true });
  const mainActivityPath = path.join(pkgPath, 'MainActivity.java');
  const mainActivityCode = `package ${APP_ID};

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Message;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;
import com.codetrixstudio.capacitor.GoogleAuth.GoogleAuth;
import com.aparajita.capacitor.biometricauth.BiometricAuthNative;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

public class MainActivity extends BridgeActivity {
  private static final Set<String> INTERNAL_HOSTS = new HashSet<>(Arrays.asList(
    "users-social-monetization-program-ebon.vercel.app",
    "localhost",
    "127.0.0.1",
    "appassets.androidplatform.net"
  ));

  private static final Set<String> EXTERNAL_APP_SCHEMES = new HashSet<>(Arrays.asList(
    "intent",
    "tiktok",
    "snssdk1233",
    "snssdk1180",
    "musically",
    "vnd.youtube",
    "youtube",
    "instagram",
    "fb",
    "fbapi",
    "whatsapp",
    "market",
    "mailto",
    "tel"
  ));

  private boolean shouldOpenExternally(Uri uri) {
    if (uri == null) return false;
    String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
    if (EXTERNAL_APP_SCHEMES.contains(scheme)) {
      return true;
    }
    if ("http".equals(scheme) || "https".equals(scheme)) {
      String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
      if (host.isEmpty()) return false;
      return !INTERNAL_HOSTS.contains(host);
    }
    return !("about".equals(scheme) || "blob".equals(scheme) || "data".equals(scheme) || "capacitor".equals(scheme));
  }

  private boolean launchExternalUrl(String rawUrl) {
    if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
    final String cleaned = rawUrl.trim();
    try {
      Uri uri = Uri.parse(cleaned);
      String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
      if ("javascript".equals(scheme) || "file".equals(scheme) || "data".equals(scheme)) {
        return false;
      }

      if ("intent".equals(scheme)) {
        Intent parsed = Intent.parseUri(cleaned, Intent.URI_INTENT_SCHEME);
        parsed.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        parsed.addCategory(Intent.CATEGORY_BROWSABLE);
        try {
          startActivity(parsed);
          return true;
        } catch (Exception ignored) {
          String fallbackUrl = parsed.getStringExtra("browser_fallback_url");
          if (fallbackUrl != null && !fallbackUrl.trim().isEmpty()) {
            Intent fallbackIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(fallbackUrl));
            fallbackIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(fallbackIntent);
            return true;
          }
        }
      }

      Intent viewIntent = new Intent(Intent.ACTION_VIEW, uri);
      viewIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      startActivity(viewIntent);
      return true;
    } catch (Exception ignored) {
      return false;
    }
  }

  private class BossSocialNativeBridge {
    @JavascriptInterface
    public boolean openUrl(String rawUrl) {
      final String target = rawUrl;
      runOnUiThread(() -> launchExternalUrl(target));
      return true;
    }
  }

  private void configureWebView() {
    try {
      if (this.bridge != null && this.bridge.getWebView() != null) {
        WebView webView = this.bridge.getWebView();
        webView.clearCache(true);
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);
        WebSettings settings = webView.getSettings();
        if (settings != null) {
          settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
          settings.setDomStorageEnabled(true);
          settings.setDatabaseEnabled(true);
          settings.setSupportMultipleWindows(true);
          settings.setJavaScriptCanOpenWindowsAutomatically(true);
        }

        // Direct JS -> Android OS Intent.ACTION_VIEW bridge (bypasses WebView navigation completely)
        webView.addJavascriptInterface(new BossSocialNativeBridge(), "BossSocialNative");

        // Intercept all external domains & custom app schemes via Android Intent.ACTION_VIEW
        this.bridge.setWebViewClient(new BridgeWebViewClient(this.bridge) {
          @Override
          public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request != null ? request.getUrl() : null;
            if (shouldOpenExternally(uri)) {
              launchExternalUrl(uri.toString());
              return true;
            }
            return super.shouldOverrideUrlLoading(view, request);
          }

          @Override
          @SuppressWarnings("deprecation")
          public boolean shouldOverrideUrlLoading(WebView view, String url) {
            if (url != null) {
              Uri uri = Uri.parse(url);
              if (shouldOpenExternally(uri)) {
                launchExternalUrl(url);
                return true;
              }
            }
            return super.shouldOverrideUrlLoading(view, url);
          }
        });

        // Also intercept window.open(..., '_blank') / target="_blank" without replacing the main WebView
        webView.setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
          @Override
          public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
            if (resultMsg != null && resultMsg.obj instanceof WebView.WebViewTransport) {
              WebView tempWebView = new WebView(MainActivity.this);
              tempWebView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest req) {
                  if (req != null && req.getUrl() != null) {
                    launchExternalUrl(req.getUrl().toString());
                  }
                  w.destroy();
                  return true;
                }

                @Override
                @SuppressWarnings("deprecation")
                public boolean shouldOverrideUrlLoading(WebView w, String url) {
                  if (url != null) {
                    launchExternalUrl(url);
                  }
                  w.destroy();
                  return true;
                }
              });
              WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
              transport.setWebView(tempWebView);
              resultMsg.sendToTarget();
              return true;
            }
            return super.onCreateWindow(view, isDialog, isUserGesture, resultMsg);
          }
        });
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
    configureWebView();
  }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivityCode, 'utf8');
  console.log('Registered GoogleAuth, BiometricAuthNative, BossSocialNative JS bridge & external URL interceptor in MainActivity.java.');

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
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
-dontwarn com.google.android.gms.**
`;
  const existingProguard = fs.existsSync(proguardPath)
    ? fs.readFileSync(proguardPath, 'utf8')
    : '';
  if (!existingProguard.includes('JavascriptInterface')) {
    fs.writeFileSync(proguardPath, `${existingProguard.trimEnd()}\n${keepRules}`, 'utf8');
    console.log('Updated android/app/proguard-rules.pro with Capacitor plugin & JavascriptInterface keep rules.');
  }
}
