import { config } from '../config/config.js';

export class GeminiApiError extends Error {}

export async function generateGeminiText(
  prompt,
  {
    systemInstruction,
    responseSchema,
    apiKey = config.geminiApiKey,
    model = config.geminiModel,
    fetchImpl = globalThis.fetch,
  } = {},
) {
  if (!apiKey || typeof fetchImpl !== 'function') {
    throw new GeminiApiError('Gemini is not configured');
  }

  let response;
  try {
    const generationConfig = { temperature: 0 };
    if (responseSchema) {
      generationConfig.responseMimeType = 'application/json';
      generationConfig.responseSchema = responseSchema;
    }

    response = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig,
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
  } catch (error) {
    throw new GeminiApiError('Gemini request failed', { cause: error });
  }

  if (!response.ok) {
    throw new GeminiApiError('Gemini request failed');
  }

  let body;
  try {
    body = await response.json();
  } catch (error) {
    throw new GeminiApiError('Gemini returned an invalid response', { cause: error });
  }

  const blockReason = body.promptFeedback?.blockReason ?? body.blockReason;
  if (blockReason && blockReason !== 'BLOCK_REASON_UNSPECIFIED') {
    return { blocked: true, text: '' };
  }

  const text = body.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? '')
    .join('')
    .trim();
  if (!text) {
    throw new GeminiApiError('Gemini returned an invalid response');
  }
  return { blocked: false, text };
}
