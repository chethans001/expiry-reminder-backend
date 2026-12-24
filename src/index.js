require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');
const rateLimit = require('express-rate-limit');

const authRoutes = require('./routes/authRoutes');
const productRoutes = require('./routes/productRoutes');
const categoryRoutes = require('./routes/categoryRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const reportRoutes = require('./routes/reportRoutes');
const emailReminderRoutes = require('./routes/emailReminderRoutes');
const { initCron } = require('./services/cronService');

const app = express();
const PORT = process.env.PORT || 5000;

app.disable('x-powered-by');
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

// Enable reverse proxy trust for deployments behind Render / proxies (for secure cookies and accurate rate limiting)
app.set('trust proxy', 1);

// CORS configuration supporting production Vercel frontend, Capacitor Android, and local dev
const allowedOrigins = [
  'https://expiry-reminder-0318.vercel.app',
  process.env.CLIENT_URL,
  process.env.FRONTEND_URL,
  'capacitor://localhost',
  'http://localhost',
  'https://localhost',
  'http://localhost:5173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  'http://localhost:4173'
].filter(Boolean).map(o => o.trim().replace(/\/+$/, '').toLowerCase());

app.use(cors({
  origin: (origin, callback) => {
    // Allow native mobile clients, Apps Script, curl, or same-origin requests without Origin
    if (!origin) return callback(null, true);

    const lowerOrigin = origin.toLowerCase().trim().replace(/\/+$/, '');
    const isExplicitlyAllowed = allowedOrigins.includes(lowerOrigin);
    const isDevLocalhost = process.env.NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(lowerOrigin);

    if (isExplicitlyAllowed || isDevLocalhost) {
      return callback(null, origin);
    }

    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept'],
  exposedHeaders: ['Content-Range', 'X-Content-Range']
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many requests from this IP, please try again later.'
  }
});
app.use('/api/', limiter);

// Stricter brute-force protection for authentication & password recovery endpoints
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many authentication attempts. Please try again in 15 minutes.'
  }
});
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use('/api/auth/forgot-password', authLimiter);
app.use('/api/auth/reset-password', authLimiter);

// Request parsing
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve uploaded product images
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'healthy',
    application: 'Expiry Reminder API',
    timestamp: new Date().toISOString()
  });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/email-reminders', emailReminderRoutes);

// 404 Route Handler for unmatched API calls
app.all('/api/*', (req, res) => {
  res.status(404).json({
    success: false,
    message: 'API route not found'
  });
});

// Serve frontend production build if available
const frontendDist = path.join(__dirname, '../../frontend/dist');
app.use(express.static(frontendDist));
app.get('*', (req, res, next) => {
  const indexPath = path.join(frontendDist, 'index.html');
  res.sendFile(indexPath, (err) => {
    if (err) next();
  });
});

// Global Error Handler
app.use((err, req, res, next) => {
  const status = err?.status && err.status >= 400 && err.status < 500 ? err.status : 500;
  console.error(JSON.stringify({
    level: 'error',
    event: 'unhandled_application_error',
    method: req.method,
    path: (req.originalUrl || req.url || '').split('?')[0],
    status,
    errorName: err?.name || 'Error',
    errorCode: err?.code || null,
    message: err?.message || 'Unknown error',
    timestamp: new Date().toISOString()
  }));
  if (err && err.name === 'MulterError') {
    const message = err.code === 'LIMIT_FILE_SIZE'
      ? 'Uploaded file exceeds the 5 MB size limit.'
      : 'Invalid file upload request.';
    return res.status(400).json({ success: false, message });
  }
  const message = status < 500 && err?.message ? err.message : 'Internal Server Error';
  return res.status(status).json({
    success: false,
    message
  });
});

// Start Express Server
app.listen(PORT, () => {
  console.log(`===============================================`);
  console.log(` 🚀 Expiry Reminder Server running on port ${PORT}`);
  console.log(` 🌐 Health check: http://localhost:${PORT}/api/health`);
  console.log(`===============================================`);

  // Initialize background cron scheduler
  initCron();
});
