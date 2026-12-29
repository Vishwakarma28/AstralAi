
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const { Lead, Reel, Post, Setting } = require('./models');

// Vercel: use writable temporary directory.
// Local development: use project uploads directory.
const UPLOADS_DIR = process.env.VERCEL
  ? path.join('/tmp', 'uploads', 'reels')
  : path.join(__dirname, '..', 'uploads', 'reels');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

let connectPromise = null;

async function seedDefaults() {
  const defaultSettings = [
    ['EMAIL', process.env.SITE_EMAIL || ''],
    ['CAL_URL', process.env.SITE_CAL_URL || ''],
    ['INSTAGRAM', process.env.SITE_INSTAGRAM || ''],
  ];

  for (const [key, value] of defaultSettings) {
    await Setting.updateOne(
      { key },
      { $setOnInsert: { key, value } },
      { upsert: true }
    );
  }

  const postCount = await Post.countDocuments();

  if (postCount === 0) {
    const now = new Date().toISOString();

    await Post.insertMany([
      {
        title: 'How to keep AI characters consistent',
        excerpt: 'Coming soon.',
        content: '',
        published: 1,
        sort_order: 1,
        created_at: now
      },
      {
        title: 'What makes a UGC ad convert',
        excerpt: 'Coming soon.',
        content: '',
        published: 1,
        sort_order: 2,
        created_at: now
      },
      {
        title: 'Planning a content series that lasts',
        excerpt: 'Coming soon.',
        content: '',
        published: 1,
        sort_order: 3,
        created_at: now
      },
    ]);
  }
}

async function connectDb() {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  if (connectPromise) return connectPromise;

  const uri = (process.env.MONGODB_URI || '').trim()
    || 'mongodb://127.0.0.1:27017/astral_ai';

  if (!process.env.MONGODB_URI && process.env.NODE_ENV === 'production') {
    console.warn(
      'WARNING: MONGODB_URI is not set in production.'
    );
  }

  connectPromise = mongoose
    .connect(uri, { serverSelectionTimeoutMS: 8000 })
    .then(async (conn) => {
      await seedDefaults();
      console.log('Connected to MongoDB');
      return conn.connection;
    })
    .catch((err) => {
      connectPromise = null;
      throw err;
    });

  return connectPromise;
}

function isDbConnected() {
  return mongoose.connection.readyState === 1;
}

module.exports = {
  UPLOADS_DIR,
  connectDb,
  isDbConnected,
  Lead,
  Reel,
  Post,
  Setting,
};


// const fs = require('node:fs');
// const path = require('node:path');
// const mongoose = require('mongoose');
// const { Lead, Reel, Post, Setting } = require('./models');

// const UPLOADS_DIR = path.join(__dirname, '..', 'uploads', 'reels');
// fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// let connectPromise = null;

// async function seedDefaults() {
//   const defaultSettings = [
//     ['EMAIL', process.env.SITE_EMAIL || ''],
//     ['CAL_URL', process.env.SITE_CAL_URL || ''],
//     ['INSTAGRAM', process.env.SITE_INSTAGRAM || ''],
//   ];

//   for (const [key, value] of defaultSettings) {
//     await Setting.updateOne(
//       { key },
//       { $setOnInsert: { key, value } },
//       { upsert: true }
//     );
//   }

//   const postCount = await Post.countDocuments();
//   if (postCount === 0) {
//     const now = new Date().toISOString();
//     await Post.insertMany([
//       { title: 'How to keep AI characters consistent', excerpt: 'Coming soon.', content: '', published: 1, sort_order: 1, created_at: now },
//       { title: 'What makes a UGC ad convert', excerpt: 'Coming soon.', content: '', published: 1, sort_order: 2, created_at: now },
//       { title: 'Planning a content series that lasts', excerpt: 'Coming soon.', content: '', published: 1, sort_order: 3, created_at: now },
//     ]);
//   }
// }

// async function connectDb() {
//   if (mongoose.connection.readyState === 1) return mongoose.connection;
//   if (connectPromise) return connectPromise;

//   const uri = (process.env.MONGODB_URI || '').trim() || 'mongodb://127.0.0.1:27017/astral_ai';
//   if (!process.env.MONGODB_URI && process.env.NODE_ENV === 'production') {
//     console.warn('WARNING: MONGODB_URI is not set in production; falling back to local MongoDB URI.');
//   }

//   connectPromise = mongoose
//     .connect(uri, { serverSelectionTimeoutMS: 8000 })
//     .then(async (conn) => {
//       await seedDefaults();
//       console.log('Connected to MongoDB');
//       return conn.connection;
//     })
//     .catch((err) => {
//       connectPromise = null;
//       throw err;
//     });

//   return connectPromise;
// }

// function isDbConnected() {
//   return mongoose.connection.readyState === 1;
// }

// module.exports = {
//   UPLOADS_DIR,
//   connectDb,
//   isDbConnected,
//   Lead,
//   Reel,
//   Post,
//   Setting,
// };
