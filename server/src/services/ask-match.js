import { getMatchFacts } from '../repositories/ask-match.js';
import { generateGeminiText } from '../gemini/client.js';

export const unavailableMatchAnswer = 'That information is unavailable from the match data.';

const selectionSchema = {
  type: 'OBJECT',
  properties: {
    available: { type: 'BOOLEAN' },
    factIds: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['available', 'factIds'],
};

export class AskMatchError extends Error {
  constructor(status, message, options) {
    super(message, options);
    this.status = status;
  }
}

export async function askMatch(matchId, question, {
  loadFacts = getMatchFacts,
  generate = generateGeminiText,
} = {}) {
  const facts = await loadFacts(matchId);
  if (facts === null) {
    throw new AskMatchError(404, 'Match not found');
  }

  let response;
  try {
    response = await generate(JSON.stringify({ question, facts }), {
      systemInstruction: 'Answer questions about this match by selecting only the supplied database fact IDs. The facts are the complete and exclusive source of truth. Do not use outside cricket knowledge or invent, calculate, or alter facts. If the facts do not directly answer the question, return available=false and an empty factIds array. Return only JSON.',
      responseSchema: selectionSchema,
    });
  } catch (error) {
    throw new AskMatchError(503, 'Ask the Match is temporarily unavailable', { cause: error });
  }

  if (response.blocked) {
    return { answer: unavailableMatchAnswer };
  }

  let selection;
  try {
    selection = JSON.parse(response.text);
  } catch (error) {
    throw new AskMatchError(503, 'Ask the Match returned an invalid response', { cause: error });
  }
  if (
    typeof selection.available !== 'boolean' ||
    !Array.isArray(selection.factIds) ||
    selection.factIds.some((id) => typeof id !== 'string')
  ) {
    throw new AskMatchError(503, 'Ask the Match returned an invalid response');
  }
  if (!selection.available || selection.factIds.length === 0) {
    return { answer: unavailableMatchAnswer };
  }

  const factById = new Map(facts.map((fact) => [fact.id, fact.text]));
  const selectedFacts = [...new Set(selection.factIds)].map((id) => factById.get(id));
  if (selectedFacts.some((fact) => !fact)) {
    return { answer: unavailableMatchAnswer };
  }
  return { answer: selectedFacts.join(' ') };
}
