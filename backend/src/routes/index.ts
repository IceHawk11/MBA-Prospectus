import { Router } from 'express';

import { chatRouter } from './chat.js';
import { documentsRouter } from './documents.js';
import { healthRouter } from './health.js';

export const apiRouter: Router = Router();

apiRouter.use(healthRouter);
apiRouter.use(documentsRouter);
apiRouter.use(chatRouter);
