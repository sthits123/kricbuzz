import express from 'express';
import { config } from './config/config.js';
import { createCorsMiddleware } from './middleware/cors.js';
import { logger } from './logger/logger.js';
import authRouter from './routes/auth.js';
import matchesRouter from './routes/matches.js';

export function createApp() {
  const app = express();

  app.use(createCorsMiddleware(config.corsOrigins));
  app.use(express.json());

  app.get('/api/health', (req, res) => {
    return res.json({ status: 'ok' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/matches', matchesRouter);

  app.use((error, req, res, next) => {
    if (res.headersSent) {
      return next(error);
    }
    if (error instanceof SyntaxError && 'body' in error) {
      return res.status(400).json({ message: 'Invalid JSON body' });
    }
    logger.error({ err: error }, 'Unhandled request error');
    return res.status(500).json({ message: 'Internal server error' });
  });

  return app;
}
