const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { UPLOADS_DIR, isDbConnected, Lead, Reel, Post, Setting } = require('./db');
const {
  COOKIE_NAME,
  SESSION_TTL_MS,
  createSessionToken,
  verifyCredentials,
  getAuthUser,
} = require('./auth');
const { sendJson, readJsonBody, readMultipartBody } = require('./http-utils');
const { checkRateLimit } = require('./rate-limit');

const VALID_SERVICES = new Set(['ai-videos', 'brand-management', 'web-development', 'ugc-ads']);
const VALID_STATUSES = new Set(['new', 'reviewed', 'replied', 'archived']);

function isSafeHttpUrl(value) {
  if (!value) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidVideoSignature(buf, ext) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (ext === '.mp4' || ext === '.mov') {
    return buf.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (ext === '.webm') {
    return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  }
  return false;
}

function buildSessionCookie(req, value, maxAgeSec) {
  const isHttps =
    Boolean(req.socket?.encrypted) ||
    String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https' ||
    process.env.NODE_ENV === 'production';
  const securePart = isHttps ? '; Secure' : '';
  return `${COOKIE_NAME}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${securePart}`;
}

async function getSettingsObj() {
  const cfg = {
    EMAIL: process.env.SITE_EMAIL || '',
    CAL_URL: process.env.SITE_CAL_URL || '',
    INSTAGRAM: process.env.SITE_INSTAGRAM || '',
  };
  if (!isDbConnected()) return cfg;
  const rows = await Setting.find().lean();
  for (const r of rows) cfg[r.key] = r.value;
  return cfg;
}

function requireAuth(req, res) {
  const user = getAuthUser(req);
  if (!user) {
    sendJson(res, 401, { error: 'Unauthorized' });
    return null;
  }
  return user;
}

async function handleApi(req, res, urlObj) {
  const { pathname } = urlObj;
  const method = req.method.toUpperCase();

  try {
    // Health check
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        status: 'healthy',
        db: isDbConnected() ? 'connected' : 'disconnected',
      });
    }

    // Public site data (cfg, reels, published posts)
    if (method === 'GET' && pathname === '/api/site-data') {
      const cfg = await getSettingsObj();
      if (!isDbConnected()) {
        return sendJson(res, 200, { cfg, reels: [], posts: [] });
      }
      const [reelDocs, postDocs] = await Promise.all([
        Reel.find().sort({ sort_order: 1, _id: 1 }),
        Post.find({ published: 1 }).sort({ sort_order: 1, _id: -1 }),
      ]);
      const reels = reelDocs.map((r) => {
        const j = r.toJSON();
        return { id: j.id, title: j.title, service: j.service, src: j.src };
      });
      const posts = postDocs.map((p) => {
        const j = p.toJSON();
        return { id: j.id, title: j.title, excerpt: j.excerpt, content: j.content, created_at: j.created_at };
      });
      return sendJson(res, 200, { cfg, reels, posts });
    }

    // Public lead / job application submission
    if (method === 'POST' && pathname === '/api/leads') {
      const rl = checkRateLimit(req, 'leads', { windowMs: 15 * 60 * 1000, max: 10 });
      if (!rl.allowed) {
        return sendJson(
          res,
          429,
          { error: 'Too many submissions. Please try again later.' },
          { 'Retry-After': String(rl.retryAfterSec) }
        );
      }
      const body = await readJsonBody(req);
      const kind = body.kind === 'join' ? 'join' : 'contact';
      const name = String(body.name || '').trim().slice(0, 120);
      const email = String(body.email || '').trim().slice(0, 160);
      const msg = String(body.msg || '').trim().slice(0, 4000);
      const service = String(body.service || '').trim().slice(0, 80);
      const role = String(body.role || '').trim().slice(0, 80);
      const link = String(body.link || '').trim().slice(0, 500);

      if (!name || !email || !msg || !/^\S+@\S+\.\S+$/.test(email)) {
        return sendJson(res, 400, { error: 'Valid name, email, and message are required.' });
      }
      if (!isSafeHttpUrl(link)) {
        return sendJson(res, 400, { error: 'Portfolio link must start with http:// or https://.' });
      }
      if (!isDbConnected()) {
        return sendJson(res, 503, { error: 'Database is not connected yet.' });
      }

      const lead = await Lead.create({
        kind,
        name,
        email,
        service,
        role,
        link,
        msg,
        status: 'new',
        created_at: new Date().toISOString(),
      });

      return sendJson(res, 201, { ok: true, id: String(lead._id) });
    }

    // Auth endpoints
    if (method === 'POST' && pathname === '/api/auth/login') {
      const rl = checkRateLimit(req, 'login', { windowMs: 15 * 60 * 1000, max: 10 });
      if (!rl.allowed) {
        return sendJson(
          res,
          429,
          { error: 'Too many login attempts. Please try again later.' },
          { 'Retry-After': String(rl.retryAfterSec) }
        );
      }
      const body = await readJsonBody(req);
      const username = String(body.username || '');
      const password = String(body.password || '');
      if (!verifyCredentials(username, password)) {
        return sendJson(res, 401, { error: 'Invalid credentials' });
      }
      const token = createSessionToken(username);
      const maxAge = Math.floor(SESSION_TTL_MS / 1000);
      return sendJson(
        res,
        200,
        { ok: true, user: username },
        { 'Set-Cookie': buildSessionCookie(req, encodeURIComponent(token), maxAge) }
      );
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      return sendJson(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': buildSessionCookie(req, '', 0) }
      );
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
      const user = getAuthUser(req);
      if (!user) return sendJson(res, 401, { authenticated: false });
      return sendJson(res, 200, { authenticated: true, user: user.user });
    }

    // Admin routes
    if (pathname.startsWith('/api/admin/')) {
      if (!requireAuth(req, res)) return;
      if (!isDbConnected()) {
        return sendJson(res, 503, { error: 'MongoDB is not connected. Please set MONGODB_URI.' });
      }

      // Leads
      if (method === 'GET' && pathname === '/api/admin/leads') {
        const rows = await Lead.find().sort({ _id: -1 });
        return sendJson(res, 200, { leads: rows.map((r) => r.toJSON()) });
      }

      const leadMatch = pathname.match(/^\/api\/admin\/leads\/([a-fA-F0-9]{24})$/);
      if (leadMatch) {
        const id = leadMatch[1];
        if (!mongoose.isValidObjectId(id)) return sendJson(res, 400, { error: 'Invalid lead ID' });
        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          const updates = {};
          if (VALID_STATUSES.has(body.status)) updates.status = body.status;
          if (typeof body.notes === 'string') updates.notes = body.notes.slice(0, 2000);
          const updated = await Lead.findByIdAndUpdate(id, { $set: updates }, { new: true });
          return updated ? sendJson(res, 200, { lead: updated.toJSON() }) : sendJson(res, 404, { error: 'Not found' });
        }
        if (method === 'DELETE') {
          await Lead.findByIdAndDelete(id);
          return sendJson(res, 200, { ok: true });
        }
      }

      // Reels
      if (method === 'GET' && pathname === '/api/admin/reels') {
        const reels = await Reel.find().sort({ sort_order: 1, _id: 1 });
        return sendJson(res, 200, { reels: reels.map((r) => r.toJSON()) });
      }

      if (method === 'POST' && pathname === '/api/admin/reels') {
        const ct = req.headers['content-type'] || '';
        let title = '';
        let service = 'ai-videos';
        let src = '';

        if (ct.includes('multipart/form-data')) {
          const { fields, files } = await readMultipartBody(req);
          title = String(fields.title || '').trim().slice(0, 120);
          service = VALID_SERVICES.has(fields.service) ? fields.service : 'ai-videos';
          if (files.video && files.video.data.length) {
            const ext = path.extname(files.video.filename).toLowerCase();
            if (!['.mp4', '.webm', '.mov'].includes(ext)) {
              return sendJson(res, 400, { error: 'Only .mp4, .webm, or .mov videos are allowed.' });
            }
            if (!isValidVideoSignature(files.video.data, ext)) {
              return sendJson(res, 400, { error: 'Invalid video file signature.' });
            }
            const safeName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
            fs.writeFileSync(path.join(UPLOADS_DIR, safeName), files.video.data);
            src = `/uploads/reels/${safeName}`;
          } else if (fields.src) {
            src = String(fields.src).trim().slice(0, 500);
          }
        } else {
          const body = await readJsonBody(req);
          title = String(body.title || '').trim().slice(0, 120);
          service = VALID_SERVICES.has(body.service) ? body.service : 'ai-videos';
          src = String(body.src || '').trim().slice(0, 500);
        }

        if (!title || !src) {
          return sendJson(res, 400, { error: 'Title and video file or URL are required.' });
        }
        if (!src.startsWith('/uploads/reels/') && !isSafeHttpUrl(src)) {
          return sendJson(res, 400, { error: 'Video URL must start with http:// or https://.' });
        }

        const lastReel = await Reel.findOne().sort({ sort_order: -1 }).select('sort_order').lean();
        const maxOrder = lastReel ? lastReel.sort_order : 0;
        const reel = await Reel.create({
          title,
          service,
          src,
          sort_order: maxOrder + 1,
          created_at: new Date().toISOString(),
        });
        return sendJson(res, 201, { reel: reel.toJSON() });
      }

      const reelMatch = pathname.match(/^\/api\/admin\/reels\/([a-fA-F0-9]{24})$/);
      if (reelMatch && method === 'DELETE') {
        const id = reelMatch[1];
        if (!mongoose.isValidObjectId(id)) return sendJson(res, 400, { error: 'Invalid reel ID' });
        const existing = await Reel.findById(id);
        if (!existing) return sendJson(res, 404, { error: 'Not found' });
        if (existing.src.startsWith('/uploads/reels/')) {
          const localPath = path.join(UPLOADS_DIR, path.basename(existing.src));
          if (fs.existsSync(localPath)) fs.unlinkSync(localPath);
        }
        await Reel.findByIdAndDelete(id);
        return sendJson(res, 200, { ok: true });
      }

      // Blog posts
      if (method === 'GET' && pathname === '/api/admin/posts') {
        const posts = await Post.find().sort({ sort_order: 1, _id: -1 });
        return sendJson(res, 200, { posts: posts.map((p) => p.toJSON()) });
      }

      if (method === 'POST' && pathname === '/api/admin/posts') {
        const body = await readJsonBody(req);
        const title = String(body.title || '').trim().slice(0, 180);
        const excerpt = String(body.excerpt || 'Coming soon.').trim().slice(0, 500);
        const content = String(body.content || '').trim().slice(0, 20000);
        const published = body.published === false ? 0 : 1;
        if (!title) return sendJson(res, 400, { error: 'Title is required.' });
        const lastPost = await Post.findOne().sort({ sort_order: -1 }).select('sort_order').lean();
        const maxOrder = lastPost ? lastPost.sort_order : 0;
        const post = await Post.create({
          title,
          excerpt,
          content,
          published,
          sort_order: maxOrder + 1,
          created_at: new Date().toISOString(),
        });
        return sendJson(res, 201, { post: post.toJSON() });
      }

      const postMatch = pathname.match(/^\/api\/admin\/posts\/([a-fA-F0-9]{24})$/);
      if (postMatch) {
        const id = postMatch[1];
        if (!mongoose.isValidObjectId(id)) return sendJson(res, 400, { error: 'Invalid post ID' });
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const title = String(body.title || '').trim().slice(0, 180);
          const excerpt = String(body.excerpt || '').trim().slice(0, 500);
          const content = String(body.content || '').trim().slice(0, 20000);
          const published = body.published ? 1 : 0;
          if (!title) return sendJson(res, 400, { error: 'Title is required.' });
          const post = await Post.findByIdAndUpdate(
            id,
            { $set: { title, excerpt, content, published } },
            { new: true }
          );
          return post ? sendJson(res, 200, { post: post.toJSON() }) : sendJson(res, 404, { error: 'Not found' });
        }
        if (method === 'DELETE') {
          await Post.findByIdAndDelete(id);
          return sendJson(res, 200, { ok: true });
        }
      }

      // Settings
      if (method === 'GET' && pathname === '/api/admin/settings') {
        return sendJson(res, 200, { settings: await getSettingsObj() });
      }

      if (method === 'PUT' && pathname === '/api/admin/settings') {
        const body = await readJsonBody(req);
        for (const urlKey of ['CAL_URL', 'INSTAGRAM']) {
          if (typeof body[urlKey] === 'string') {
            const val = body[urlKey].trim().slice(0, 300);
            if (!isSafeHttpUrl(val)) {
              return sendJson(res, 400, { error: `${urlKey} must start with http:// or https://.` });
            }
          }
        }
        for (const key of ['EMAIL', 'CAL_URL', 'INSTAGRAM']) {
          if (typeof body[key] === 'string') {
            await Setting.updateOne(
              { key },
              { $set: { key, value: body[key].trim().slice(0, 300) } },
              { upsert: true }
            );
          }
        }
        return sendJson(res, 200, { settings: await getSettingsObj() });
      }
    }

    return sendJson(res, 404, { error: 'API route not found' });
  } catch (err) {
    const status = err.status || 500;
    return sendJson(res, status, { error: err.message || 'Internal server error' });
  }
}

module.exports = { handleApi };
