import crypto from 'node:crypto';

const APPS_SCRIPT_SECRET_KEY = 'boss_social_secure_tid_robot_2026';
const OTP_EXPIRY_SECONDS = 600;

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
    const mode = body.mode === 'register' || body.purpose === 'signup' ? 'register' : 'login';
    const name = String(body.name || email.split('@')[0] || 'Boss Member').trim().slice(0, 100);

    if (!email || !email.includes('@') || !email.includes('.')) {
      return res.status(400).json({
        success: false,
        error: 'Sahi Gmail / Email address darj karein.',
      });
    }

    const scriptUrl = String(
      process.env.GOOGLE_APPS_SCRIPT_URL || process.env.VITE_GOOGLE_APPS_SCRIPT_URL || ''
    ).trim();

    if (!scriptUrl) {
      return res.status(503).json({
        success: false,
        error: 'GOOGLE_APPS_SCRIPT_URL Vercel Environment Variables mein configured nahi hai.',
      });
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const subject = `Boss Social Verification Code: ${otp}`;
    const text =
      `Assalam-o-Alaikum ${name},\n\n` +
      `Aapka Boss Social 6-digit verification code yeh hai:\n\n` +
      `${otp}\n\n` +
      `Yeh code 10 minutes tak valid hai. Security ke liye yeh code kisi ke sath share na karein.`;

    const gasResponse = await fetch(scriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secretKey: APPS_SCRIPT_SECRET_KEY,
        to: email,
        otp,
        subject,
        text,
      }),
      redirect: 'follow',
    });

    const gasRaw = (await gasResponse.text()).trim();
    if (!gasResponse.ok) {
      return res.status(502).json({
        success: false,
        error: `Google Apps Script error (HTTP ${gasResponse.status}).`,
      });
    }

    if (gasRaw.startsWith('{')) {
      try {
        const parsedGas = JSON.parse(gasRaw);
        if (parsedGas && (parsedGas.success === false || parsedGas.ok === false)) {
          return res.status(502).json({
            success: false,
            error: parsedGas.error || parsedGas.message || 'Apps Script ne email reject kar di.',
          });
        }
      } catch {
        // Non-JSON success text from GAS is okay
      }
    }

    const otpHash = crypto
      .createHash('sha256')
      .update(`${email}:${otp}`)
      .digest('hex');

    const challengeToken = signToken({
      email,
      otpHash,
      mode,
      name,
      exp: Date.now() + OTP_EXPIRY_SECONDS * 1000,
    });

    return res.status(200).json({
      success: true,
      challengeToken,
      expiresInSeconds: OTP_EXPIRY_SECONDS,
      message: `6-digit OTP ${email} par bhej diya gaya hai.`,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : 'OTP bhejne mein error aaya.',
    });
  }
}
