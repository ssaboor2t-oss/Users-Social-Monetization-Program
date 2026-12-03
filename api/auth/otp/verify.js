import crypto from 'node:crypto';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function getTokenSecret() {
  return (
    process.env.OTP_TOKEN_SECRET ||
    process.env.GOOGLE_APPS_SCRIPT_URL ||
    process.env.VITE_GOOGLE_APPS_SCRIPT_URL ||
    'boss_social_otp_hmac_fallback_2026'
  );
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
}

function signToken(payloadObj) {
  const encoded = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getTokenSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', getTokenSecret())
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  if (!payload || typeof payload.exp !== 'number' || Date.now() > payload.exp) {
    return null;
  }
  return payload;
}

async function parseJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) {
    return JSON.parse(req.body);
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  try {
    const body = await parseJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const otp = String(body.otp || '').trim();
    const challengeToken = String(body.challengeToken || '').trim();

    if (!email || !otp || !challengeToken) {
      return res.status(400).json({
        success: false,
        error: 'Email, OTP aur challenge token lazmi hain.',
      });
    }

    const challenge = verifyToken(challengeToken);
    if (!challenge || challenge.email !== email) {
      return res.status(400).json({
        success: false,
        error: 'OTP session expire ya invalid hai. Naya OTP bhejein.',
      });
    }

    const otpHash = crypto
      .createHash('sha256')
      .update(`${email}:${otp}`)
      .digest('hex');

    if (otpHash !== challenge.otpHash) {
      return res.status(400).json({
        success: false,
        error: '6-digit OTP ghalat hai. Dobara check karein.',
      });
    }

    const uid = `otp_${crypto.createHash('sha256').update(email).digest('hex').slice(0, 20)}`;
    const resolvedName = String(
      body.name || challenge.name || email.split('@')[0] || 'Boss Member'
    )
      .trim()
      .slice(0, 100);
    const isNewAccount = body.mode === 'register' || challenge.mode === 'register';

    const user = {
      userId: uid,
      ownerUid: uid,
      email,
      name: resolvedName,
      role: 'member',
      emailVerified: true,
    };

    const sessionToken = signToken({
      ...user,
      exp: Date.now() + SESSION_TTL_MS,
    });

    return res.status(200).json({
      success: true,
      token: sessionToken,
      user,
      isNewAccount,
      message: 'Gmail OTP verified successfully.',
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : 'OTP verification failed.',
    });
  }
}
