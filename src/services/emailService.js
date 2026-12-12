const { Resend } = require('resend');

let resendClient = null;

function cleanEnv(val) {
  if (!val || typeof val !== 'string') return '';
  return val.trim().replace(/^["']|["']$/g, '').trim();
}

function getResendClient() {
  const apiKey = cleanEnv(process.env.RESEND_API_KEY);
  if (!apiKey) return null;

  if (!resendClient) {
    resendClient = new Resend(apiKey);
  }
  return resendClient;
}

function getFromAddress() {
  return cleanEnv(process.env.RESEND_FROM_EMAIL) || 'onboarding@resend.dev';
}

async function dispatchEmail({ to, subject, html, text, context = 'email' }) {
  const client = getResendClient();
  const from = getFromAddress();

  if (!client) {
    console.log(`--- [EMAIL DISPATCH - DEV SIMULATION] (${context}) ---`);
    console.log(`From: ${from}`);
    console.log(`To: ${to}`);
    console.log(`Subject: ${subject}`);
    console.log('--------------------------------------------------------');
    return { messageId: 'simulated-' + Date.now(), simulated: true };
  }

  const { data, error } = await client.emails.send({
    from,
    to,
    subject,
    html,
    text
  });

  if (error) {
    console.error(`[EMAIL ERROR] (${context}) to=${to} message=${error.message || 'Unknown Resend error'}`);
    throw new Error(error.message || 'Failed to send email via Resend.');
  }

  console.log(`[EMAIL SENT] (${context}) to=${to} id=${data?.id || 'unknown'}`);
  return { messageId: data?.id || null, simulated: false };
}

function formatExpiryDate(dateVal) {
  if (!dateVal) return 'N/A';
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return 'N/A';
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
}

function formatRemainingDays(days) {
  if (days === 0) return 'Expires Today (0 days left)';
  if (days === 1) return '1 day remaining';
  if (days > 1) return `${days} days remaining`;
  const ago = Math.abs(days);
  return `Expired ${ago} day${ago === 1 ? '' : 's'} ago`;
}

async function sendExpiryReminderEmail(user, items) {
  try {
    const itemsListHtml = items.map(item => `
      <li style="margin-bottom: 12px; padding: 10px 12px; background: #f8fafc; border-radius: 8px; border-left: 4px solid ${item.daysRemaining <= 1 ? '#e11d48' : '#f59e0b'};">
        <div style="font-size: 15px; font-weight: bold; color: #0f172a;">${item.name}</div>
        <div style="font-size: 13px; color: #475569; margin-top: 4px;">
          <strong>Category:</strong> ${item.category?.name || 'Other'} &nbsp;|&nbsp;
          <strong>Where to Store:</strong> ${item.storageLocation || 'Other'}
        </div>
        <div style="font-size: 13px; color: #475569; margin-top: 2px;">
          <strong>Expiry Date:</strong> ${formatExpiryDate(item.expiryDate)} &nbsp;|&nbsp;
          <strong style="color: ${item.daysRemaining <= 0 ? '#e11d48' : '#d97706'};">Remaining:</strong> ${formatRemainingDays(item.daysRemaining)}
        </div>
      </li>
    `).join('');

    const itemsListText = items.map(item =>
      `- ${item.name} | Category: ${item.category?.name || 'Other'} | Expiry Date: ${formatExpiryDate(item.expiryDate)} | ${formatRemainingDays(item.daysRemaining)} | Where to Store: ${item.storageLocation || 'Other'}`
    ).join('\n');

    const html = `
      <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; background: #fafafa; border-radius: 12px; border: 1px solid #e2e8f0;">
        <div style="background: linear-gradient(135deg, #6366f1 0%, #a855f7 100%); padding: 20px; border-radius: 8px; text-align: center; color: white;">
          <h1 style="margin: 0; font-size: 24px;">Expiry Reminder</h1>
          <p style="margin: 4px 0 0 0; opacity: 0.9;">Your Household Expiry Alerts</p>
        </div>
        <div style="background: white; padding: 24px; border-radius: 8px; margin-top: 16px;">
          <p style="font-size: 16px; color: #1e293b;">Hello ${user.name || 'there'},</p>
          <p style="color: #475569;">Here is your personal expiry update for upcoming or expired household items:</p>
          <ul style="list-style: none; padding-left: 0; color: #334155;">
            ${itemsListHtml}
          </ul>
          <div style="text-align: center; margin-top: 24px;">
            <a href="${process.env.CLIENT_URL || 'http://localhost:5173'}/dashboard" style="display: inline-block; background: #6366f1; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: 600;">
              Open My Expiry Dashboard
            </a>
          </div>
        </div>
        <p style="text-align: center; color: #94a3b8; font-size: 12px; margin-top: 16px;">
          This is an automated reminder from your personal Expiry Reminder assistant.
        </p>
      </div>
    `;

    return await dispatchEmail({
      to: user.email,
      subject: `⏰ Expiry Reminder: ${items.length} item(s) need your attention`,
      html,
      text: `Hello ${user.name || 'there'},\n\nHere are your upcoming expiry alerts:\n${itemsListText}\n\nCheck your dashboard: ${process.env.CLIENT_URL || 'http://localhost:5173'}/dashboard`,
      context: 'expiry-reminder'
    });
  } catch (error) {
    console.error('Error sending reminder email:', error.message || error);
    return null;
  }
}

async function sendTestEmail(user) {
  const html = `
    <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; background: #fafafa; border-radius: 12px; border: 1px solid #e2e8f0;">
      <div style="background: linear-gradient(135deg, #6366f1 0%, #a855f7 100%); padding: 20px; border-radius: 8px; text-align: center; color: white;">
        <h1 style="margin: 0; font-size: 24px;">Test Email Successful</h1>
        <p style="margin: 4px 0 0 0; opacity: 0.9;">Expiry Reminder Notification Check</p>
      </div>
      <div style="background: white; padding: 24px; border-radius: 8px; margin-top: 16px;">
        <p style="font-size: 16px; color: #1e293b;">Hello ${user.name || 'there'},</p>
        <p style="color: #475569;">This is a test email from <strong>Expiry Reminder</strong>.</p>
        <p style="color: #475569;">Your email notifications are configured to send alerts to <strong>${user.email}</strong> at 7 days, 3 days, 1 day before expiry, and on the expiry date.</p>
      </div>
    </div>
  `;

  const info = await dispatchEmail({
    to: user.email,
    subject: '✅ Test Email - Expiry Reminder Notifications',
    html,
    text: `Hello ${user.name || 'there'},\nThis is a test email from Expiry Reminder. Alerts will be sent to ${user.email}.`,
    context: 'test-email'
  });

  return {
    success: true,
    simulated: Boolean(info?.simulated),
    messageId: info?.messageId
  };
}

async function sendPasswordResetEmail(user, resetToken) {
  try {
    const clientUrl = (cleanEnv(process.env.CLIENT_URL) || 'http://localhost:5173').replace(/\/+$/, '');
    const resetUrl = `${clientUrl}/reset-password?token=${encodeURIComponent(resetToken)}&email=${encodeURIComponent(user.email)}`;

    const html = `
      <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; background: #fafafa; border-radius: 12px; border: 1px solid #e2e8f0;">
        <div style="background: linear-gradient(135deg, #6366f1 0%, #a855f7 100%); padding: 20px; border-radius: 8px; text-align: center; color: white;">
          <h1 style="margin: 0; font-size: 24px;">Password Reset Request</h1>
        </div>
        <div style="background: white; padding: 24px; border-radius: 8px; margin-top: 16px;">
          <p style="font-size: 16px; color: #1e293b;">Hello ${user.name},</p>
          <p style="color: #475569;">You requested a password reset for your Expiry Reminder account. Click the button below to reset your password. This link is valid for 1 hour.</p>
          <div style="text-align: center; margin: 24px 0;">
            <a href="${resetUrl}" style="display: inline-block; background: #6366f1; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: 600;">
              Reset My Password
            </a>
          </div>
          <p style="color: #94a3b8; font-size: 13px;">Or copy and paste this link: ${resetUrl}</p>
          <p style="color: #94a3b8; font-size: 13px;">If you did not request this reset, you can safely ignore this email.</p>
        </div>
      </div>
    `;

    return await dispatchEmail({
      to: user.email,
      subject: '🔑 Password Reset Request - Expiry Reminder',
      html,
      text: `Hello ${user.name},\nReset your password here: ${resetUrl}`,
      context: 'password-reset'
    });
  } catch (error) {
    console.error('Error sending reset email:', error.message || error);
    return null;
  }
}

module.exports = {
  sendExpiryReminderEmail,
  sendPasswordResetEmail,
  sendTestEmail
};
