const mongoose = require('mongoose');

const baseJsonTransform = {
  virtuals: true,
  versionKey: false,
  transform(_doc, ret) {
    ret.id = String(ret._id);
    delete ret._id;
    return ret;
  },
};

const leadSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['contact', 'join'], required: true, default: 'contact' },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true },
    service: { type: String, default: '' },
    role: { type: String, default: '' },
    link: { type: String, default: '' },
    msg: { type: String, required: true },
    status: {
      type: String,
      enum: ['new', 'reviewed', 'replied', 'archived'],
      required: true,
      default: 'new',
    },
    notes: { type: String, default: '' },
    created_at: { type: String, required: true, default: () => new Date().toISOString() },
  },
  { toJSON: baseJsonTransform, toObject: baseJsonTransform }
);

const reelSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    service: {
      type: String,
      enum: ['ai-videos', 'brand-management', 'web-development', 'ugc-ads'],
      required: true,
    },
    src: { type: String, required: true },
    sort_order: { type: Number, required: true, default: 0 },
    created_at: { type: String, required: true, default: () => new Date().toISOString() },
  },
  { toJSON: baseJsonTransform, toObject: baseJsonTransform }
);

const postSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    excerpt: { type: String, required: true, default: 'Coming soon.' },
    content: { type: String, default: '' },
    published: { type: Number, required: true, default: 1 },
    sort_order: { type: Number, required: true, default: 0 },
    created_at: { type: String, required: true, default: () => new Date().toISOString() },
  },
  { toJSON: baseJsonTransform, toObject: baseJsonTransform }
);

const settingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    value: { type: String, default: '' },
  },
  { versionKey: false }
);

const Lead = mongoose.models.Lead || mongoose.model('Lead', leadSchema);
const Reel = mongoose.models.Reel || mongoose.model('Reel', reelSchema);
const Post = mongoose.models.Post || mongoose.model('Post', postSchema);
const Setting = mongoose.models.Setting || mongoose.model('Setting', settingSchema);

module.exports = { Lead, Reel, Post, Setting };
