import express from 'express';
import { createServer } from 'node:http';
import { config } from './config/config.js';
import { logger } from './logger/logger.js';
import { createMatchEventBridge } from './events/redis-pubsub.js';
import adminRouter from './routes/admin.js';
import authRouter from './routes/auth.js';
import matchesRouter from './routes/matches.js';
import { attachWebSocketServer } from './websocket/server.js';

const app = express();

app.use(express.json());

app.get('/api/health', (req, res) => {
  return res.json({ status: 'ok' });
});

app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);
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

const PORT = config.port;
const server = createServer(app);
attachWebSocketServer(server);
const matchEventBridge = createMatchEventBridge();
void matchEventBridge.start();
server.on('close', () => {
  void matchEventBridge.close();
});
server.listen(PORT, () => {
  logger.info(`Server is running on port ${PORT}`);
});
