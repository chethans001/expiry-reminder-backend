const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const prisma = require('../config/db');

let supabaseServerClient = null;

function getSupabaseServerClient() {
  const rawUrl = process.env.SUPABASE_URL;
  const rawKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_KEY;

  if (!rawUrl || !rawKey) return null;

  const supabaseUrl = rawUrl.trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
  const supabaseKey = rawKey.trim().replace(/^["']|["']$/g, '');
  if (!supabaseUrl || !supabaseKey) return null;

  if (!supabaseServerClient) {
    try {
      supabaseServerClient = createClient(supabaseUrl, supabaseKey, {
        auth: { persistSession: false, autoRefreshToken: false }
      });
    } catch (err) {
      console.error('Failed to initialize server-side Supabase client:', err.message);
      return null;
    }
  }
  return supabaseServerClient;
}

/**
 * Finds an existing backend user by email or creates one with default notification preferences.
 */
async function findOrCreateUserByEmail({ email, name, avatar }) {
  const emailClean = email.toLowerCase().trim();
  const displayName = (name && name.trim()) || emailClean.split('@')[0];

  let user = await prisma.user.findUnique({
    where: { email: emailClean },
    select: {
      id: true,
      name: true,
      email: true,
      avatar: true,
      createdAt: true
    }
  });

  if (!user) {
    const randomPassword = crypto.randomBytes(32).toString('hex');
    const hashedPassword = await bcrypt.hash(randomPassword, 10);

    user = await prisma.user.create({
      data: {
        name: displayName,
        email: emailClean,
        password: hashedPassword,
        avatar: avatar || null,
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
  } else if ((avatar && avatar !== user.avatar) || (name && name.trim() && name.trim() !== user.name)) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        ...(avatar && { avatar }),
        ...(name && name.trim() && { name: name.trim() })
      },
      select: {
        id: true,
        name: true,
        email: true,
        avatar: true,
        createdAt: true
      }
    });
  }

  return user;
}

module.exports = {
  getSupabaseServerClient,
  findOrCreateUserByEmail
};
