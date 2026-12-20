/**
 * Smart Expiry Calculator
 * Expiry statuses:
 * - Safe: More than 30 days
 * - Expiring Soon: 1 to 30 days
 * - Expiring Today: Expires today (0 days)
 * - Expired: Expiry date has passed (< 0 days)
 */

const APP_TIMEZONE = 'Asia/Kolkata';

const istDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: APP_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

function getIstCalendarDateUtcMs(date) {
  const istDateStr = istDateFormatter.format(date); // YYYY-MM-DD in Asia/Kolkata
  const [year, month, day] = istDateStr.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

function getIstDayStart(date = new Date()) {
  const istDateStr = istDateFormatter.format(date);
  return new Date(`${istDateStr}T00:00:00+05:30`);
}

function calculateExpiry(expiryDateInput, nowInput = new Date()) {
  if (!expiryDateInput) return null;

  const expiry = new Date(expiryDateInput);
  if (Number.isNaN(expiry.getTime())) return null;

  // Normalize both dates to midnight in Asia/Kolkata for accurate Indian calendar day comparison
  const expUtc = getIstCalendarDateUtcMs(expiry);
  const todayUtc = getIstCalendarDateUtcMs(nowInput);

  const msPerDay = 1000 * 60 * 60 * 24;
  const daysRemaining = Math.round((expUtc - todayUtc) / msPerDay);

  let status = 'Safe';
  let badgeColor = 'emerald';
  let urgency = 'safe'; // 'safe' | 'low' | 'medium' | 'high' | 'critical'
  let label = '';

  if (daysRemaining < 0) {
    status = 'Expired';
    badgeColor = 'rose';
    urgency = 'critical';
    const absDays = Math.abs(daysRemaining);
    label = absDays === 1 ? 'Expired yesterday' : `Expired ${absDays} days ago`;
  } else if (daysRemaining === 0) {
    status = 'Expiring Today';
    badgeColor = 'amber';
    urgency = 'high';
    label = 'Expires today!';
  } else if (daysRemaining <= 3) {
    status = 'Expiring Soon';
    badgeColor = 'orange';
    urgency = 'high';
    label = daysRemaining === 1 ? 'Expires tomorrow' : `Expires in ${daysRemaining} days`;
  } else if (daysRemaining <= 7) {
    status = 'Expiring Soon';
    badgeColor = 'amber';
    urgency = 'medium';
    label = `Expires in ${daysRemaining} days`;
  } else if (daysRemaining <= 30) {
    status = 'Expiring Soon';
    badgeColor = 'indigo';
    urgency = 'low';
    label = `Expires in ${daysRemaining} days`;
  } else {
    status = 'Safe';
    badgeColor = 'emerald';
    urgency = 'safe';
    label = `Safe (${daysRemaining} days left)`;
  }

  return {
    daysRemaining,
    status,
    badgeColor,
    urgency,
    label,
    isUrgent: daysRemaining >= 0 && daysRemaining <= 7,
    isExpired: daysRemaining < 0,
    isExpiringToday: daysRemaining === 0
  };
}

module.exports = {
  APP_TIMEZONE,
  calculateExpiry,
  getIstDayStart
};
