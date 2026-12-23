export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  return res.status(410).json({
    success: false,
    error: 'Legacy session endpoint has been disabled. Authentication uses Firebase Google Sign-In.',
  });
}
