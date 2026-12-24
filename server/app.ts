import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { healthRouter } from './routes/health.js';
import { authRouter } from './routes/auth.js';
import { settingsRouter } from './routes/settings.js';
import { productsRouter } from './routes/products.js';
import { customersRouter } from './routes/customers.js';
import { suppliersRouter } from './routes/suppliers.js';
import { invoicesRouter } from './routes/invoices.js';
import { inventoryRouter } from './routes/inventory.js';
import { purchasesRouter } from './routes/purchases.js';
import { paymentsRouter } from './routes/payments.js';
import { reportsRouter } from './routes/reports.js';
import { dashboardRouter } from './routes/dashboard.js';
import { runtimeRouter } from './routes/runtime.js';
import { offlineRuntime } from './offline/runtime.js';
import { errorHandler } from './middleware/errorHandler.js';
import { csrfOriginGuard } from './middleware/csrf.js';
import { invalidateServerCache } from './utils/cache.js';

let cachedOfflineRouter: express.Router | null = null;
async function getLazyOfflineRouter(): Promise<express.Router> {
  if (!cachedOfflineRouter) {
    const mod = await import('./offline/offlineRouter.js');
    cachedOfflineRouter = mod.createOfflineApiRouter();
  }
  return cachedOfflineRouter;
}

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: { action: 'sameorigin' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      noSniff: true,
      hidePoweredBy: true,
    })
  );

  app.use(
    cors({
      origin: env.NODE_ENV === 'production' ? env.APP_URL : true,
      credentials: true,
    })
  );

  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use(cookieParser());

  // Never allow browser/proxy caching of private financial API responses
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Defense-in-depth CSRF Origin/Referer check on mutating API calls
  app.use('/api', csrfOriginGuard);

  // Automatically invalidate read caches whenever any mutating business request completes
  app.use('/api', (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      res.on('finish', () => {
        if (res.statusCode < 400) {
          invalidateServerCache();
        }
      });
    }
    next();
  });

  // Public system, runtime status & auth endpoints
  app.use('/api/health', healthRouter);
  app.use('/api/runtime', runtimeRouter);

  // Local Desktop Dual-Mode Offline Interceptor (NEVER loaded on Vercel serverless cloud)
  app.use('/api', (req, res, next) => {
    if (!offlineRuntime.isLocalDualModeEnabled()) {
      next();
      return;
    }
    getLazyOfflineRouter()
      .then((router) => router(req, res, next))
      .catch(next);
  });

  app.use('/api/auth', authRouter);

  // Protected business module endpoints (Single Owner only)
  app.use('/api/settings', settingsRouter);
  app.use('/api/products', productsRouter);
  app.use('/api/customers', customersRouter);
  app.use('/api/suppliers', suppliersRouter);
  app.use('/api/invoices', invoicesRouter);
  app.use('/api/inventory', inventoryRouter);
  app.use('/api/purchases', purchasesRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/dashboard', dashboardRouter);

  // Unknown API route handler
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
  });

  app.use(errorHandler);

  return app;
}

export const app = createApp();
