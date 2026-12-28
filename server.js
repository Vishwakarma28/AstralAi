const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const { handleApi } = require('./src/routes');
const { createContactRouter } = require('./src/contact');
const { SECURITY_HEADERS, serveFile } = require('./src/http-utils');
const { checkRateLimit } = require('./src/rate-limit');
const { UPLOADS_DIR, connectDb } = require('./src/db');

const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'self'"
  );
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});
app.disable('x-powered-by');

// Security headers for all responses
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-XSS-Protection', '0');
  next();
});
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.set(SECURITY_HEADERS);
  next();
});

// Express contact endpoint (POST /api/contact) with rate limiting
app.use('/api/contact', (req, res, next) => {
  if (req.method === 'POST') {
    const rl = checkRateLimit(req, 'contact', { windowMs: 15 * 60 * 1000, max: 10 });
    if (!rl.allowed) {
      res.set('Retry-After', String(rl.retryAfterSec));
      return res.status(429).json({ ok: false, error: 'Too many requests. Please try again later.' });
    }
  }
  return next();
}, createContactRouter());

// Remaining API, upload, admin, and static/SPA routes
app.use((req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(urlObj.pathname);

  if (pathname.startsWith('/api/')) {
    return handleApi(req, res, urlObj);
  }

  // Serve uploaded reel videos
  if (pathname.startsWith('/uploads/reels/')) {
    const safeFile = path.basename(pathname);
    const fullPath = path.join(UPLOADS_DIR, safeFile);
    if (serveFile(req, res, fullPath)) return;
    res.status(404).send('Not found');
    return;
  }

  // Admin dashboard route
  if (pathname === '/admin' || pathname === '/admin/') {
    if (serveFile(req, res, path.join(PUBLIC_DIR, 'admin.html'))) return;
  }

  // Block direct browser-tab downloads of local MP4s while allowing <video> playback
  if (pathname.toLowerCase().endsWith('.mp4') && req.headers['sec-fetch-dest'] === 'document') {
    res.status(403).send('Direct video download is disabled');
    return;
  }

  // Static files in public/
  const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const candidate = path.normalize(path.join(PUBLIC_DIR, relPath));
  if (candidate.startsWith(PUBLIC_DIR) && serveFile(req, res, candidate)) {
    return;
  }

  // Fallback to index.html for SPA
  if (serveFile(req, res, path.join(PUBLIC_DIR, 'index.html'))) return;
  res.status(404).send('Not found');
});

connectDb().catch((err) => {
  console.error('MongoDB initial connection failed:', err.message);
});

app.listen(PORT, () => {
  console.log(`ASTRAL.AI full-stack server running at http://localhost:${PORT}`);
  console.log(`Admin dashboard available at http://localhost:${PORT}/admin`);
});
