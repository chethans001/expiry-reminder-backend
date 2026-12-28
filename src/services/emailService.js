function cleanEnv(val) {
  if (!val || typeof val !== 'string') return '';
  return val.trim().replace(/^["']|["']$/g, '').trim();
}

/**
 * Provider-agnostic email dispatcher for account recovery and auth emails.
 */
async function dispatchEmail({ to, subject, context = 'email' }) {
  console.log(`--- [EMAIL DISPATCH] (${context}) ---`);
  console.log(`To: ${to}`);
  console.log(`Subject: ${subject}`);
  console.log('-----------------------------------');
  return { messageId: 'pending-' + Date.now(), simulated: true };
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
      text: `Hello ${user.name},\n\nReset your Expiry Reminder password using this link (valid for 1 hour):\n${resetUrl}\n\nIf you did not request this reset, you can safely ignore this email.`,
      context: 'password-reset'
    });
  } catch (error) {
    console.error('Error sending password reset email:', error.message || error);
    return null;
  }
}

module.exports = {
  sendPasswordResetEmail
};
