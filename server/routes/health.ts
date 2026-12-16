import { Router } from 'express';
import { checkDatabaseHealth } from '../db/index.js';
import { env } from '../config/env.js';

export const healthRouter = Router();

healthRouter.get('/', async (_req, res) => {
  const dbHealth = await checkDatabaseHealth();
  const statusCode = dbHealth.connected ? 200 : 503;

  res.status(statusCode).json({
    status: dbHealth.connected ? 'ok' : 'degraded',
    service: 'SIRI ENTERPRISES Billing & Inventory API',
    environment: env.NODE_ENV,
    timestamp: new Date().toISOString(),
    database: {
      connected: dbHealth.connected,
      latencyMs: dbHealth.latencyMs ?? null,
      ...(env.NODE_ENV !== 'production' && dbHealth.error ? { error: dbHealth.error } : {}),
    },
  });
});
