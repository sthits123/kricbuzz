import { logger } from '../logger/logger.js';
import { updateBallCommentary } from '../repositories/matches.js';
import { generateGeminiText } from '../gemini/client.js';
import { emitDeliveryCommentary } from '../events/delivery-bus.js';

const commentarySystemInstruction = 'Write one short, single-line cricket commentary sentence (at most 200 characters) using only the supplied delivery facts. Do not infer a boundary, result, score, or event that is not explicitly present. Distinguish batter runs from extras. Return only the commentary line.';

export async function generateAndPersistCommentary(
  { matchId, seq, delivery },
  {
    generate = generateGeminiText,
    save = updateBallCommentary,
    publish = emitDeliveryCommentary,
  } = {},
) {
  const facts = {
    batter: delivery.batter,
    bowler: delivery.bowler,
    over: delivery.overNumber,
    ball: delivery.ballNumber,
    batterRuns: delivery.batterRuns,
    extras: delivery.extras,
    totalRuns: delivery.totalRuns,
    wickets: delivery.wickets,
  };
  const result = await generate(JSON.stringify(facts), {
    systemInstruction: commentarySystemInstruction,
  });
  if (result.blocked || typeof result.text !== 'string') {
    throw new Error('Gemini could not generate commentary for the delivery');
  }

  const commentary = result.text.trim();
  if (!commentary || commentary.length > 200 || /[\r\n]/.test(commentary)) {
    throw new Error('Gemini returned invalid delivery commentary');
  }

  const saved = await save(matchId, seq, commentary);
  if (!saved) return null;
  publish(matchId, seq, commentary);
  return commentary;
}

export function scheduleDeliveryCommentary(
  input,
  { schedule = setImmediate, run = generateAndPersistCommentary } = {},
) {
  schedule(() => {
    void run(input).catch((error) => {
      logger.warn(
        { err: error, matchId: input.matchId, seq: input.seq },
        'Could not generate delivery commentary',
      );
    });
  });
}
