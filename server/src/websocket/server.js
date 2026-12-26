import { WebSocketServer } from 'ws';
import { attachMatchClient } from './connections.js';

const maxBigint = 9223372036854775807n;

function parseParameters(requestUrl) {
  let url;
  try {
    url = new URL(requestUrl, 'http://localhost');
  } catch {
    return null;
  }
  if (url.pathname !== '/ws') return null;

  const matchIds = url.searchParams.getAll('matchId');
  const sinceValues = url.searchParams.getAll('since');
  if (matchIds.length !== 1 || sinceValues.length > 1 || !/^\d+$/.test(matchIds[0])) {
    return null;
  }

  const matchId = BigInt(matchIds[0]);
  const sinceText = sinceValues[0] ?? '0';
  if (matchId < 1n || matchId > maxBigint || !/^\d+$/.test(sinceText)) return null;
  const since = BigInt(sinceText);
  if (since < 0n || since > maxBigint) return null;
  return { matchId: matchId.toString(), since: since.toString() };
}

function rejectUpgrade(socket, status, message) {
  if (socket.destroyed) return;
  socket.end(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
}

export function attachWebSocketServer(server) {
  const webSocketServer = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    const params = parseParameters(request.url ?? '');
    if (!params) {
      rejectUpgrade(socket, '400 Bad Request', 'Invalid WebSocket request');
      return;
    }

    webSocketServer.handleUpgrade(request, socket, head, (ws) => {
      webSocketServer.emit('connection', ws, params);
    });
  });

  webSocketServer.on('connection', (ws, params) => {
    void attachMatchClient(ws, params.matchId, params.since);
  });

  server.on('close', () => {
    for (const client of webSocketServer.clients) client.close(1001, 'Server shutting down');
    webSocketServer.close();
  });

  return webSocketServer;
}
