import { config } from '../config/config.js';

export class GeminiApiError extends Error {}

const transientStatuses = new Set([500, 502, 503, 504]);
const defaultRetryDelaysMs = [300, 900];

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function safeProviderMessage(body, apiKey) {
  const message = body?.error?.message;
  if (typeof message !== 'string') return '';
  return message
    .replaceAll(apiKey, '[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 400);
}

export async function generateGeminiText(
  prompt,
  {
    systemInstruction,
    responseSchema,
    apiKey = config.geminiApiKey,
    model = config.geminiModel,
    fallbackModel = config.geminiFallbackModel,
    fetchImpl = globalThis.fetch,
    retryDelaysMs = defaultRetryDelaysMs,
    waitImpl = wait,
  } = {},
) {
  if (!apiKey || typeof fetchImpl !== 'function') {
    throw new GeminiApiError('Gemini is not configured');
  }

  const generationConfig = { temperature: 0 };
  if (responseSchema) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = responseSchema;
  }
  const request = {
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
  };

  let response;
  let attempt = 0;
  while (true) {
    try {
      response = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        request,
      );
    } catch (error) {
      throw new GeminiApiError('Gemini request failed', { cause: error });
    }
    if (response.ok) break;

    let errorBody;
    try {
      errorBody = await response.json();
    } catch {
      errorBody = null;
    }
    const status = Number(response.status);
    const providerCode = errorBody?.error?.status;
    const providerMessage = safeProviderMessage(errorBody, apiKey);
    const details = [
      `HTTP ${status}`,
      typeof providerCode === 'string' ? providerCode : null,
      providerMessage || null,
    ].filter(Boolean).join(' - ');
    const error = new GeminiApiError(`Gemini API request failed (${details})`);
    error.status = status;
    if (typeof providerCode === 'string') error.providerCode = providerCode;
    if (transientStatuses.has(status) && attempt < retryDelaysMs.length) {
      await waitImpl(retryDelaysMs[attempt]);
      attempt += 1;
      continue;
    }
    if (transientStatuses.has(status) && fallbackModel && fallbackModel !== model) {
      try {
        return await generateGeminiText(prompt, {
          systemInstruction,
          responseSchema,
          apiKey,
          model: fallbackModel,
          fallbackModel: null,
          fetchImpl,
          retryDelaysMs: [],
          waitImpl,
        });
      } catch (fallbackError) {
        const fallbackMessage = fallbackError instanceof Error
          ? fallbackError.message
          : String(fallbackError);
        const combinedError = new GeminiApiError(
          `Gemini model ${model} failed after ${attempt + 1} attempts; fallback ${fallbackModel} failed: ${fallbackMessage}`,
          { cause: fallbackError },
        );
        combinedError.status = fallbackError?.status ?? status;
        combinedError.providerCode = fallbackError?.providerCode ?? providerCode;
        combinedError.attempts = attempt + 1 + (fallbackError?.attempts ?? 1);
        throw combinedError;
      }
    }
    error.attempts = attempt + 1;
    throw error;
  }

  let body;
  try {
    body = await response.json();
  } catch (error) {
    throw new GeminiApiError('Gemini returned an invalid response', { cause: error });
  }

  const blockReason = body.promptFeedback?.blockReason ?? body.blockReason;
  const finishReason = body.candidates?.[0]?.finishReason;
  if (
    (blockReason && blockReason !== 'BLOCK_REASON_UNSPECIFIED') ||
    ['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'].includes(finishReason)
  ) {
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
