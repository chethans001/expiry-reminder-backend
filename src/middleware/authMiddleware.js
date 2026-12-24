const jwt = require('jsonwebtoken');
const prisma = require('../config/db');
const { getSupabaseServerClient, findOrCreateUserByEmail } = require('../utils/supabaseUserSync');
const { runWithUserContext, runWithSystemContext } = require('../utils/rlsContext');

function getJwtSecret() {
  const raw = process.env.JWT_SECRET;
  const cleaned = typeof raw === 'string' ? raw.trim().replace(/^["']|["']$/g, '').trim() : '';
  if (!cleaned) {
    throw new Error('JWT_SECRET environment variable is not configured.');
  }
  return cleaned;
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
      user = await runWithSystemContext('auth_middleware_jwt', async () => {
        let found = null;
        if (decoded?.id) {
          found = await prisma.user.findUnique({
            where: { id: decoded.id },
            select: {
              id: true,
              name: true,
              email: true,
              avatar: true,
              createdAt: true
            }
          });
        }
        if (!found && decoded?.email) {
          found = await prisma.user.findUnique({
            where: { email: decoded.email.toLowerCase().trim() },
            select: {
              id: true,
              name: true,
              email: true,
              avatar: true,
              createdAt: true
            }
          });
        }
        return found;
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
          const meta = data.user.user_metadata || {};
          user = await runWithSystemContext('auth_middleware_supabase', () =>
            findOrCreateUserByEmail({
              email: data.user.email,
              name: meta.full_name || meta.name || meta.user_name,
              avatar: meta.avatar_url || meta.picture || null
            })
          );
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
    return runWithUserContext(user.id, () => next());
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
