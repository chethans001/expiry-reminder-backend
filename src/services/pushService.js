const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getMessaging } = require('firebase-admin/messaging');
const prisma = require('../config/db');

let firebaseInitialized = false;
let warnedMissingConfig = false;

function cleanEnv(val) {
  if (!val || typeof val !== 'string') return '';
  return val.trim().replace(/^["']|["']$/g, '').trim();
}

function getFirebaseMessaging() {
  if (!firebaseInitialized) {
    if (getApps().length > 0) {
      firebaseInitialized = true;
      return getMessaging();
    }

    let credential = null;
    const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

    if (rawJson && rawJson.trim()) {
      try {
        const parsed = JSON.parse(rawJson.trim());
        if (parsed.private_key && typeof parsed.private_key === 'string') {
          parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
        }
        credential = cert(parsed);
      } catch (err) {
        console.error('[FCM] Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON:', err.message);
        return null;
      }
    } else {
      const projectId = cleanEnv(process.env.FIREBASE_PROJECT_ID);
      const clientEmail = cleanEnv(process.env.FIREBASE_CLIENT_EMAIL);
      const privateKey = cleanEnv(process.env.FIREBASE_PRIVATE_KEY).replace(/\\n/g, '\n');

      if (projectId && clientEmail && privateKey) {
        credential = cert({
          projectId,
          clientEmail,
          privateKey
        });
      }
    }

    if (!credential) {
      if (!warnedMissingConfig) {
        console.warn('[FCM] Firebase Admin credentials are not configured. Push notifications disabled.');
        warnedMissingConfig = true;
      }
      return null;
    }

    try {
      initializeApp({ credential });
      firebaseInitialized = true;
      console.log('[FCM] Firebase Admin SDK initialized.');
    } catch (err) {
      console.error('[FCM] Failed to initialize Firebase Admin SDK:', err.message);
      return null;
    }
  }

  return getMessaging();
}

/**
 * Sends a push notification via FCM to all registered devices for a user.
 * Automatically removes invalid/expired tokens from the database.
 */
async function sendPushToUser(userId, { title, body, data = {} }) {
  const messaging = getFirebaseMessaging();
  if (!messaging) {
    return { sent: 0, skipped: true };
  }

  const deviceRows = await prisma.deviceToken.findMany({
    where: { userId },
    select: { id: true, token: true, platform: true }
  });

  if (!deviceRows.length) {
    return { sent: 0 };
  }

  // Ensure all data values are strings as required by FCM
  const stringData = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined && v !== null) {
      stringData[k] = String(v);
    }
  }

  const androidTokens = deviceRows.filter((d) => d.platform === 'android').map((d) => d.token);
  const webTokens = deviceRows.filter((d) => d.platform !== 'android').map((d) => d.token);

  try {
    let successCount = 0;
    let failureCount = 0;
    const invalidTokens = [];

    const collectFailures = (response, tokenList) => {
      successCount += response.successCount || 0;
      failureCount += response.failureCount || 0;
      response.responses.forEach((res, idx) => {
        if (!res.success) {
          const code = res.error?.code;
          if (
            code === 'messaging/registration-token-not-registered' ||
            code === 'messaging/invalid-registration-token'
          ) {
            invalidTokens.push(tokenList[idx]);
          } else {
            console.warn(`[FCM] Delivery failure for user ${userId}:`, res.error?.message || code);
          }
        }
      });
    };

    // Android: send data-only FCM so ExpiryFirebaseMessagingService always builds the notification
    // with NotificationCompat.Builder (setSmallIcon(R.drawable.ic_stat_notification), setLargeIcon(null))
    if (androidTokens.length > 0) {
      const androidRes = await messaging.sendEachForMulticast({
        tokens: androidTokens,
        data: {
          ...stringData,
          title: String(title || 'Expiry Reminder'),
          body: String(body || 'You have an item expiry update.'),
          channelId: 'expiry_reminders_v2',
          sound: 'expiry_reminder_tone'
        },
        android: {
          priority: 'high'
        }
      });
      collectFailures(androidRes, androidTokens);
    }

    // Web: keep notification + webpush payload
    if (webTokens.length > 0) {
      const webRes = await messaging.sendEachForMulticast({
        tokens: webTokens,
        notification: { title, body },
        data: stringData,
        webpush: {
          notification: {
            icon: '/favicon.svg',
            badge: '/favicon.svg'
          }
        }
      });
      collectFailures(webRes, webTokens);
    }

    if (invalidTokens.length > 0) {
      await prisma.deviceToken.deleteMany({
        where: { token: { in: invalidTokens } }
      });
    }

    console.log(`[FCM] Sent push to user=${userId} success=${successCount} failed=${failureCount}`);
    return { sent: successCount, failed: failureCount };
  } catch (err) {
    console.error(`[FCM] Error sending push to user ${userId}:`, err.message);
    return { sent: 0, error: err.message };
  }
}

module.exports = {
  getFirebaseMessaging,
  sendPushToUser
};
