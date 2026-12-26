import { getMatchBalls } from '../repositories/matches.js';
import { matchDeliveryHub } from './hub.js';

export async function attachMatchClient(ws, matchId, since, options = {}) {
  const hub = options.hub ?? matchDeliveryHub;
  const readBalls = options.readBalls ?? getMatchBalls;
  const subscription = hub.subscribe(ws, matchId, since);
  const cleanup = () => hub.unsubscribe(subscription);
  ws.on('close', cleanup);
  ws.on('error', cleanup);

  try {
    const history = await readBalls(matchId, since);
    if (subscription.closed) return;
    if (history === null) {
      ws.close(1008, 'Unknown match');
      cleanup();
      return;
    }
    hub.finishReplay(subscription, history);
  } catch {
    if (ws.readyState === 1) ws.close(1011, 'Could not load match history');
    cleanup();
  }
}
