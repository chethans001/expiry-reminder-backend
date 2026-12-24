const prisma = require('../config/db');
const { calculateExpiry } = require('../utils/calculateExpiry');
const { runExpiryCheck } = require('../services/cronService');
const { runWithSystemContext } = require('../utils/rlsContext');

/**
 * GET /api/email-reminders/pending
 * Returns unsent expiry email reminders for users with emailNotifications enabled.
 */
exports.getPendingReminders = (req, res) => runWithSystemContext('email_reminders_pending', async () => {
  try {
    // Ensure today's expiry notifications are generated even if Render woke from sleep
    await runExpiryCheck();

    const pending = await prisma.notification.findMany({
      where: {
        sentEmail: false,
        productId: { not: null },
        product: {
          isDeleted: false
        },
        user: {
          OR: [
            { preference: { is: { emailNotifications: true } } },
            { preference: { is: null } }
          ]
        }
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        user: {
          select: {
            email: true
          }
        },
        product: {
          select: {
            name: true,
            expiryDate: true
          }
        }
      }
    });

    const reminders = pending
      .filter((n) => n.user?.email && n.product)
      .map((n) => ({
        id: n.id,
        email: n.user.email,
        productName: n.product.name,
        expiryDate: n.product.expiryDate.toISOString().split('T')[0],
        daysLeft:
          typeof n.daysRemaining === 'number'
            ? n.daysRemaining
            : calculateExpiry(n.product.expiryDate).daysRemaining
      }));

    return res.json({
      success: true,
      count: reminders.length,
      reminders
    });
  } catch (error) {
    console.error('[EMAIL-REMINDERS] Failed to fetch pending reminders:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch pending email reminders.'
    });
  }
});

/**
 * POST /api/email-reminders/complete
 * Marks delivered email reminders as sentEmail = true to prevent duplicate emails.
 */
exports.completeReminders = (req, res) => runWithSystemContext('email_reminders_complete', async () => {
  try {
    const rawIds = Array.isArray(req.body?.ids)
      ? req.body.ids
      : req.body?.id !== undefined
        ? [req.body.id]
        : [];

    const validIds = [...new Set(
      rawIds
        .map((val) => Number.parseInt(val, 10))
        .filter((num) => Number.isInteger(num) && num > 0)
    )];

    if (validIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Provide at least one valid reminder id in "ids" or "id".'
      });
    }

    const result = await prisma.notification.updateMany({
      where: {
        id: { in: validIds },
        sentEmail: false
      },
      data: {
        sentEmail: true
      }
    });

    return res.json({
      success: true,
      updatedCount: result.count
    });
  } catch (error) {
    console.error('[EMAIL-REMINDERS] Failed to mark reminders complete:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to record email reminder delivery.'
    });
  }
});
