import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import morgan from 'morgan';

import { env } from './config/env.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';

export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
      credentials: false,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(
    morgan(env.isProduction ? 'combined' : 'dev', {
      skip: (req) => req.method === 'OPTIONS',
    }),
  );

  return app;
}

export async function buildApp(): Promise<Express> {
  const app = createApp();

  // Routes are imported after env validation so a bad .env fails loudly first.
  const { apiRouter } = await import('./routes/index.js');
  app.use('/api', apiRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
