const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
const UPLOADS_DIR = path.join(__dirname, '..', 'uploads', 'reels');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'astral.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('contact', 'join')),
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    service TEXT DEFAULT '',
    role TEXT DEFAULT '',
    link TEXT DEFAULT '',
    msg TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewed', 'replied', 'archived')),
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS reels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    service TEXT NOT NULL CHECK (service IN ('ai-videos', 'brand-management', 'web-development', 'ugc-ads')),
    src TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    excerpt TEXT NOT NULL DEFAULT 'Coming soon.',
    content TEXT NOT NULL DEFAULT '',
    published INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT ''
  );
`);

// Seed default settings from environment if not already set
const seedSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
seedSetting.run('EMAIL', process.env.SITE_EMAIL || '');
seedSetting.run('CAL_URL', process.env.SITE_CAL_URL || '');
seedSetting.run('INSTAGRAM', process.env.SITE_INSTAGRAM || '');

// Seed default blog posts matching the original site if table is empty
const postCount = db.prepare('SELECT COUNT(*) AS count FROM posts').get().count;
if (postCount === 0) {
  const now = new Date().toISOString();
  const insertPost = db.prepare(
    'INSERT INTO posts (title, excerpt, content, published, sort_order, created_at) VALUES (?, ?, ?, 1, ?, ?)'
  );
  insertPost.run('How to keep AI characters consistent', 'Coming soon.', '', 1, now);
  insertPost.run('What makes a UGC ad convert', 'Coming soon.', '', 2, now);
  insertPost.run('Planning a content series that lasts', 'Coming soon.', '', 3, now);
}

module.exports = { db, UPLOADS_DIR };
