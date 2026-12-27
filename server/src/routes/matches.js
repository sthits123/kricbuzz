import { Router } from 'express';
import { logger } from '../logger/logger.js';
import { AskMatchSchema } from '../dtos/ask-match.js';
import { ChatMessageSchema } from '../dtos/chat.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { PredictionSchema } from '../dtos/prediction.js';
import { getMatchBalls, listMatches } from '../repositories/matches.js';
import { getInningsSummaryRecord } from '../repositories/innings-summary.js';
import { askMatch, AskMatchError } from '../services/ask-match.js';
import { ChatError, sendChatMessage } from '../services/chat.js';
import {
  createPrediction,
  getMatchLeaderboard,
  PredictionError,
} from '../repositories/predictions.js';
import { startMatchSimulation } from '../simulator/service.js';

const router = Router();

function validMatchId(id) {
  return /^\d+$/.test(id) && BigInt(id) > 0n && BigInt(id) <= 9223372036854775807n;
}

router.get('/', async (req, res) => {
  try {
    return res.json({ matches: await listMatches() });
  } catch (error) {
    logger.error({ err: error }, 'Unable to load matches');
    return res.status(500).json({ message: 'Unable to load matches' });
  }
});

router.get('/:id/balls', async (req, res) => {
  if (!validMatchId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid match id' });
  }

  const sinceValue = req.query.since ?? '0';
  if (
    typeof sinceValue !== 'string' ||
    !/^\d+$/.test(sinceValue) ||
    !Number.isSafeInteger(Number(sinceValue))
  ) {
    return res.status(400).json({ message: 'Invalid since sequence' });
  }

  try {
    const balls = await getMatchBalls(req.params.id, sinceValue);
    if (balls === null) {
      return res.status(404).json({ message: 'Match not found' });
    }
    return res.json({ balls });
  } catch (error) {
    logger.error({ err: error, matchId: req.params.id }, 'Unable to load match deliveries');
    return res.status(500).json({ message: 'Unable to load match deliveries' });
  }
});

router.get('/:id/summary', async (req, res) => {
  if (!validMatchId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid match id' });
  }

  const inningsValue = req.query.innings ?? '1';
  if (
    typeof inningsValue !== 'string' ||
    !/^[12]$/.test(inningsValue)
  ) {
    return res.status(400).json({ message: 'Invalid innings number' });
  }

  try {
    const result = await getInningsSummaryRecord(req.params.id, Number(inningsValue));
    if (!result.matchExists) {
      return res.status(404).json({ message: 'Match not found' });
    }
    if (!result.inningsExists) {
      return res.status(404).json({ message: 'Innings not found' });
    }
    if (!result.completed) {
      return res.status(409).json({ message: 'Innings is not complete' });
    }
    if (!result.summary) {
      return res.status(503).json({ message: 'Innings summary is not available' });
    }
    return res.json({ summary: result.summary });
  } catch (error) {
    logger.error(
      { err: error, matchId: req.params.id, innings: Number(inningsValue) },
      'Unable to load innings summary',
    );
    return res.status(500).json({ message: 'Unable to load innings summary' });
  }
});

router.post('/:id/predictions', authenticate, authorize('fan'), async (req, res) => {
  if (!validMatchId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid match id' });
  }
  const parsed = PredictionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid prediction' });
  }

  try {
    const prediction = await createPrediction(req.user.id, req.params.id, parsed.data);
    return res.status(201).json({ prediction });
  } catch (error) {
    if (error instanceof PredictionError) {
      return res.status(error.status).json({ message: error.message });
    }
    logger.error({ err: error, matchId: req.params.id }, 'Unable to submit prediction');
    return res.status(500).json({ message: 'Unable to submit prediction' });
  }
});

router.get('/:id/leaderboard', async (req, res) => {
  if (!validMatchId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid match id' });
  }
  try {
    const leaderboard = await getMatchLeaderboard(req.params.id);
    if (leaderboard === null) {
      return res.status(404).json({ message: 'Match not found' });
    }
    return res.json({ leaderboard });
  } catch (error) {
    logger.error({ err: error, matchId: req.params.id }, 'Unable to load leaderboard');
    return res.status(500).json({ message: 'Unable to load leaderboard' });
  }
});

router.post('/:id/chat', authenticate, authorize('fan'), async (req, res) => {
  if (!validMatchId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid match id' });
  }
  const parsed = ChatMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid chat message' });
  }

  try {
    const message = await sendChatMessage({
      matchId: req.params.id,
      userId: req.user.id,
      text: parsed.data.text,
    });
    return res.status(201).json({ message });
  } catch (error) {
    if (error instanceof ChatError) {
      if (error.status === 503) {
        logger.error({ err: error, matchId: req.params.id }, 'Chat moderation unavailable');
      }
      return res.status(error.status).json({ message: error.message });
    }
    logger.error({ err: error, matchId: req.params.id }, 'Unable to send chat message');
    return res.status(500).json({ message: 'Unable to send chat message' });
  }
});

router.post('/:id/ask', authenticate, async (req, res) => {
  if (!validMatchId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid match id' });
  }
  const parsed = AskMatchSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid question' });
  }

  try {
    return res.json(await askMatch(req.params.id, parsed.data.question));
  } catch (error) {
    if (error instanceof AskMatchError) {
      if (error.status === 503) {
        logger.error({ err: error, matchId: req.params.id }, 'Ask the Match unavailable');
      }
      return res.status(error.status).json({ message: error.message });
    }
    logger.error({ err: error, matchId: req.params.id }, 'Unable to answer match question');
    return res.status(500).json({ message: 'Unable to answer question' });
  }
});

router.post('/:id/simulate', authenticate, authorize('admin'), async (req, res) => {
  if (!validMatchId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid match id' });
  }
  try {
    const result = await startMatchSimulation(req.params.id);
    if (!result.started) {
      return res.status(result.status).json({ message: result.message });
    }
    return res.status(202).json({
      message: 'Match simulation started',
      matchId: result.matchId,
      status: 'simulating',
    });
  } catch (error) {
    logger.error({ err: error, matchId: req.params.id }, 'Unable to start match simulation');
    return res.status(500).json({ message: 'Unable to start match simulation' });
  }
});

export default router;
