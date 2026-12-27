import { createServer } from 'node:http';
import { config } from './config/config.js';
import { logger } from './logger/logger.js';
import { createApp } from './app.js';
import { createMatchEventBridge } from './events/redis-pubsub.js';
import { attachWebSocketServer } from './websocket/server.js';

const app = createApp();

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
