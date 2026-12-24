const cron = require('node-cron');
const prisma = require('../config/db');
const { calculateExpiry, getIstDayStart } = require('../utils/calculateExpiry');
const { sendExpiryReminderEmail } = require('./emailService');
const { sendPushToUser } = require('./pushService');
const { runWithSystemContext } = require('../utils/rlsContext');

let inFlightGlobalCheck = null;
const inFlightUserChecks = new Map();

async function runExpiryCheck(options = {}) {
  const scopedUserId = options?.userId ? Number(options.userId) : null;

  if (!scopedUserId) {
    if (inFlightGlobalCheck) {
      console.log('[CRON] Global expiry check already in progress; waiting for active run.');
      return inFlightGlobalCheck;
    }

    inFlightGlobalCheck = executeExpiryCheck(null).finally(() => {
      inFlightGlobalCheck = null;
    });
    return inFlightGlobalCheck;
  }

  if (inFlightGlobalCheck) {
    await inFlightGlobalCheck;
  }

  if (inFlightUserChecks.has(scopedUserId)) {
    console.log(`[CRON] Scoped expiry check for user ${scopedUserId} already in progress; waiting.`);
    return inFlightUserChecks.get(scopedUserId);
  }

  const userPromise = executeExpiryCheck(scopedUserId).finally(() => {
    inFlightUserChecks.delete(scopedUserId);
  });
  inFlightUserChecks.set(scopedUserId, userPromise);
  return userPromise;
}

async function executeExpiryCheck(scopedUserId) {
  return runWithSystemContext(
    scopedUserId ? `cron_user_${scopedUserId}` : 'cron_global',
    async () => {
      console.log(scopedUserId ? `[CRON] Running scoped expiry check for user ${scopedUserId}...` : '[CRON] Running daily expiry reminder job...');
  try {
    // 1. Fetch active products and today's existing notifications in two batched queries (eliminates N+1)
    const todayStart = getIstDayStart();
    const [products, existingToday] = await Promise.all([
      prisma.product.findMany({
        where: {
          isDeleted: false,
          ...(scopedUserId ? { userId: scopedUserId } : {})
        },
        include: {
          category: true,
          user: {
            include: {
              preference: true
            }
          }
        }
      }),
      prisma.notification.findMany({
        where: {
          createdAt: { gte: todayStart },
          ...(scopedUserId ? { userId: scopedUserId } : {})
        },
        select: {
          userId: true,
          productId: true,
          daysRemaining: true
        }
      })
    ]);

    const existingNotifKeys = new Set(
      existingToday
        .filter((n) => n.productId !== null)
        .map((n) => `${n.userId}:${n.productId}:${n.daysRemaining}`)
    );

    const userEmailsToBatch = new Map(); // userId -> { user, items: [] }
    const userPushToBatch = new Map(); // userId -> { alerts: [] }

    for (const product of products) {
      const user = product.user;
      if (!user) continue;

      const pref = user.preference || {
        emailNotifications: true,
        inAppNotifications: true,
        notify30Days: true,
        notify15Days: true,
        notify7Days: true,
        notify3Days: true,
        notify1Day: true,
        notifyOnExpiry: true,
        notifyAfterExpiry: true
      };

      const expiryInfo = calculateExpiry(product.expiryDate);
      const days = expiryInfo.daysRemaining;

      // Check if this interval is configured to notify
      let shouldNotify = false;
      let notificationType = 'EXPIRING_SOON';
      let title = '';
      let message = '';
      const location = typeof product.storageLocation === 'string' ? product.storageLocation.trim() : '';
      const locationSentence = location ? ` Stored in ${location}.` : '';

      if (days === 30 && pref.notify30Days) {
        shouldNotify = true;
        title = 'Expiring Soon';
        message = `${product.name} expires in 30 days.${locationSentence}`;
      } else if (days === 15 && pref.notify15Days) {
        shouldNotify = true;
        title = 'Expiring Soon';
        message = `${product.name} expires in 15 days.${locationSentence}`;
      } else if (days === 7 && pref.notify7Days) {
        shouldNotify = true;
        title = 'Expiring Soon';
        message = `${product.name} expires in 7 days.${locationSentence}`;
      } else if (days === 3 && pref.notify3Days) {
        shouldNotify = true;
        title = 'Expiring Soon';
        message = `${product.name} expires in 3 days.${locationSentence}`;
      } else if (days === 1 && pref.notify1Day) {
        shouldNotify = true;
        title = 'Expiring Tomorrow';
        message = `${product.name} expires tomorrow.${locationSentence}`;
      } else if (days === 0 && pref.notifyOnExpiry) {
        shouldNotify = true;
        notificationType = 'EXPIRING_TODAY';
        title = 'Expires Today';
        message = `${product.name} expires today. Please use it soon.`;
      } else if (days < 0 && days >= -3 && pref.notifyAfterExpiry) {
        // Notify for recently expired items
        shouldNotify = true;
        notificationType = 'EXPIRED';
        title = 'Item Expired';
        message = `${product.name} has expired.${locationSentence}`;
      }

      if (!shouldNotify) continue;

      // Prevent duplicate notification/email for the same product and stage today (IST)
      const notifKey = `${user.id}:${product.id}:${days}`;
      if (!existingNotifKeys.has(notifKey)) {
        existingNotifKeys.add(notifKey);
        const shouldSendEmail = Boolean(pref.emailNotifications && user.email);

        if (pref.inAppNotifications || shouldSendEmail) {
          const createdNotif = await prisma.notification.create({
            data: {
              userId: user.id,
              productId: product.id,
              title,
              message,
              type: notificationType,
              daysRemaining: days,
              isRead: !pref.inAppNotifications,
              sentEmail: false
            }
          });

          // Add to email batch if email notifications enabled
          if (shouldSendEmail) {
            if (!userEmailsToBatch.has(user.id)) {
              userEmailsToBatch.set(user.id, { user, items: [], notificationIds: [] });
            }
            const entry = userEmailsToBatch.get(user.id);
            entry.items.push({
              ...product,
              daysRemaining: days,
              label: expiryInfo.label
            });
            entry.notificationIds.push(createdNotif.id);
          }

          // Add to FCM push batch (deduplicated via !existingNotif above)
          if (!userPushToBatch.has(user.id)) {
            userPushToBatch.set(user.id, { alerts: [] });
          }
          userPushToBatch.get(user.id).alerts.push({
            productId: product.id,
            name: product.name,
            title,
            message,
            daysRemaining: days
          });
        }
      }
    }

    // Send batched email to each user who has alerts and mark sentEmail = true
    for (const [, { user, items, notificationIds }] of userEmailsToBatch) {
      if (items.length > 0) {
        const result = await sendExpiryReminderEmail(user, items);
        if (result && !result.simulated && notificationIds.length > 0) {
          await prisma.notification.updateMany({
            where: { id: { in: notificationIds } },
            data: { sentEmail: true }
          });
        }
      }
    }

    // Send batched FCM push notification to each user who has new alerts today
    for (const [userId, { alerts }] of userPushToBatch) {
      if (alerts.length === 1) {
        const alert = alerts[0];
        await sendPushToUser(userId, {
          title: alert.title,
          body: alert.message,
          data: {
            productId: alert.productId,
            daysRemaining: alert.daysRemaining
          }
        });
      } else if (alerts.length > 1) {
        const previewNames = alerts.slice(0, 3).map((a) => a.name).join(', ');
        const extraCount = alerts.length - 3;
        const body =
          extraCount > 0
            ? `${previewNames}, and ${extraCount} more item(s) need your attention.`
            : `${previewNames} need your attention.`;
        await sendPushToUser(userId, {
          title: `⏰ Expiry Reminder: ${alerts.length} items need attention`,
          body,
          data: {
            count: alerts.length
          }
        });
      }
    }

    console.log(`[CRON] Expiry check complete. Processed ${products.length} items.`);
  } catch (err) {
    console.error('[CRON] Error during expiry reminder job:', err);
  }
  });
}

function initCron() {
  // Schedule to run every day at 9:00 AM IST (Asia/Kolkata)
  cron.schedule(
    '0 9 * * *',
    () => {
      runExpiryCheck();
    },
    {
      timezone: 'Asia/Kolkata'
    }
  );

  // Also trigger a check after server starts
  setTimeout(() => {
    runExpiryCheck();
  }, 5000);

  console.log('[CRON] Daily notification scheduler initialized (09:00 Asia/Kolkata).');
}

module.exports = {
  initCron,
  runExpiryCheck
};
