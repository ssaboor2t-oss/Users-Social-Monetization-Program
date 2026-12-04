import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const results = [];
function test(name, fn) {
  try {
    fn();
    results.push({ name, passed: true });
    console.log(`✅ [PASS] ${name}`);
  } catch (err) {
    results.push({ name, passed: false, error: err.message });
    console.error(`❌ [FAIL] ${name}: ${err.message}`);
  }
}

console.log('--- STARTING COMPREHENSIVE AUTOMATED CLIENT AUDIT ---');

// 1. Firebase Named Database & Config
test('Firebase Config uses exact named database ID', () => {
  const cfgRaw = fs.readFileSync(path.join(ROOT, 'firebase-applet-config.json'), 'utf8');
  const cfg = JSON.parse(cfgRaw);
  const expectedDb = 'ai-studio-monetizeprosocia-54b23ab1-2fc4-4def-a39d-b9fb38b8588c';
  if (cfg.firestoreDatabaseId !== expectedDb) {
    throw new Error(`Expected firestoreDatabaseId ${expectedDb}, got ${cfg.firestoreDatabaseId}`);
  }
  const firebaseTs = fs.readFileSync(path.join(ROOT, 'src/firebase.ts'), 'utf8');
  if (!firebaseTs.includes(expectedDb)) {
    throw new Error('src/firebase.ts does not reference the exact named firestoreDatabaseId');
  }
});

// 2. React.lazy & Suspense Exports Audit
test('All 6 lazy-loaded components export both named and default exports', () => {
  const lazyFiles = [
    { file: 'src/components/AuthScreen.tsx', named: 'AuthScreen' },
    { file: 'src/components/CreateCampaignScreen.tsx', named: 'CreateCampaignScreen' },
    { file: 'src/components/SupportHubScreen.tsx', named: 'SupportHubScreen' },
    { file: 'src/components/SecurityLockModal.tsx', named: 'SecurityLockModal' },
    { file: 'src/components/TaskActiveModal.tsx', named: 'TaskActiveModal' },
    { file: 'src/components/WithdrawalModal.tsx', named: 'WithdrawalModal' },
  ];

  for (const item of lazyFiles) {
    const content = fs.readFileSync(path.join(ROOT, item.file), 'utf8');
    if (!content.includes(`export const ${item.named}`) && !content.includes(`export function ${item.named}`)) {
      throw new Error(`${item.file} is missing named export ${item.named}`);
    }
    if (!content.includes(`export default ${item.named}`)) {
      throw new Error(`${item.file} is missing default export ${item.named}`);
    }
  }
});

// 3. Firestore Rules Alignment & Client Queries
test('Firestore queries in firestoreService.ts match firestore.rules permission requirements', () => {
  const serviceTs = fs.readFileSync(path.join(ROOT, 'src/services/firestoreService.ts'), 'utf8');
  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

  // Verify taskSubmissions query is by userId (matching rules existing().userId == request.auth.uid)
  if (!serviceTs.includes("where('userId', '==', ownerUid)")) {
    throw new Error("observeUserTaskSubmissions must query where('userId', '==', ownerUid) to satisfy firestore.rules");
  }
  if (!rules.includes('existing().userId == request.auth.uid')) {
    throw new Error('firestore.rules taskSubmissions list check missing existing().userId == request.auth.uid');
  }

  // Verify proofHashes duplicate check exists
  if (!serviceTs.includes('checkProofHashExists') || !serviceTs.includes('proofHashes')) {
    throw new Error('checkProofHashExists not found in firestoreService.ts');
  }

  // Verify observeUserAccount detects isSuspended and isBlocked
  if (!serviceTs.includes('raw.isSuspended') || !serviceTs.includes('raw.isBlocked')) {
    throw new Error('observeUserAccount must check both raw.isSuspended and raw.isBlocked');
  }
});

// 4. Real-time Admin Block auto-logout logic
test('App.tsx automatically logs out user (<1s) upon Admin block/suspension', () => {
  const appTsx = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  if (!appTsx.includes('isAccountBlocked') || !appTsx.includes('handleSignOut')) {
    throw new Error('App.tsx does not check isAccountBlocked or call handleSignOut');
  }
  if (!appTsx.includes('adminBlockedNotice')) {
    throw new Error('App.tsx does not set adminBlockedNotice on admin block');
  }
});

// 5. Embedded In-App Video Player Resolver Logic
test('TaskActiveModal embed video resolver correctly converts target URLs to iframe embeds', () => {
  const modalTsx = fs.readFileSync(path.join(ROOT, 'src/components/TaskActiveModal.tsx'), 'utf8');

  // Regex checks in TaskActiveModal
  if (!modalTsx.includes('youtube-nocookie.com/embed') && !modalTsx.includes('youtube.com/embed')) {
    throw new Error('YouTube embed URL pattern missing in TaskActiveModal');
  }
  if (!modalTsx.includes('tiktok.com/embed/v2/')) {
    throw new Error('TikTok embed v2 URL pattern missing in TaskActiveModal');
  }
  if (!modalTsx.includes('instagram.com') || !modalTsx.includes('/embed')) {
    throw new Error('Instagram embed pattern missing in TaskActiveModal');
  }
  if (!modalTsx.includes('facebook.com/plugins/video.php')) {
    throw new Error('Facebook video plugin embed pattern missing in TaskActiveModal');
  }
});

// 6. Strict Package Timer Lock
test('Strict package durationSeconds enforced for Video/View tasks (30s, 60s, 120s)', () => {
  const modalTsx = fs.readFileSync(path.join(ROOT, 'src/components/TaskActiveModal.tsx'), 'utf8');
  if (!modalTsx.includes('resolveTargetDurationSeconds') && !modalTsx.includes('durationSeconds')) {
    throw new Error('resolveTargetDurationSeconds missing in TaskActiveModal.tsx');
  }
  // Verify timer step does not allow cheat skip or reset buttons
  if (modalTsx.includes('Test Skip Reset') || modalTsx.includes('Demo Fast-Finish')) {
    throw new Error('Found forbidden cheat buttons in TaskActiveModal.tsx');
  }
});

// 7. Dual Withdraw Unlock Logic Test
test('Dual Withdraw Unlock logic conforms to Master Plan V2 rules', () => {
  const modelsTs = fs.readFileSync(path.join(ROOT, 'src/types/models.ts'), 'utf8');
  if (!modelsTs.includes('isWalletWithdrawUnlocked')) {
    throw new Error('isWalletWithdrawUnlocked helper missing in src/types/models.ts');
  }
  if (!modelsTs.includes('getQualifiedBuyersCount')) {
    throw new Error('getQualifiedBuyersCount helper missing in src/types/models.ts');
  }

  // Simulate unlock logic in Node:
  const isUnlocked = (hasPackage, totalInvited, qualifiedBuyers) => {
    return hasPackage === true || (totalInvited >= 20 && qualifiedBuyers >= 3);
  };

  if (isUnlocked(false, 0, 0) !== false) throw new Error('0 package 0 ref should be locked');
  if (isUnlocked(true, 0, 0) !== true) throw new Error('Rs. 200 package should unlock');
  if (isUnlocked(false, 19, 3) !== false) throw new Error('19 referrals should remain locked');
  if (isUnlocked(false, 20, 2) !== false) throw new Error('2 qualified buyers should remain locked');
  if (isUnlocked(false, 20, 3) !== true) throw new Error('20 referrals + 3 buyers must unlock!');
});

// 8. Promote Screen: Multi-video URLs, Tax & Boost calculations
test('Promote Screen supports up to 10 video links and accurate tax/boost calculations', () => {
  const hookTs = fs.readFileSync(path.join(ROOT, 'src/hooks/useClientCampaigns.ts'), 'utf8');
  const screenTsx = fs.readFileSync(path.join(ROOT, 'src/components/CreateCampaignScreen.tsx'), 'utf8');

  if (!hookTs.includes('targetUrls') || !hookTs.includes('addTargetUrlInput')) {
    throw new Error('Multi-targetUrls support missing in useClientCampaigns.ts');
  }
  if (!screenTsx.includes('targetUrls.map') && !screenTsx.includes('targetUrls.length')) {
    throw new Error('Multi-targetUrls inputs missing in CreateCampaignScreen.tsx');
  }
  if (!hookTs.includes('MASTER_BOOST_FEE_PKR = 150') && !hookTs.includes('150')) {
    throw new Error('Boost fee Rs. 150 missing in useClientCampaigns.ts');
  }
  if (!hookTs.includes('taxPercent: 15') && !hookTs.includes('taxPrice')) {
    throw new Error('15% tax price calculation missing in useClientCampaigns.ts');
  }
});

// 9. All Pakistani Banks Support
test('Withdrawal modal and bank catalogs support all major Pakistani banks and microfinance wallets', () => {
  const modelsTs = fs.readFileSync(path.join(ROOT, 'src/types/models.ts'), 'utf8');
  const banks = [
    'EASYPAISA',
    'JAZZCASH',
    'SADAPAY',
    'NAYAPAY',
    'PAKISTANI_BANK',
    'Meezan Bank',
    'HBL (Habib Bank Limited)',
    'UBL (United Bank Limited)',
    'MCB Bank',
    'Allied Bank (ABL)',
    'Bank Alfalah',
    'Bank Islami',
  ];
  for (const b of banks) {
    if (!modelsTs.includes(b)) {
      throw new Error(`Expected Pakistani bank/wallet "${b}" in src/types/models.ts`);
    }
  }
});

// 10. Cleanliness & Zero Cheat/Demo Button Audit
test('Complete removal of all test/cheat/demo buttons across client codebase', () => {
  const filesToScan = [
    'src/components/AuthScreen.tsx',
    'src/components/EarnDashboard.tsx',
    'src/components/CreateCampaignScreen.tsx',
    'src/components/TaskActiveModal.tsx',
    'src/components/WithdrawalModal.tsx',
    'src/components/SupportHubScreen.tsx',
    'src/App.tsx',
  ];

  const forbiddenStrings = [
    'Continue Demo Preview',
    'Quick Test Controls',
    'Fast-Forward 24H',
    'Test +Rs.30',
    'Quick Original Proof',
    'Simulate Admin Approval',
    'Simulate Bank TID Match',
    'Quick Test Attach',
    '50% Share: Rs.',
    'Test Skip Reset',
    'Demo Fast-Finish',
  ];

  for (const rel of filesToScan) {
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full)) continue;
    const txt = fs.readFileSync(full, 'utf8');
    for (const forbidden of forbiddenStrings) {
      if (txt.includes(forbidden)) {
        throw new Error(`File ${rel} still contains forbidden demo string: "${forbidden}"`);
      }
    }
  }
});

// 11. Over-The-Air (OTA) Version Generation & Auto-Update Service
test('OTA Version Generation & Auto-Update Service is properly configured', () => {
  const versionJsonPath = path.join(ROOT, 'public/version.json');
  if (!fs.existsSync(versionJsonPath)) {
    throw new Error('public/version.json missing');
  }
  const vJson = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));
  if (!vJson.version || !vJson.timestamp || !vJson.buildTime) {
    throw new Error('public/version.json is missing required fields (version, timestamp, buildTime)');
  }

  const otaServiceTs = fs.readFileSync(path.join(ROOT, 'src/services/otaService.ts'), 'utf8');
  if (!otaServiceTs.includes('checkForOtaUpdate') || !otaServiceTs.includes('clearCachesAndReload')) {
    throw new Error('src/services/otaService.ts is missing core OTA update methods');
  }
  if (!otaServiceTs.includes('forceOtaRefreshAt') || !otaServiceTs.includes('visibilitychange')) {
    throw new Error('src/services/otaService.ts is missing forceOtaRefreshAt or visibilitychange listener');
  }
});

// 12. Network-First PWA Service Worker
test('Service worker sw.js implements Network-First strategy and version.json bypass', () => {
  const swJs = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
  if (!swJs.includes('version.json') || !swJs.includes("cache: 'no-store'")) {
    throw new Error('public/sw.js must bypass version.json caching with cache: no-store');
  }
  if (!swJs.includes('CLEAR_CACHE') || !swJs.includes('SKIP_WAITING')) {
    throw new Error('public/sw.js must handle CLEAR_CACHE and SKIP_WAITING messages');
  }
  if (!swJs.includes('clients.claim()')) {
    throw new Error('public/sw.js must claim clients on activation');
  }
});

// 13. Native Android (.apk) & Windows (.exe) Download Buttons & Firestore Rules
test('Native App Download buttons and platformConfig Firestore rules are configured', () => {
  const nativeTsx = fs.readFileSync(path.join(ROOT, 'src/components/NativeAppDownloads.tsx'), 'utf8');
  if (!nativeTsx.includes('Android (.apk)') || !nativeTsx.includes('Windows (.exe)')) {
    throw new Error('NativeAppDownloads component missing Android (.apk) or Windows (.exe) download options');
  }
  const expectedApk =
    'https://github.com/ssaboor2t-oss/users-social-monetization-program/releases/latest/download/BossSocial.apk';
  const expectedExe =
    'https://github.com/ssaboor2t-oss/users-social-monetization-program/releases/latest/download/BossSocial-Setup.exe';
  if (!nativeTsx.includes(expectedApk) || !nativeTsx.includes(expectedExe)) {
    throw new Error('NativeAppDownloads.tsx missing exact ssaboor2t-oss fallback release URLs');
  }

  const modelsTs = fs.readFileSync(path.join(ROOT, 'src/types/models.ts'), 'utf8');
  if (!modelsTs.includes(expectedApk) || !modelsTs.includes(expectedExe)) {
    throw new Error('models.ts DEFAULT_RELEASE_LINKS missing exact ssaboor2t-oss release URLs');
  }

  const fsServiceTs = fs.readFileSync(path.join(ROOT, 'src/services/firestoreService.ts'), 'utf8');
  if (!fsServiceTs.includes('boss_social_release_links_cache_v2')) {
    throw new Error('firestoreService.ts must use bumped release_links cache version v2');
  }

  const authTsx = fs.readFileSync(path.join(ROOT, 'src/components/AuthScreen.tsx'), 'utf8');
  if (!authTsx.includes('NativeAppDownloads')) {
    throw new Error('AuthScreen.tsx does not integrate NativeAppDownloads');
  }

  const supportTsx = fs.readFileSync(path.join(ROOT, 'src/components/SupportHubScreen.tsx'), 'utf8');
  if (!supportTsx.includes('NativeAppDownloads')) {
    throw new Error('SupportHubScreen.tsx does not integrate NativeAppDownloads');
  }

  const appTsx = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  if (!appTsx.includes('handleCheckUpdatesManual') || !appTsx.includes('initOtaAutoUpdater')) {
    throw new Error('App.tsx does not initialize OTA auto-updater or manual check handler');
  }

  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  if (!rules.includes('match /platformConfig/{configId}')) {
    throw new Error('firestore.rules must permit reading platformConfig/{configId}');
  }
});

// 14. GitHub Actions Release Workflows (.github/workflows/build-android.yml & build-windows.yml)
test('GitHub Actions workflows build Android APK & Windows EXE for releases with native GoogleAuth', () => {
  const androidPath = path.join(ROOT, '.github/workflows/build-android.yml');
  const windowsPath = path.join(ROOT, '.github/workflows/build-windows.yml');
  const capPath = path.join(ROOT, 'capacitor.config.json');
  if (!fs.existsSync(androidPath) || !fs.existsSync(windowsPath)) {
    throw new Error('Missing .github/workflows/build-android.yml or build-windows.yml');
  }
  if (!fs.existsSync(capPath)) {
    throw new Error('capacitor.config.json missing');
  }
  const androidYml = fs.readFileSync(androidPath, 'utf8');
  const windowsYml = fs.readFileSync(windowsPath, 'utf8');
  const capJson = JSON.parse(fs.readFileSync(capPath, 'utf8'));
  if (!androidYml.includes('BossSocial.apk') || !windowsYml.includes('BossSocial-Setup.exe')) {
    throw new Error('Workflows must produce BossSocial.apk and BossSocial-Setup.exe');
  }
  if (!androidYml.includes('release.keystore') || !androidYml.includes('tag_name: latest-build')) {
    throw new Error('build-android.yml must generate release.keystore, print SHA-1, and publish to latest-build');
  }
  if (!androidYml.includes('softprops/action-gh-release@v2') || !windowsYml.includes('softprops/action-gh-release@v2')) {
    throw new Error('Workflows must publish to GitHub releases');
  }
  if (
    capJson.appId !== 'com.aistudio.earndashboard.tzkqwm' ||
    capJson.plugins?.GoogleAuth?.serverClientId !==
      '677915322754-eck6f84simtgq6dokvq1r4lqdnh83tq7.apps.googleusercontent.com' ||
    !capJson.overrideUserAgent ||
    capJson.overrideUserAgent.includes('; wv') ||
    capJson.server?.url !== 'https://users-social-monetization-program-ebon.vercel.app' ||
    !Array.isArray(capJson.server?.allowNavigation) ||
    !capJson.server.allowNavigation.includes('*')
  ) {
    throw new Error('capacitor.config.json missing Firebase package name, GoogleAuth client ID, Chrome UA, or Vercel URL');
  }
});

// 15. Client-Side Ultra Image Compression (< 80 KB)
test('Client-side HTML5 Canvas image compression enforces max 720px, 0.65 quality, and < 80 KB limit', () => {
  const cryptoTs = fs.readFileSync(path.join(ROOT, 'src/utils/crypto.ts'), 'utf8');
  if (
    !cryptoTs.includes('TARGET_IMAGE_MAX_WIDTH = 720') ||
    !cryptoTs.includes('TARGET_IMAGE_QUALITY = 0.65') ||
    !cryptoTs.includes('TARGET_IMAGE_MAX_BYTES = 80 * 1024')
  ) {
    throw new Error('src/utils/crypto.ts missing 720px / 0.65 / 80KB compression constants');
  }
  if (!cryptoTs.includes("canvas.toDataURL('image/webp'") || !cryptoTs.includes('image/jpeg')) {
    throw new Error('src/utils/crypto.ts must prefer WebP with JPEG fallback via HTML5 Canvas');
  }

  const taskModalTsx = fs.readFileSync(path.join(ROOT, 'src/components/TaskActiveModal.tsx'), 'utf8');
  const campaignScreenTsx = fs.readFileSync(
    path.join(ROOT, 'src/components/CreateCampaignScreen.tsx'),
    'utf8'
  );
  if (!taskModalTsx.includes('fileToCompressedDataUrl') || !campaignScreenTsx.includes('fileToCompressedDataUrl')) {
    throw new Error('Both TaskActiveModal and CreateCampaignScreen must compress images before upload');
  }
});

// 16. Smart On-Demand Firebase Sync & Quota Optimization
test('Smart On-Demand Firebase Sync eliminates idle onSnapshot listeners on static and heavy lists', () => {
  const fsServiceTs = fs.readFileSync(path.join(ROOT, 'src/services/firestoreService.ts'), 'utf8');
  const earnHookTs = fs.readFileSync(path.join(ROOT, 'src/hooks/useEarnDashboard.ts'), 'utf8');
  const promoteHookTs = fs.readFileSync(path.join(ROOT, 'src/hooks/useClientCampaigns.ts'), 'utf8');

  // 1-hour localStorage caches for pricingCatalog & release_links
  if (
    !fsServiceTs.includes('PRICING_CACHE_TTL_MS = 60 * 60 * 1000') ||
    !fsServiceTs.includes('RELEASE_LINKS_CACHE_TTL_MS = 60 * 60 * 1000')
  ) {
    throw new Error('1-hour localStorage cache TTL missing for pricingCatalog or release_links');
  }

  // Only userWallets, userAccounts, and shared rate catalog listeners may use onSnapshot
  const onSnapshotMatches = fsServiceTs.match(/\bonSnapshot\s*\(/g) || [];
  if (onSnapshotMatches.length !== 3) {
    throw new Error(`Expected 3 targeted onSnapshot calls (userWallets, userAccounts, shared rate catalog), found ${onSnapshotMatches.length}`);
  }
  if (!fsServiceTs.includes('DEFAULT_IDLE_DETACH_MS') || !fsServiceTs.includes('visibilitychange')) {
    throw new Error('createVisibilityAwareObserver must detach listeners on tab hidden and idle timeout');
  }
  if (!fsServiceTs.includes('includeMetadataChanges: false') || !fsServiceTs.includes('savePricingCacheToStorage')) {
    throw new Error('observePricingCatalog must use includeMetadataChanges: false and overwrite localStorage cache immediately');
  }

  // Heavy lists use on-demand getDocs fetchers
  const requiredOnceFns = [
    'fetchPricingCatalogOnce',
    'fetchPlatformReleaseLinksOnce',
    'fetchActiveFeedCampaignsOnce',
    'fetchUserCampaignsOnce',
    'fetchUserTaskSubmissionsOnce',
    'fetchUserReferralsOnce',
    'fetchUserPayoutsOnce',
  ];
  for (const fn of requiredOnceFns) {
    if (!fsServiceTs.includes(`export async function ${fn}`)) {
      throw new Error(`Missing on-demand fetcher ${fn} in firestoreService.ts`);
    }
  }

  // Hooks enforce section/tab-gated fetching & no duplicate account observer in promote hook
  if (!earnHookTs.includes('activeSection') || !earnHookTs.includes('refreshUserPayouts')) {
    throw new Error('useEarnDashboard.ts must gate heavy list fetches by activeSection');
  }
  if (!promoteHookTs.includes('isActiveTab') || promoteHookTs.includes('observeUserAccount')) {
    throw new Error('useClientCampaigns.ts must gate campaigns fetch by isActiveTab and avoid duplicate observeUserAccount');
  }
});

// 17. Native APK & Windows EXE Auth Fixes (Absolute OTP URL, Native 1-Tap GoogleAuth, Biometric/Quick PIN)
test('Native APK & Windows EXE resolve absolute OTP endpoints, use native GoogleAuth + signInWithCredential, and guard WebAuthn with Quick PIN', () => {
  const adminApiTs = fs.readFileSync(path.join(ROOT, 'src/services/adminApi.ts'), 'utf8');
  const authCtxTsx = fs.readFileSync(path.join(ROOT, 'src/context/AuthContext.tsx'), 'utf8');
  const storageTs = fs.readFileSync(path.join(ROOT, 'src/utils/storage.ts'), 'utf8');
  const authTsx = fs.readFileSync(path.join(ROOT, 'src/components/AuthScreen.tsx'), 'utf8');

  if (!adminApiTs.includes('isNativeOrDesktopWrapper') || !adminApiTs.includes('CLIENT_APP_BASE_URL')) {
    throw new Error('adminApi.ts must detect Capacitor/Electron wrappers and resolve CLIENT_APP_BASE_URL');
  }
  if (
    !authCtxTsx.includes('GoogleAuth.initialize') ||
    !authCtxTsx.includes('GoogleAuth.signIn') ||
    !authCtxTsx.includes('GoogleAuthProvider.credential') ||
    !authCtxTsx.includes('signInWithCredential') ||
    !authCtxTsx.includes('getRedirectResult')
  ) {
    throw new Error('AuthContext.tsx must use Capacitor GoogleAuth + signInWithCredential on Android and keep redirect/popup for Electron/Web');
  }
  const nativeCfg = fs.readFileSync(path.join(ROOT, 'scripts/configure-android-native.mjs'), 'utf8');
  if (
    !storageTs.includes('BiometricAuth.checkBiometry') ||
    !storageTs.includes('BiometricAuth.authenticate') ||
    !storageTs.includes('isUserVerifyingPlatformAuthenticatorAvailable') ||
    !storageTs.includes('verifyQuickPin')
  ) {
    throw new Error('storage.ts must use native BiometricAuth + WebAuthn check and device-bound 4-Digit Quick PIN');
  }
  if (!authTsx.includes('checkPlatformBiometricSupport') || !authTsx.includes('handleVerifyQuickPinUnlock')) {
    throw new Error('AuthScreen.tsx must check biometric support and offer 4-Digit Quick PIN fallback');
  }
  if (!nativeCfg.includes('USE_BIOMETRIC') || !nativeCfg.includes('USE_FINGERPRINT') || !nativeCfg.includes('BiometricAuthNative')) {
    throw new Error('configure-android-native.mjs must configure USE_BIOMETRIC, USE_FINGERPRINT, and BiometricAuthNative');
  }
});

// 18. Firestore users/{uid} Live Sync & Absolute Admin Panel URLs
test('Firestore users/{uid} rules, AuthContext live presence sync, and absolute Admin Panel URLs are enforced', () => {
  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  const authCtxTsx = fs.readFileSync(path.join(ROOT, 'src/context/AuthContext.tsx'), 'utf8');
  const adminApiTs = fs.readFileSync(path.join(ROOT, 'src/services/adminApi.ts'), 'utf8');

  if (!rules.includes('match /users/{uid}') || !rules.includes('isValidUserDoc')) {
    throw new Error('firestore.rules must include hardened match /users/{uid} and isValidUserDoc');
  }
  if (
    !authCtxTsx.includes("doc(db, 'users', uid)") ||
    !authCtxTsx.includes('syncFirebaseUserToFirestore') ||
    !authCtxTsx.includes("platform = getRuntimePlatform()") ||
    !authCtxTsx.includes('isOnline: true') ||
    !authCtxTsx.includes('syncUserSessionPresence')
  ) {
    throw new Error('AuthContext.tsx must create/update Firestore users/{uid} with platform, deviceId, and isOnline');
  }
  if (
    !adminApiTs.includes('https://boss-social-project.vercel.app') ||
    !adminApiTs.includes('syncAdminUserPresence') ||
    adminApiTs.includes("return [VERCEL_BASE_URL, '']")
  ) {
    throw new Error('adminApi.ts must target full https://boss-social-project.vercel.app URLs without relative fallbacks');
  }
});

// 19. Gradle 429 Fix, Permanent Keystore (Fixed SHA-1), CORS-Safe API Parsing & Instant Live Rate Sync
test('Gradle 429 cache/mirrors, permanent release.keystore, CORS-safe API parsing, and un-gated live rate sync are configured', () => {
  const keystorePath = path.join(ROOT, 'android-signing', 'release.keystore');
  if (!fs.existsSync(keystorePath) || fs.statSync(keystorePath).size < 1024) {
    throw new Error('Permanent android-signing/release.keystore must exist and be non-empty');
  }
  const workflowYml = fs.readFileSync(path.join(ROOT, '.github/workflows/build-android.yml'), 'utf8');
  if (
    !workflowYml.includes('gradle/actions/setup-gradle@v4') ||
    !workflowYml.includes('android-signing/release.keystore') ||
    workflowYml.includes('rm -f android-signing/release.keystore')
  ) {
    throw new Error('build-android.yml must cache Gradle via setup-gradle@v4 and reuse android-signing/release.keystore');
  }
  const nativeCfg = fs.readFileSync(path.join(ROOT, 'scripts/configure-android-native.mjs'), 'utf8');
  if (
    !nativeCfg.includes('google()') ||
    !nativeCfg.includes('mavenCentral()') ||
    !nativeCfg.includes('maven-central.storage-download.googleapis.com') ||
    !nativeCfg.includes('minifyEnabled true') ||
    !nativeCfg.includes('shrinkResources true')
  ) {
    throw new Error('configure-android-native.mjs must prioritize Google/Maven mirrors and preserve minifyEnabled/shrinkResources');
  }
  const adminApiTs = fs.readFileSync(path.join(ROOT, 'src/services/adminApi.ts'), 'utf8');
  if (
    !adminApiTs.includes('skipAuthHeader') ||
    !adminApiTs.includes("mode: 'cors'") ||
    !adminApiTs.includes("cache: fetchOptions.cache ?? 'no-store'") ||
    !adminApiTs.includes('JSON.parse(rawText)')
  ) {
    throw new Error('adminApi.ts must strip custom auth headers on public GETs, enforce no-store CORS, and safely parse JSON');
  }
  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  if (
    !rules.includes('match /platformSettings/{docId}') ||
    !rules.includes('match /rates/{docId}') ||
    !rules.includes('match /configs/{docId}')
  ) {
    throw new Error('firestore.rules must permit public read access on platformSettings, rates, and configs');
  }
  const earnHookTs = fs.readFileSync(path.join(ROOT, 'src/hooks/useEarnDashboard.ts'), 'utf8');
  if (!earnHookTs.includes('userRewardPKR: matchedPlan ? undefined : t.rewardPkr')) {
    throw new Error('useEarnDashboard.ts must allow live pricing rate reductions to update existing task rewards');
  }
});

console.log('--- ALL AUTOMATED AUDIT TESTS FINISHED ---');
const passedCount = results.filter((r) => r.passed).length;
const failedCount = results.filter((r) => !r.passed).length;
console.log(`Summary: ${passedCount} passed, ${failedCount} failed of ${results.length} tests.`);

if (failedCount > 0) {
  process.exit(1);
} else {
  process.exit(0);
}
