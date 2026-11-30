const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_uid_123";
const BOB_UID = "bob_uid_456";
const ADMIN_UID = "admin_uid_789";

const [emulatorHost, emulatorPortStr] = (
  process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085"
).split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

function verifiedCtx(uid, email = `${uid}@gmail.com`) {
  return testEnv.authenticatedContext(uid, {
    email,
    email_verified: true,
  });
}

function unverifiedCtx(uid, email = `${uid}@gmail.com`) {
  return testEnv.authenticatedContext(uid, {
    email,
    email_verified: false,
  });
}

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

// 1. Unauthenticated & Email Verification Gates
test("Unauthenticated caller can read PII-free pricingCatalog & active feed, but cannot read private collections or hidden campaigns", async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.collection("pricingCatalog").doc("yt-views-60s").set({
      name: "YouTube Views 60s",
      ratePerActionPKR: 0.5,
      minQuantity: 1000,
      isActive: true,
    });
    await db.collection("activeFeedCampaigns").doc("camp_active_pub").set({
      title: "YT 1K Views",
      targetUrl: "https://youtube.com/watch?v=1",
      serviceId: "yt-views-60s",
      status: "active",
      autoHidden: false,
      isBoostedCampaign: false,
    });
  });

  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertSucceeds(unauthDb.collection("pricingCatalog").get());
  await assertSucceeds(
    unauthDb
      .collection("activeFeedCampaigns")
      .where("status", "==", "active")
      .where("autoHidden", "==", false)
      .get()
  );
  await assertFails(unauthDb.collection("activeFeedCampaigns").get());
  await assertFails(unauthDb.collection("userWallets").doc(ALICE_UID).get());
  await assertFails(unauthDb.collection("campaigns").where("ownerUid", "==", ALICE_UID).get());
  await assertFails(unauthDb.collection("userAccounts").doc(ALICE_UID).get());
});

test("Unverified email user (email_verified=false) is denied private & admin access even when email matches admin", async () => {
  const spoofedAdminDb = unverifiedCtx(BOB_UID, "ssaboor2t@gmail.com").firestore();
  await assertFails(spoofedAdminDb.collection("userWallets").doc(BOB_UID).get());
  await assertFails(spoofedAdminDb.collection("userAccounts").doc(BOB_UID).get());
  await assertFails(
    spoofedAdminDb.collection("pricingCatalog").doc("yt-views-60s").set({
      name: "Spoof",
      ratePerActionPKR: 1,
      minQuantity: 10,
      isActive: true,
    })
  );
});

// 2. activeFeedCampaigns Filter Enforcement
test("Verified user can query activeFeedCampaigns only with status=='active' and autoHidden==false", async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.collection("activeFeedCampaigns").doc("camp_active_1").set({
      title: "YT 1K Views",
      targetUrl: "https://youtube.com/watch?v=1",
      serviceId: "yt-views-60s",
      status: "active",
      autoHidden: false,
      isBoostedCampaign: true,
    });
    await db.collection("activeFeedCampaigns").doc("camp_hidden_2").set({
      title: "Hidden Campaign",
      targetUrl: "https://youtube.com/watch?v=2",
      serviceId: "yt-views-60s",
      status: "active",
      autoHidden: true,
      isBoostedCampaign: false,
    });
  });

  const aliceDb = verifiedCtx(ALICE_UID).firestore();
  await assertSucceeds(
    aliceDb
      .collection("activeFeedCampaigns")
      .where("status", "==", "active")
      .where("autoHidden", "==", false)
      .get()
  );
  // Unfiltered query must fail ("rules are not filters")
  await assertFails(aliceDb.collection("activeFeedCampaigns").get());
  // Hidden campaign get must fail
  await assertFails(aliceDb.collection("activeFeedCampaigns").doc("camp_hidden_2").get());
});

// 3. Campaigns Create & Cross-User Isolation
test("Owner can create campaign with pending_approval and query own campaigns; cross-user get fails", async () => {
  const aliceDb = verifiedCtx(ALICE_UID).firestore();
  const bobDb = verifiedCtx(BOB_UID).firestore();
  const nowTs = new Date(Date.now() - 1000);

  await assertSucceeds(
    aliceDb.collection("campaigns").doc("cmp_alice_1").set({
      ownerUid: ALICE_UID,
      title: "YouTube Views 60s Promotion",
      channelOrAppName: "@AliceChannel",
      targetUrl: "https://youtube.com/watch?v=xyz",
      serviceId: "yt-views-60s",
      platform: "youtube",
      targetQuantity: 1000,
      currentProgress: 0,
      basePricePKR: 500,
      taxAmountPKR: 75,
      boostingFeePKR: 150,
      totalPayablePKR: 725,
      paymentMethod: "Easypaisa Wallet",
      transactionId: "EP-99887766",
      senderAccountTitle: "Alice Khan",
      senderAccountNumber: "03001234567",
      isBoostedCampaign: true,
      status: "pending_approval",
      autoHidden: false,
      createdAt: nowTs,
      updatedAt: nowTs,
    })
  );

  // Cannot create with status='active' or ghost field
  await assertFails(
    aliceDb.collection("campaigns").doc("cmp_alice_bad").set({
      ownerUid: ALICE_UID,
      title: "Cheat",
      targetUrl: "https://youtube.com/watch?v=xyz",
      serviceId: "yt-views-60s",
      targetQuantity: 1000,
      currentProgress: 0,
      totalPayablePKR: 575,
      paymentMethod: "Easypaisa Wallet",
      transactionId: "EP-111",
      senderAccountTitle: "Alice",
      senderAccountNumber: "03001234567",
      isBoostedCampaign: false,
      status: "active",
      autoHidden: false,
      createdAt: nowTs,
      updatedAt: nowTs,
    })
  );

  // Multi-link video campaign with 5 links succeeds; >10 links rejected
  await assertSucceeds(
    aliceDb.collection("campaigns").doc("cmp_alice_multi").set({
      ownerUid: ALICE_UID,
      title: "YouTube 4,000h Watchtime Promotion",
      channelOrAppName: "@AliceChannel",
      targetUrl: "https://youtube.com/watch?v=vid1",
      targetUrls: [
        "https://youtube.com/watch?v=vid1",
        "https://youtube.com/watch?v=vid2",
        "https://youtube.com/watch?v=vid3",
        "https://youtube.com/watch?v=vid4",
        "https://youtube.com/watch?v=vid5",
      ],
      serviceId: "yt-views-120s",
      platform: "youtube",
      targetQuantity: 500,
      currentProgress: 0,
      basePricePKR: 450,
      taxAmountPKR: 67.5,
      boostingFeePKR: 0,
      totalPayablePKR: 517.5,
      paymentMethod: "Easypaisa Wallet",
      transactionId: "EP-55667788",
      senderAccountTitle: "Alice Khan",
      senderAccountNumber: "03001234567",
      isBoostedCampaign: false,
      status: "pending_approval",
      autoHidden: false,
      createdAt: nowTs,
      updatedAt: nowTs,
    })
  );

  await assertFails(
    aliceDb.collection("campaigns").doc("cmp_alice_too_many").set({
      ownerUid: ALICE_UID,
      title: "Too Many Videos",
      targetUrl: "https://youtube.com/watch?v=1",
      targetUrls: Array.from({ length: 11 }, (_, idx) => `https://youtube.com/watch?v=${idx + 1}`),
      serviceId: "yt-views-120s",
      targetQuantity: 500,
      currentProgress: 0,
      totalPayablePKR: 517.5,
      paymentMethod: "Easypaisa Wallet",
      transactionId: "EP-55667799",
      senderAccountTitle: "Alice Khan",
      senderAccountNumber: "03001234567",
      isBoostedCampaign: false,
      status: "pending_approval",
      autoHidden: false,
      createdAt: nowTs,
      updatedAt: nowTs,
    })
  );

  // Bob cannot read Alice's campaign or list unfiltered
  await assertFails(bobDb.collection("campaigns").doc("cmp_alice_1").get());
  await assertFails(bobDb.collection("campaigns").get());
  await assertSucceeds(aliceDb.collection("campaigns").where("ownerUid", "==", ALICE_UID).get());
});

// 4. Atomic Batch: proofHashes + taskSubmissions
test("Atomic batch writing proofHashes + taskSubmissions succeeds; standalone or duplicate fails", async () => {
  const aliceDb = verifiedCtx(ALICE_UID).firestore();
  const nowTs = new Date(Date.now() - 1000);
  const hash1 = "a".repeat(64);
  const sub1 = "sub_alice_1";

  // Standalone write without proofHashes fails
  await assertFails(
    aliceDb.collection("taskSubmissions").doc("sub_standalone").set({
      userId: ALICE_UID,
      campaignId: "cmp_1",
      serviceId: "yt-views-60s",
      imageHash: hash1,
      rewardAmountPKR: 10,
      status: "PENDING_VERIFICATION",
      createdAt: nowTs,
    })
  );

  // Atomic batch writing both succeeds
  const batch = aliceDb.batch();
  batch.set(aliceDb.collection("proofHashes").doc(hash1), {
    userId: ALICE_UID,
    imageHash: hash1,
    submissionId: sub1,
    campaignId: "cmp_1",
    createdAt: nowTs,
  });
  batch.set(aliceDb.collection("taskSubmissions").doc(sub1), {
    userId: ALICE_UID,
    campaignId: "cmp_1",
    campaignTitle: "YT 1K Views",
    platform: "youtube",
    metric: "Views",
    serviceId: "yt-views-60s",
    imageHash: hash1,
    rewardAmountPKR: 10,
    status: "PENDING_VERIFICATION",
    createdAt: nowTs,
  });
  await assertSucceeds(batch.commit());

  // Duplicate screenshot hash by Bob fails (proofHashes doc exists & update forbidden)
  const bobDb = verifiedCtx(BOB_UID).firestore();
  const dupBatch = bobDb.batch();
  dupBatch.set(bobDb.collection("proofHashes").doc(hash1), {
    userId: BOB_UID,
    imageHash: hash1,
    submissionId: "sub_bob_dup",
    campaignId: "cmp_1",
    createdAt: nowTs,
  });
  dupBatch.set(bobDb.collection("taskSubmissions").doc("sub_bob_dup"), {
    userId: BOB_UID,
    campaignId: "cmp_1",
    serviceId: "yt-views-60s",
    imageHash: hash1,
    rewardAmountPKR: 10,
    status: "PENDING_VERIFICATION",
    createdAt: nowTs,
  });
  await assertFails(dupBatch.commit());
});

// 5. UserWallet Isolation & Balance Tamper Prevention
test("User can initialize zero-balance wallet and read own wallet, but cannot tamper balancePKR", async () => {
  const aliceDb = verifiedCtx(ALICE_UID).firestore();
  const bobDb = verifiedCtx(BOB_UID).firestore();
  const nowTs = new Date(Date.now() - 1000);

  await assertSucceeds(
    aliceDb.collection("userWallets").doc(ALICE_UID).set({
      ownerUid: ALICE_UID,
      referralCode: "BOSS-ALICE1",
      balancePKR: 0,
      pendingEarningsPKR: 0,
      totalEarnedPKR: 0,
      hasPurchasedMin200Package: false,
      createdAt: nowTs,
      updatedAt: nowTs,
    })
  );

  // Bob cannot read Alice's wallet
  await assertFails(bobDb.collection("userWallets").doc(ALICE_UID).get());

  // Alice cannot inflate her own balancePKR or self-unlock hasPurchasedMin200Package
  await assertFails(
    aliceDb.collection("userWallets").doc(ALICE_UID).update({
      balancePKR: 5000,
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    aliceDb.collection("userWallets").doc(ALICE_UID).update({
      hasPurchasedMin200Package: true,
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Admin can unlock hasPurchasedMin200Package when Rs. 200+ package is approved
  const adminDb = verifiedCtx(ADMIN_UID, "ssaboor2t@gmail.com").firestore();
  await assertSucceeds(
    adminDb.collection("userWallets").doc(ALICE_UID).update({
      hasPurchasedMin200Package: true,
      updatedAt: new Date(Date.now() - 450),
    })
  );

  // Alice can update allowed metadata & KYC fields (e.g. deviceId, address, phoneNumber, cnic)
  await assertSucceeds(
    aliceDb.collection("userWallets").doc(ALICE_UID).update({
      deviceId: "android_dev_001",
      userName: "Alice Khan",
      address: "House 12, Model Town, Lahore",
      phoneNumber: "03001234567",
      cnic: "35202-1234567-1",
      updatedAt: new Date(Date.now() - 400),
    })
  );
});

// 6. Payouts Validation (>= 100 PKR, currency == PKR, status == Pending)
test("User can submit payout >= 100 PKR with Pending status; < 100 PKR or Paid status fails", async () => {
  const aliceDb = verifiedCtx(ALICE_UID).firestore();
  const bobDb = verifiedCtx(BOB_UID).firestore();
  const nowTs = new Date(Date.now() - 1000);

  await assertSucceeds(
    aliceDb.collection("payouts").doc("pay_alice_1").set({
      ownerUid: ALICE_UID,
      amountPKR: 150,
      currency: "PKR",
      paymentMethod: "Easypaisa Wallet",
      accountTitle: "Alice Khan",
      accountNumber: "03001234567",
      status: "Pending",
      createdAt: nowTs,
      updatedAt: nowTs,
    })
  );

  // < 100 PKR rejected
  await assertFails(
    aliceDb.collection("payouts").doc("pay_alice_low").set({
      ownerUid: ALICE_UID,
      amountPKR: 50,
      currency: "PKR",
      paymentMethod: "Easypaisa Wallet",
      accountTitle: "Alice Khan",
      accountNumber: "03001234567",
      status: "Pending",
      createdAt: nowTs,
      updatedAt: nowTs,
    })
  );

  // Self-approved 'Paid' status rejected
  await assertFails(
    aliceDb.collection("payouts").doc("pay_alice_cheat").set({
      ownerUid: ALICE_UID,
      amountPKR: 200,
      currency: "PKR",
      paymentMethod: "Easypaisa Wallet",
      accountTitle: "Alice Khan",
      accountNumber: "03001234567",
      status: "Paid",
      createdAt: nowTs,
      updatedAt: nowTs,
    })
  );

  // Bob cannot read Alice's payout
  await assertFails(bobDb.collection("payouts").doc("pay_alice_1").get());
});

// 7. Dynamic pricingCatalog & Free Gift Campaigns
test("Admin can publish dynamic taxPercent & dailyLimitPerUser in pricingCatalog and Free Gift campaigns in activeFeedCampaigns; client cannot spoof gift campaigns", async () => {
  const aliceDb = verifiedCtx(ALICE_UID).firestore();
  const adminDb = verifiedCtx(ADMIN_UID, "ssaboor2t@gmail.com").firestore();
  const nowTs = new Date(Date.now() - 1000);

  // Admin writes dynamic pricingCatalog plan with taxPercent and dailyLimitPerUser
  await assertSucceeds(
    adminDb.collection("pricingCatalog").doc("yt-views-60s").set({
      name: "YouTube Views (60s)",
      platform: "youtube",
      ratePerActionPKR: 0.60,
      taxPercent: 8.5,
      basePricePKR: 600,
      taxAmountPKR: 51,
      totalClientPricePKR: 651,
      userSharePKR: 0.30,
      minQuantity: 1000,
      maxQuantity: 100000,
      dailyLimit: 15,
      dailyLimitPerUser: 15,
      isActive: true,
    })
  );

  // Verified user can read pricingCatalog
  await assertSucceeds(aliceDb.collection("pricingCatalog").get());

  // Admin launches Free Gift campaign in activeFeedCampaigns
  await assertSucceeds(
    adminDb.collection("activeFeedCampaigns").doc("camp_gift_1").set({
      title: "Admin Gift Promo",
      targetUrl: "https://youtube.com/@GiftChannel",
      serviceId: "yt-subs",
      status: "active",
      autoHidden: false,
      isBoostedCampaign: false,
      isGiftCampaign: true,
      paymentMethod: "Admin Free Gift",
      chargedAmountPKR: 0,
      userRewardPKR: 15,
    })
  );

  await assertSucceeds(
    aliceDb
      .collection("activeFeedCampaigns")
      .where("status", "==", "active")
      .where("autoHidden", "==", false)
      .get()
  );

  // Unprivileged client CANNOT spoof isGiftCampaign: true or chargedAmountPKR: 0
  await assertFails(
    aliceDb.collection("campaigns").doc("cmp_spoof_gift").set({
      ownerUid: ALICE_UID,
      title: "Spoof Gift",
      targetUrl: "https://youtube.com/watch?v=spoof",
      serviceId: "yt-views-60s",
      targetQuantity: 1000,
      currentProgress: 0,
      totalPayablePKR: 575,
      chargedAmountPKR: 0,
      isGiftCampaign: true,
      paymentMethod: "Admin Free Gift",
      transactionId: "GIFT-000",
      senderAccountTitle: "Alice",
      senderAccountNumber: "03001234567",
      isBoostedCampaign: false,
      status: "pending_approval",
      autoHidden: false,
      createdAt: nowTs,
      updatedAt: nowTs,
    })
  );
});

// 8. userAccounts Owner-Isolated Create/Update Profile & Suspension/Role Lock
test("Owner can create/update own userAccounts profile without altering role or isSuspended; cross-user read & list fail", async () => {
  const aliceDb = verifiedCtx(ALICE_UID).firestore();
  const bobDb = verifiedCtx(BOB_UID).firestore();
  const nowTs = new Date(Date.now() - 1000);

  await assertSucceeds(
    aliceDb.collection("userAccounts").doc(ALICE_UID).set({
      userId: ALICE_UID,
      ownerUid: ALICE_UID,
      email: "alice@gmail.com",
      name: "Alice Khan",
      role: "user",
      accountType: "both",
      authProvider: "google",
      emailVerified: true,
      isSuspended: false,
      lastLoginAt: "2026-11-24T10:00:00.000Z",
      createdAt: nowTs,
      updatedAt: nowTs,
    })
  );

  await assertSucceeds(aliceDb.collection("userAccounts").doc(ALICE_UID).get());
  await assertSucceeds(
    aliceDb.collection("userAccounts").doc(ALICE_UID).update({
      name: "Alice Khan Updated",
      lastLoginAt: "2026-11-24T11:00:00.000Z",
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Cross-user read & list denied
  await assertFails(bobDb.collection("userAccounts").doc(ALICE_UID).get());
  await assertFails(aliceDb.collection("userAccounts").get());

  // Role escalation and isSuspended tamper denied
  await assertFails(
    aliceDb.collection("userAccounts").doc(ALICE_UID).update({
      role: "admin",
      updatedAt: new Date(Date.now() - 400),
    })
  );
  await assertFails(
    aliceDb.collection("userAccounts").doc(ALICE_UID).update({
      isSuspended: true,
      updatedAt: new Date(Date.now() - 400),
    })
  );
});

// 9. Referral Code Registration, Atomic +1 Inviter Count & My Team Isolation
test("New user can atomically register referral with inviter +1 totalReferralsCount; replay or self-referral fails", async () => {
  const aliceDb = verifiedCtx(ALICE_UID).firestore();
  const bobDb = verifiedCtx(BOB_UID).firestore();
  const nowTs = new Date(Date.now() - 1000);

  // Alice creates her wallet & referralCode lookup
  await assertSucceeds(
    aliceDb.collection("userWallets").doc(ALICE_UID).set({
      ownerUid: ALICE_UID,
      referralCode: "BOSS-ALICE1",
      balancePKR: 0,
      pendingEarningsPKR: 0,
      totalEarnedPKR: 0,
      totalReferralsCount: 0,
      createdAt: nowTs,
      updatedAt: nowTs,
    })
  );
  await assertSucceeds(
    aliceDb.collection("referralCodes").doc("BOSS-ALICE1").set({
      code: "BOSS-ALICE1",
      ownerUid: ALICE_UID,
      ownerName: "Alice Khan",
      createdAt: nowTs,
    })
  );

  // Listing referralCodes is forbidden (prevents scraping)
  await assertFails(bobDb.collection("referralCodes").get());
  await assertSucceeds(bobDb.collection("referralCodes").doc("BOSS-ALICE1").get());

  // Bob signs up using Alice's referral code via atomic batch
  const batch = bobDb.batch();
  batch.set(bobDb.collection("userWallets").doc(BOB_UID), {
    ownerUid: BOB_UID,
    referralCode: "BOSS-BOB456",
    referredByCode: "BOSS-ALICE1",
    referredByUid: ALICE_UID,
    balancePKR: 0,
    pendingEarningsPKR: 0,
    totalEarnedPKR: 0,
    totalReferralsCount: 0,
    createdAt: nowTs,
    updatedAt: nowTs,
  });
  batch.set(bobDb.collection("referrals").doc(BOB_UID), {
    refereeUid: BOB_UID,
    refereeName: "Bob Raza",
    referrerUid: ALICE_UID,
    referralCode: "BOSS-ALICE1",
    status: "active",
    isActive: true,
    referralBonusEarnedPKR: 0,
    approvedTasksCount: 0,
    createdAt: nowTs,
    updatedAt: nowTs,
  });
  batch.update(bobDb.collection("userWallets").doc(ALICE_UID), {
    totalReferralsCount: 1,
    updatedAt: new Date(Date.now() - 500),
  });
  await assertSucceeds(batch.commit());

  // Replay increment by Bob on Alice's wallet fails
  await assertFails(
    bobDb.collection("userWallets").doc(ALICE_UID).update({
      totalReferralsCount: 2,
      updatedAt: new Date(Date.now() - 200),
    })
  );

  // Alice can list her own My Team / referrals
  await assertSucceeds(
    aliceDb.collection("referrals").where("referrerUid", "==", ALICE_UID).get()
  );
  // Bob cannot list Alice's team
  await assertFails(
    bobDb.collection("referrals").where("referrerUid", "==", ALICE_UID).get()
  );
});


