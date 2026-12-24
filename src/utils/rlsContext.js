const { AsyncLocalStorage } = require('async_hooks');

const rlsStorage = new AsyncLocalStorage();

/**
 * Runs a callback with a transaction-scoped PostgreSQL RLS user context.
 * Only accepts positive integer user IDs to prevent invalid or spoofed contexts.
 */
function runWithUserContext(userId, fn) {
  const numericId = Number(userId);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    throw new Error('Invalid userId for RLS context: positive integer required.');
  }
  return rlsStorage.run(
    { role: 'user', userId: String(numericId), jobName: null, tx: null },
    fn
  );
}

/**
 * Runs a callback with an explicit system RLS context (for auth lookup, cron, and seeding).
 */
function runWithSystemContext(jobName, fn) {
  return rlsStorage.run(
    { role: 'system', userId: '', jobName: String(jobName || 'system'), tx: null },
    fn
  );
}

/**
 * Binds an active Prisma transaction client to the current RLS context so nested
 * queries inside the same context reuse the transaction instead of nesting $transaction.
 */
function runWithTx(tx, fn) {
  const current = rlsStorage.getStore();
  if (!current) {
    return fn();
  }
  return rlsStorage.run({ ...current, tx }, fn);
}

function getRlsContext() {
  return rlsStorage.getStore() || null;
}

/**
 * Wraps callback-based middleware (e.g. Multer) that breaks AsyncLocalStorage
 * propagation, re-entering runWithUserContext from verified req.user.id.
 */
function preserveUserRlsAfter(middleware) {
  return (req, res, next) => {
    middleware(req, res, (err) => {
      if (err) {
        return next(err);
      }
      if (req.user && req.user.id) {
        return runWithUserContext(req.user.id, () => next());
      }
      return next();
    });
  };
}

module.exports = {
  runWithUserContext,
  runWithSystemContext,
  runWithTx,
  getRlsContext,
  preserveUserRlsAfter
};
