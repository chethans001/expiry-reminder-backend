const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const prisma = require('../config/db');
const { sendPasswordResetEmail } = require('../services/emailService');
const { getSupabaseServerClient, findOrCreateUserByEmail } = require('../utils/supabaseUserSync');
const { runWithSystemContext } = require('../utils/rlsContext');

function getJwtSecret() {
  const raw = process.env.JWT_SECRET;
  const cleaned = typeof raw === 'string' ? raw.trim().replace(/^["']|["']$/g, '').trim() : '';
  if (!cleaned) {
    throw new Error('JWT_SECRET environment variable is not configured.');
  }
  return cleaned;
}

function generateToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email },
    getJwtSecret(),
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
}

// 1. Register User
exports.register = (req, res) => runWithSystemContext('auth_register', async () => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Name, email, and password are required.'
      });
    }

    const emailClean = email.toLowerCase().trim();

    // Check existing
    const existing = await prisma.user.findUnique({
      where: { email: emailClean }
    });

    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'An account with this email already exists.'
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long.'
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await prisma.user.create({
      data: {
        name: name.trim(),
        email: emailClean,
        password: hashedPassword,
        preference: {
          create: {
            emailNotifications: true,
            inAppNotifications: true,
            notify30Days: true,
            notify15Days: true,
            notify7Days: true,
            notify3Days: true,
            notify1Day: true,
            notifyOnExpiry: true,
            notifyAfterExpiry: true
          }
        }
      },
      select: {
        id: true,
        name: true,
        email: true,
        avatar: true,
        createdAt: true
      }
    });

    const token = generateToken(user);

    return res.status(201).json({
      success: true,
      message: 'Registration successful! Welcome to Expiry Reminder.',
      token,
      user
    });
  } catch (error) {
    console.error('Register error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error registering account. Please try again.'
    });
  }
});

// 2. Login User
exports.login = (req, res) => runWithSystemContext('auth_login', async () => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both email and password.'
      });
    }

    const emailClean = email.toLowerCase().trim();

    const user = await prisma.user.findUnique({
      where: { email: emailClean }
    });

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    const token = generateToken(user);

    return res.json({
      success: true,
      message: 'Logged in successfully.',
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        avatar: user.avatar,
        createdAt: user.createdAt
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error during login.'
    });
  }
});

// 3. Get Current User Profile
exports.getProfile = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true,
        name: true,
        email: true,
        avatar: true,
        createdAt: true,
        preference: true
      }
    });

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    return res.json({ success: true, user });
  } catch (error) {
    console.error('Profile fetch error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch user profile.' });
  }
};

// 4. Update Profile
exports.updateProfile = async (req, res) => {
  try {
    const { name, email, avatar } = req.body;
    const updateData = {};

    if (name !== undefined && name.trim()) {
      updateData.name = name.trim();
    }
    if (avatar !== undefined) {
      updateData.avatar = avatar;
    }

    if (email !== undefined) {
      const cleanEmail = email.toLowerCase().trim();
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(cleanEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Please enter a valid email address.'
        });
      }

      const existingUser = await prisma.user.findUnique({
        where: { email: cleanEmail }
      });

      if (existingUser && existingUser.id !== req.user.id) {
        return res.status(400).json({
          success: false,
          message: 'An account with this email already exists.'
        });
      }

      updateData.email = cleanEmail;
    }

    const updated = await prisma.user.update({
      where: { id: req.user.id },
      data: updateData,
      select: {
        id: true,
        name: true,
        email: true,
        avatar: true,
        createdAt: true
      }
    });

    return res.json({
      success: true,
      message: 'Profile updated successfully.',
      user: updated
    });
  } catch (error) {
    console.error('Update profile error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update profile.' });
  }
};

// 5. Change Password
exports.changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Current password and new password are required.'
      });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 6 characters.'
      });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.id }
    });

    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
      return res.status(400).json({
        success: false,
        message: 'Current password does not match.'
      });
    }

    const hashedNew = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({
      where: { id: req.user.id },
      data: { password: hashedNew }
    });

    return res.json({
      success: true,
      message: 'Password changed successfully.'
    });
  } catch (error) {
    console.error('Change password error:', error);
    return res.status(500).json({ success: false, message: 'Failed to change password.' });
  }
};

// 6. Forgot Password (Request Reset)
exports.forgotPassword = (req, res) => runWithSystemContext('auth_forgot_password', async () => {
  try {
    const { email } = req.body;
    if (!email || !email.trim()) {
      return res.status(400).json({ success: false, message: 'Email is required.' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const user = await prisma.user.findUnique({
      where: { email: cleanEmail }
    });

    const genericSuccessMessage =
      'If that email is registered, a password reset link has been sent.';

    if (!user) {
      return res.json({
        success: true,
        message: genericSuccessMessage
      });
    }

    const rawResetToken = crypto.randomBytes(32).toString('hex');
    const hashedResetToken = crypto.createHash('sha256').update(rawResetToken).digest('hex');
    const resetExpires = new Date(Date.now() + 3600000); // 1 hour

    await prisma.user.update({
      where: { id: user.id },
      data: {
        resetPasswordToken: hashedResetToken,
        resetPasswordExpires: resetExpires
      }
    });

    const emailResult = await sendPasswordResetEmail(user, rawResetToken);
    if (!emailResult) {
      console.error('Password reset email dispatch failed for user id:', user.id);
      return res.status(500).json({
        success: false,
        message: 'Unable to send reset email right now. Please check email server configuration.'
      });
    }

    return res.json({
      success: true,
      message: genericSuccessMessage
    });
  } catch (error) {
    console.error('Forgot password error:', error.message);
    return res.status(500).json({ success: false, message: 'Failed to process forgot password request.' });
  }
});

// 7. Reset Password with Token
exports.resetPassword = (req, res) => runWithSystemContext('auth_reset_password', async () => {
  try {
    const { token, email, newPassword } = req.body;

    if (!token || !email || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Reset link parameters and new password are required.'
      });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters.'
      });
    }

    const hashedToken = crypto.createHash('sha256').update(String(token).trim()).digest('hex');
    const cleanEmail = email.toLowerCase().trim();

    const user = await prisma.user.findFirst({
      where: {
        email: cleanEmail,
        resetPasswordToken: hashedToken,
        resetPasswordExpires: { gt: new Date() }
      }
    });

    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'Reset link is invalid, expired, or has already been used. Please request a new one.'
      });
    }

    const hashed = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashed,
        resetPasswordToken: null,
        resetPasswordExpires: null
      }
    });

    return res.json({
      success: true,
      message: 'Your password has been successfully reset. You can now log in.'
    });
  } catch (error) {
    console.error('Reset password error:', error.message);
    return res.status(500).json({ success: false, message: 'Failed to reset password.' });
  }
});

// 8. Supabase Sync (Google OAuth or Supabase Auth)
// Validates Supabase access token cryptographically on server rather than blindly trusting client
exports.supabaseSync = (req, res) => runWithSystemContext('auth_supabase_sync', async () => {
  try {
    // 1. Extract Supabase token from Authorization header or request body
    let supabaseToken = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      supabaseToken = authHeader.split(' ')[1];
    }
    if (!supabaseToken && req.body.supabaseToken) {
      supabaseToken = req.body.supabaseToken;
    }
    if (!supabaseToken && req.body.accessToken) {
      supabaseToken = req.body.accessToken;
    }

    let emailClean = null;
    let displayName = null;
    let userAvatar = null;

    const supabase = getSupabaseServerClient();

    if (supabase) {
      if (!supabaseToken) {
        return res.status(401).json({
          success: false,
          message: 'Supabase authentication token is required for server-side verification.'
        });
      }

      // Verify the token cryptographically with Supabase Auth
      let verifiedUser = null;
      let networkError = false;
      try {
        const { data, error } = await supabase.auth.getUser(supabaseToken);
        if (data?.user?.email) {
          verifiedUser = data.user;
        } else if (error) {
          console.warn('Supabase auth.getUser returned error:', error.message);
          if (
            error.name === 'AuthRetryableFetchError' ||
            error.status === 0 ||
            (typeof error.status === 'number' && error.status >= 500)
          ) {
            networkError = true;
          }
        }
      } catch (callErr) {
        networkError = true;
        console.warn('Network call to supabase.auth.getUser failed:', callErr.message);
      }

      if (networkError) {
        return res.status(503).json({
          success: false,
          message: 'Unable to reach authentication service. Please try again.'
        });
      }

      if (!verifiedUser || !verifiedUser.email) {
        return res.status(401).json({
          success: false,
          message: 'Invalid or expired Supabase authentication session. Please sign in again.'
        });
      }

      emailClean = verifiedUser.email.toLowerCase().trim();
      const meta = verifiedUser.user_metadata || {};
      displayName = (
        meta.full_name ||
        meta.name ||
        meta.user_name ||
        req.body.name ||
        emailClean.split('@')[0]
      ).trim();

      userAvatar =
        meta.avatar_url ||
        meta.picture ||
        req.body.avatar ||
        null;
    } else {
      // In dev or environment without SUPABASE_URL, fall back to validated request body
      if (process.env.NODE_ENV === 'production' && !req.body.email && !supabaseToken) {
        return res.status(500).json({
          success: false,
          message: 'Supabase server configuration is missing on the backend.'
        });
      }

      if (!req.body.email) {
        return res.status(400).json({
          success: false,
          message: 'Email is required from authentication provider.'
        });
      }

      emailClean = req.body.email.toLowerCase().trim();
      displayName = (req.body.name && req.body.name.trim()) || emailClean.split('@')[0];
      userAvatar = req.body.avatar || null;
    }

    if (!emailClean) {
      return res.status(400).json({
        success: false,
        message: 'Could not determine verified email address.'
      });
    }

    // 2. Find or create user in MySQL via Prisma
    const user = await findOrCreateUserByEmail({
      email: emailClean,
      name: displayName,
      avatar: userAvatar
    });

    // 3. Issue our application JWT for the backend session
    const token = generateToken(user);

    return res.json({
      success: true,
      message: 'Authenticated successfully.',
      token,
      user
    });
  } catch (error) {
    console.error('Supabase sync error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to synchronize authentication session.'
    });
  }
});
