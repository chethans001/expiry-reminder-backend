const jwt = require('jsonwebtoken');
const { createClient } = require('@supabase/supabase-js');
const prisma = require('../config/db');

function getJwtSecret() {
  const raw = process.env.JWT_SECRET || 'expiry_reminder_default_secret';
  return raw.trim().replace(/^["']|["']$/g, '');
}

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
    supabaseServerClient = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
  }
  return supabaseServerClient;
}

const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required. Please log in.'
      });
    }

    const token = authHeader.split(' ')[1]?.trim();
    if (!token || token === 'null' || token === 'undefined') {
      return res.status(401).json({
        success: false,
        message: 'Authentication token is missing. Please log in.'
      });
    }

    let user = null;
    try {
      const decoded = jwt.verify(token, getJwtSecret());
      user = await prisma.user.findUnique({
        where: { id: decoded.id },
        select: {
          id: true,
          name: true,
          email: true,
          avatar: true,
          createdAt: true
        }
      });
    } catch (jwtErr) {
      if (jwtErr.name === 'TokenExpiredError') {
        throw jwtErr;
      }

      // Fallback: cryptographically verify Supabase access token via Supabase Auth API
      const supabase = getSupabaseServerClient();
      if (supabase) {
        const { data, error } = await supabase.auth.getUser(token);
        if (!error && data?.user?.email) {
          const emailClean = data.user.email.toLowerCase().trim();
          user = await prisma.user.findUnique({
            where: { email: emailClean },
            select: {
              id: true,
              name: true,
              email: true,
              avatar: true,
              createdAt: true
            }
          });
        }
      }
    }

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User account not found. Please log in again.'
      });
    }

    req.user = user;
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        message: 'Your session has expired. Please log in again.'
      });
    }
    return res.status(401).json({
      success: false,
      message: 'Invalid authorization token.'
    });
  }
};

module.exports = { authenticate };
