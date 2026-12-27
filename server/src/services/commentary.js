import { logger } from '../logger/logger.js';
import { updateBallCommentary } from '../repositories/matches.js';
import { generateGeminiText } from '../gemini/client.js';
import { emitDeliveryCommentary } from '../events/delivery-bus.js';

const commentarySystemInstruction = 'Select one supplied commentary option. The options are already grounded in persisted delivery data. Do not add, alter, or infer any event or statistic. Return only the requested JSON.';

function commentaryOptions(delivery) {
  const extras = delivery.extras.runs
    ? `${delivery.extras.runs} ${delivery.extras.type} extra runs`
    : 'no extras';
  const wicket = delivery.wickets > 0
    ? `${delivery.wickets} wicket${delivery.wickets === 1 ? '' : 's'}`
    : 'no wicket';
  const details = `${delivery.batterRuns} batter runs, ${extras}, ${wicket}, ${delivery.totalRuns} total runs`;
  const overAndBall = `${delivery.overNumber}.${delivery.ballNumber}`;

  return [
    { id: 'line-1', text: `Over ${overAndBall}: ${delivery.batter} faces ${delivery.bowler}; ${details}.` },
    { id: 'line-2', text: `${delivery.batter} against ${delivery.bowler} at ${overAndBall}: ${details}.` },
  ];
}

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
  const options = commentaryOptions(delivery);
  const result = await generate(
    JSON.stringify({ facts, options }),
    {
      systemInstruction: commentarySystemInstruction,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          candidateId: {
            type: 'STRING',
            enum: options.map((option) => option.id),
          },
        },
        required: ['candidateId'],
      },
    },
  );
  if (result.blocked || typeof result.text !== 'string') {
    throw new Error('Gemini could not generate commentary for the delivery');
  }

  let selection;
  try {
    selection = JSON.parse(result.text);
  } catch (error) {
    throw new Error('Gemini returned invalid delivery commentary', { cause: error });
  }
  const commentary = options.find((option) => option.id === selection.candidateId)?.text;
  if (!commentary || commentary.length > 200 || /[\r\n]/.test(commentary)) {
    throw new Error('Gemini selected an invalid commentary option');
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
