const express = require('express');
const nodemailer = require('nodemailer');
const { Lead, isDbConnected } = require('./db');
const { createRateLimiter } = require('./rate-limit');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const contactLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 5,
  message: 'Too many submissions. Please wait a few minutes and try again.',
});

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanLine(val, max = 200) {
  return typeof val === 'string' ? val.trim().replace(/[\r\n]+/g, ' ').slice(0, max) : '';
}

function createTransporter() {
  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASS,
    },
  });
}

function createContactRouter(transporterFactory = createTransporter, options = {}) {
  const router = express.Router();
  const skipRateLimit = Boolean(options.skipRateLimit);

  router.use(express.json({ limit: '64kb' }));

  router.use((err, _req, res, next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ ok: false, error: 'Invalid JSON body.' });
    }
    return next(err);
  });

  router.post('/', async (req, res) => {
    if (!skipRateLimit) {
      const rl = contactLimiter('contact', req);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfter));
        return res.status(429).json({ ok: false, error: rl.message });
      }
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const kind = body.kind === 'join' ? 'join' : 'contact';
    const name = cleanLine(body.name, 120);
    const email = cleanLine(body.email, 160);
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 5000) : '';
    const phonePrimary = cleanLine(body.phonePrimary, 40);
    const phoneSecondary = cleanLine(body.phoneSecondary, 40);
    const service = cleanLine(body.service, 80);
    const role = cleanLine(body.role, 80);
    const link = cleanLine(body.link, 500);

    if (!name || !email || !message) {
      return res.status(400).json({
        ok: false,
        error: 'Validation failed: name, email, and message are required.',
      });
    }

    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({
        ok: false,
        error: 'Validation failed: please provide a valid email address.',
      });
    }

    const isJoin = kind === 'join';
    const storedMsg = !isJoin && (phonePrimary || phoneSecondary)
      ? `Primary Phone: ${phonePrimary || '-'}${phoneSecondary ? `\nSecondary Phone: ${phoneSecondary}` : ''}\n\n${message}`
      : message;

    let leadId = null;
    if (isDbConnected()) {
      try {
        const lead = await Lead.create({
          kind,
          name,
          email,
          service,
          role,
          link,
          msg: storedMsg,
          status: 'new',
          created_at: new Date().toISOString(),
        });
        leadId = String(lead._id);
      } catch (dbErr) {
        console.error('Lead DB save error:', dbErr);
      }
    }

    const emailUser = (process.env.EMAIL_USER || '').trim();
    const emailPass = (process.env.EMAIL_PASS || '').trim();
    const receiverEmail = (process.env.RECEIVER_EMAIL || '').trim();

    if (!emailUser || !emailPass || !receiverEmail) {
      return res.status(500).json({
        ok: false,
        error: 'Email service is not configured. Set EMAIL_USER, EMAIL_PASS, and RECEIVER_EMAIL in .env.',
      });
    }

    const subject = isJoin
      ? `New Join Us Application from ${name}${role ? ` (${role})` : ''}`
      : `New Contact Message from ${name}${service ? ` (${service})` : ''}`;

    const textLines = isJoin
      ? [
          'Type: Join Us (Candidate Application)',
          `Name: ${name}`,
          `Email: ${email}`,
          `Role: ${role || 'Not specified'}`,
          `Work Link: ${link || 'Not provided'}`,
          '',
          'About Candidate:',
          message,
        ]
      : [
          'Type: Contact Inquiry',
          `Name: ${name}`,
          `Email: ${email}`,
          `Primary Phone: ${phonePrimary || 'Not provided'}`,
          `Secondary Phone: ${phoneSecondary || 'Not provided'}`,
          `Service: ${service || 'Not specified'}`,
          '',
          'Message:',
          message,
        ];

    const htmlRows = isJoin
      ? [
          ['Type', 'Join Us (Candidate Application)'],
          ['Name', name],
          ['Email', email],
          ['Role', role || 'Not specified'],
          ['Work Link', link || 'Not provided'],
        ]
      : [
          ['Type', 'Contact Inquiry'],
          ['Name', name],
          ['Email', email],
          ['Primary Phone', phonePrimary || 'Not provided'],
          ['Secondary Phone', phoneSecondary || 'Not provided'],
          ['Service', service || 'Not specified'],
        ];

    const html = [
      ...htmlRows.map(([k, v]) => `<p><strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}</p>`),
      `<p><strong>${isJoin ? 'About Candidate' : 'Message'}:</strong></p>`,
      `<p>${escapeHtml(message).replace(/\r?\n/g, '<br>')}</p>`,
    ].join('');

    try {
      const transporter = transporterFactory();
      await transporter.sendMail({
        from: `"${name.replace(/"/g, '')}" <${emailUser}>`,
        to: receiverEmail,
        replyTo: email,
        subject,
        text: textLines.join('\n'),
        html,
      });

      return res.status(200).json({
        ok: true,
        id: leadId,
        message: 'Email sent successfully.',
      });
    } catch (err) {
      console.error('Contact email error:', err);
      return res.status(500).json({
        ok: false,
        error: 'Failed to send email.',
      });
    }
  });

  return router;
}

module.exports = { createContactRouter, createTransporter };
