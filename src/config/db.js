const { PrismaClient } = require('@prisma/client');
const { getRlsContext, runWithTx } = require('../utils/rlsContext');

const basePrisma = new PrismaClient({
  log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error']
});

const prisma = basePrisma.$extends({
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        const ctx = getRlsContext();
        const delegate = model.charAt(0).toLowerCase() + model.slice(1);

        // Reuse already-active RLS transaction if nested
        if (ctx && ctx.tx) {
          return ctx.tx[delegate][operation](args);
        }

        // Bind transaction-local PostgreSQL RLS settings (is_local = true) so
        // settings never leak across pooled connections (e.g., PgBouncer)
        if (ctx) {
          return basePrisma.$transaction(async (tx) => {
            await tx.$executeRawUnsafe(
              "SELECT set_config('app.rls_role', $1, true), set_config('app.current_user_id', $2, true)",
              ctx.role,
              ctx.userId || ''
            );
            return runWithTx(tx, () => tx[delegate][operation](args));
          });
        }

        // No RLS context present: fail-closed under PostgreSQL FORCE ROW LEVEL SECURITY
        return query(args);
      }
    }
  }
});

module.exports = prisma;
module.exports.basePrisma = basePrisma;
