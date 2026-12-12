const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const emailReminderController = require('../controllers/emailReminderController');

function cleanEnv(val) {
  if (!val || typeof val !== 'string') return '';
  return val.trim().replace(/^["']|["']$/g, '').trim();
}

function timingSafeMatch(a, b) {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifySharedSecret(req, res, next) {
  const expectedSecret = cleanEnv(
    process.env.EMAIL_REMINDER_SECRET || process.env.APPS_SCRIPT_SECRET
  );

  if (!expectedSecret) {
    return res.status(500).json({
      success: false,
      message: 'Email reminder shared secret is not configured on the server.'
    });
  }

  let providedSecret = cleanEnv(
    req.headers['x-api-secret'] || req.headers['x-apps-script-secret']
  );

  if (!providedSecret) {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      providedSecret = cleanEnv(authHeader.slice(7));
    }
  }

  if (!providedSecret || !timingSafeMatch(providedSecret, expectedSecret)) {
    return res.status(401).json({
      success: false,
      message: 'Unauthorized: invalid or missing email reminder secret.'
    });
  }

  next();
}

router.use(verifySharedSecret);

router.get('/pending', emailReminderController.getPendingReminders);
router.post('/complete', emailReminderController.completeReminders);

module.exports = router;
