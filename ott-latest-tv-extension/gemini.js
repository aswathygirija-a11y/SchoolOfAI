// Gemini Flash REST client with strict JSON response schemas,
// SSE streaming, runtime schema validation, retry-once-with-error-message,
// and optional Google Search grounding.

import { sanitizeUrl } from './api.js';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export const GEMINI_MODEL_OPTIONS = [
  { id: 'gemini-flash-latest', label: 'Gemini Flash Latest (Recommended)' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
  { id: '__custom__', label: 'Custom model ID…' }
];

// ---------- JSON Schemas ----------

export const PING_SCHEMA = {
  type: 'OBJECT',
  properties: {
    status: { type: 'STRING', enum: ['ok'], description: 'Must be "ok".' },
    ready: { type: 'BOOLEAN', description: 'True if the model is ready.' }
  },
  required: ['status', 'ready']
};

export const FEED_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: {
      type: 'STRING',
      description: 'Concise 1-2 sentence answer summarizing the best picks.'
    },
    recommendations: {
      type: 'ARRAY',
      description: 'Up to 8 recommended TV series across OTT networks.',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING', description: 'Exact TV series title.' },
          platform: { type: 'STRING', description: 'OTT network name (e.g. Netflix, Prime Video, Apple TV+).' },
          reason: { type: 'STRING', description: 'Concise spoiler-free reason to watch.' },
          genre: { type: 'STRING', description: 'Primary genre or short genre label.' },
          is_from_feed: { type: 'BOOLEAN', description: 'True if the title is in the provided loaded feed.' }
        },
        required: ['title', 'platform', 'reason', 'genre', 'is_from_feed']
      }
    },
    follow_up_tip: {
      type: 'STRING',
      description: 'Short helpful follow-up tip or filter suggestion.'
    }
  },
  required: ['summary', 'recommendations', 'follow_up_tip']
};

export const SERIES_TAKE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    why_watch: {
      type: 'STRING',
      description: '1-2 spoiler-free sentences explaining why to watch this series.'
    },
    vibe: {
      type: 'ARRAY',
      description: '3 to 5 short mood/tone keywords.',
      items: { type: 'STRING' }
    },
    similar_shows: {
      type: 'ARRAY',
      description: '2 to 4 similar TV series titles.',
      items: { type: 'STRING' }
    },
    verdict: {
      type: 'STRING',
      enum: ['Must Watch', 'Worth a Try', 'Niche Pick', 'Skip'],
      description: 'Overall quick recommendation verdict.'
    }
  },
  required: ['why_watch', 'vibe', 'similar_shows', 'verdict']
};

// ---------- Strict Schema Validator ----------

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function validateAgainstSchema(value, schema, path = '$') {
  if (!schema || typeof schema !== 'object') return null;

  const expectedType = String(schema.type || '').toUpperCase();

  if (expectedType === 'OBJECT') {
    if (!isPlainObject(value)) {
      return `${path} must be an object, got ${Array.isArray(value) ? 'array' : typeof value}`;
    }

    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (!Object.prototype.hasOwnProperty.call(value, reqKey) || value[reqKey] === undefined || value[reqKey] === null) {
          return `${path} is missing required property "${reqKey}"`;
        }
      }
    }

    if (isPlainObject(schema.properties)) {
      for (const [prop, propSchema] of Object.entries(schema.properties)) {
        if (Object.prototype.hasOwnProperty.call(value, prop) && value[prop] !== undefined) {
          const err = validateAgainstSchema(value[prop], propSchema, `${path}.${prop}`);
          if (err) return err;
        }
      }
      // Reject unknown keys to keep replies strictly matching the schema
      for (const actualKey of Object.keys(value)) {
        if (!Object.prototype.hasOwnProperty.call(schema.properties, actualKey)) {
          return `${path} contains unexpected property "${actualKey}"`;
        }
      }
    }
    return null;
  }

  if (expectedType === 'ARRAY') {
    if (!Array.isArray(value)) {
      return `${path} must be an array, got ${typeof value}`;
    }
    if (schema.items) {
      for (let i = 0; i < value.length; i++) {
        const err = validateAgainstSchema(value[i], schema.items, `${path}[${i}]`);
        if (err) return err;
      }
    }
    return null;
  }

  if (expectedType === 'STRING') {
    if (typeof value !== 'string') {
      return `${path} must be a string, got ${typeof value}`;
    }
    if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
      return `${path} must be one of [${schema.enum.join(', ')}], got "${value}"`;
    }
    return null;
  }

  if (expectedType === 'BOOLEAN') {
    if (typeof value !== 'boolean') {
      return `${path} must be a boolean, got ${typeof value}`;
    }
    return null;
  }

  if (expectedType === 'NUMBER') {
    if (typeof value !== 'number' || Number.isNaN(value)) {
      return `${path} must be a number, got ${typeof value}`;
    }
    return null;
  }

  if (expectedType === 'INTEGER') {
    if (!Number.isInteger(value)) {
      return `${path} must be an integer, got ${value}`;
    }
    return null;
  }

  return null;
}

export function parseAndValidateReply(rawText, schema, customCheck) {
  const text = String(rawText || '').trim();
  if (!text) {
    return { valid: false, error: 'Reply body is empty.' };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { valid: false, error: `Invalid JSON: ${err.message}` };
  }

  const schemaErr = validateAgainstSchema(parsed, schema, '$');
  if (schemaErr) {
    return { valid: false, error: schemaErr };
  }

  if (typeof customCheck === 'function') {
    const customErr = customCheck(parsed);
    if (customErr) {
      return { valid: false, error: customErr };
    }
  }

  return { valid: true, value: parsed };
}

function validateFeedReply(parsed) {
  if (!parsed.summary.trim()) return '$.summary must be a non-empty string';
  if (!parsed.follow_up_tip.trim()) return '$.follow_up_tip must be a non-empty string';
  if (parsed.recommendations.length > 10) return '$.recommendations must contain at most 10 items';
  for (let i = 0; i < parsed.recommendations.length; i++) {
    const rec = parsed.recommendations[i];
    if (!rec.title.trim()) return `$.recommendations[${i}].title must be non-empty`;
    if (!rec.platform.trim()) return `$.recommendations[${i}].platform must be non-empty`;
    if (!rec.reason.trim()) return `$.recommendations[${i}].reason must be non-empty`;
    if (!rec.genre.trim()) return `$.recommendations[${i}].genre must be non-empty`;
  }
  return null;
}

function validateSeriesTakeReply(parsed) {
  if (!parsed.why_watch.trim()) return '$.why_watch must be a non-empty string';
  if (parsed.vibe.length < 1 || parsed.vibe.length > 6) return '$.vibe must have between 1 and 6 items';
  if (parsed.vibe.some((v) => !v.trim())) return '$.vibe items must be non-empty strings';
  if (parsed.similar_shows.length < 1 || parsed.similar_shows.length > 6) return '$.similar_shows must have between 1 and 6 items';
  if (parsed.similar_shows.some((s) => !s.trim())) return '$.similar_shows items must be non-empty strings';
  return null;
}

function validatePingReply(parsed) {
  if (parsed.status !== 'ok') return '$.status must equal "ok"';
  if (parsed.ready !== true) return '$.ready must be true';
  return null;
}

// ---------- Low-Level Helpers ----------

function normalizeModelId(model) {
  const clean = String(model || 'gemini-flash-latest').trim().replace(/^models\//, '');
  if (!/^[a-zA-Z0-9._-]+$/.test(clean)) {
    throw new Error('Invalid Gemini model ID. Use characters like letters, numbers, dots, or hyphens.');
  }
  return clean;
}

function extractChunkText(data) {
  const candidate = data?.candidates?.[0];
  if (!candidate) {
    const blockReason = data?.promptFeedback?.blockReason;
    if (blockReason) {
      throw new Error(`Gemini blocked this request (${blockReason}).`);
    }
    return '';
  }
  const parts = candidate.content?.parts || [];
  return parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('');
}

function collectSources(data, seenSet, targetList) {
  const chunks = data?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return false;
  let added = false;
  for (const chunk of chunks) {
    const web = chunk?.web;
    const url = sanitizeUrl(web?.uri);
    if (!url || seenSet.has(url)) continue;
    seenSet.add(url);
    targetList.push({
      title: (web?.title || new URL(url).hostname).trim(),
      url
    });
    added = true;
    if (targetList.length >= 6) break;
  }
  return added;
}

function isToolUnsupportedError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return (
    msg.includes('google_search') ||
    msg.includes('googlesearch') ||
    msg.includes('tool') ||
    msg.includes('grounding') ||
    msg.includes('controlled generation') ||
    msg.includes('response_mime_type') ||
    msg.includes('response_schema') ||
    msg.includes('not supported')
  );
}

async function parseErrorResponse(res) {
  let msg = '';
  try {
    const err = await res.json();
    msg = err?.error?.message || '';
  } catch {
    // ignore JSON error parsing
  }
  return msg ? `Gemini API error (${res.status}): ${msg}` : `Gemini API HTTP ${res.status}`;
}

function withJsonSchemaConfig(baseBody, schema, overrideTemp) {
  const genCfg = {
    ...(baseBody.generationConfig || {}),
    response_mime_type: 'application/json',
    response_schema: schema
  };
  if (typeof overrideTemp === 'number') {
    genCfg.temperature = overrideTemp;
  }
  return { ...baseBody, generationConfig: genCfg };
}

function buildRetryBody(baseBody, schema, previousRawText, errorMessage) {
  const prevContents = Array.isArray(baseBody.contents) ? baseBody.contents : [];
  const retryPrompt = [
    'Your previous reply failed strict JSON schema validation.',
    `Validation error: ${errorMessage}`,
    'Reply again with ONLY valid JSON that strictly conforms to the provided response_schema and fixes this exact error. Do not include markdown fences or extra commentary.'
  ].join('\n');

  const safePrev = String(previousRawText || '').slice(0, 2000) || '(empty reply)';
  return withJsonSchemaConfig(
    {
      ...baseBody,
      contents: [
        ...prevContents,
        { role: 'model', parts: [{ text: safePrev }] },
        { role: 'user', parts: [{ text: retryPrompt }] }
      ]
    },
    schema,
    0.1
  );
}

async function callGemini({ apiKey, model, body, timeoutMs = 25000 }) {
  const trimmedKey = (apiKey || '').trim();
  if (!trimmedKey) {
    throw new Error('Gemini API key is missing. Add it in Settings → Gemini Flash AI.');
  }

  const modelId = normalizeModelId(model);
  const url = `${GEMINI_BASE}/${encodeURIComponent(modelId)}:generateContent`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': trimmedKey
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    if (!res.ok) {
      throw new Error(await parseErrorResponse(res));
    }

    const data = await res.json();
    const sources = [];
    collectSources(data, new Set(), sources);
    return { text: extractChunkText(data), sources, model: modelId };
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Gemini request timed out. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function streamGemini({ apiKey, model, body, signal, onChunk, timeoutMs = 45000 }) {
  const trimmedKey = (apiKey || '').trim();
  if (!trimmedKey) {
    throw new Error('Gemini API key is missing. Add it in Settings → Gemini Flash AI.');
  }

  const modelId = normalizeModelId(model);
  const url = `${GEMINI_BASE}/${encodeURIComponent(modelId)}:streamGenerateContent?alt=sse`;

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      const abortErr = new Error('Generation stopped.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let reader = null;
  let fullText = '';
  const sources = [];
  const seenSources = new Set();

  const processEventBlock = (block) => {
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;

    const payload = dataLines.join('\n').trim();
    if (!payload || payload === '[DONE]') return;

    let parsed;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return;
    }

    if (parsed?.error?.message) {
      throw new Error(`Gemini stream error: ${parsed.error.message}`);
    }

    const delta = extractChunkText(parsed);
    const addedSources = collectSources(parsed, seenSources, sources);

    if (delta) {
      fullText += delta;
    }

    if ((delta || addedSources) && typeof onChunk === 'function') {
      onChunk({
        delta,
        text: fullText,
        sources: [...sources]
      });
    }
  };

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': trimmedKey
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    if (!res.ok) {
      throw new Error(await parseErrorResponse(res));
    }

    if (!res.body) {
      const fallback = await res.json();
      const text = extractChunkText(fallback);
      collectSources(fallback, seenSources, sources);
      fullText = text;
      if (typeof onChunk === 'function') {
        onChunk({ delta: text, text: fullText, sources: [...sources] });
      }
      return { text: fullText.trim(), sources, model: modelId };
    }

    reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, '\n');

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary).trim();
        buffer = buffer.slice(boundary + 2);
        if (block) processEventBlock(block);
        boundary = buffer.indexOf('\n\n');
      }
    }

    buffer += decoder.decode();
    buffer = buffer.replace(/\r\n/g, '\n').trim();
    if (buffer) {
      for (const block of buffer.split('\n\n')) {
        if (block.trim()) processEventBlock(block.trim());
      }
    }

    return { text: fullText.trim(), sources, model: modelId };
  } catch (err) {
    if (err.name === 'AbortError') {
      if (timedOut) {
        throw new Error('Gemini stream timed out. Please try again.');
      }
      const stopErr = new Error('Generation stopped.');
      stopErr.name = 'AbortError';
      throw stopErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
    if (reader) {
      try { await reader.cancel(); } catch { /* ignore */ }
      try { reader.releaseLock(); } catch { /* ignore */ }
    }
  }
}

async function runAttempt({ apiKey, model, body, useGrounding, streaming, signal, onChunk, timeoutMs }) {
  const exec = (payload) => streaming
    ? streamGemini({ apiKey, model, body: payload, signal, onChunk, timeoutMs })
    : callGemini({ apiKey, model, body: payload, timeoutMs });

  if (useGrounding) {
    try {
      const res = await exec({ ...body, tools: [{ google_search: {} }] });
      return { ...res, grounded: true, note: null };
    } catch (err) {
      if (err.name === 'AbortError' || !isToolUnsupportedError(err)) {
        throw err;
      }
      // Retry without search tool while strictly preserving response_mime_type & response_schema
      const fallbackRes = await exec(body);
      return {
        ...fallbackRes,
        grounded: false,
        note: 'Google Search grounding could not be combined with JSON schema on this model; answered from the loaded feed.'
      };
    }
  }

  const res = await exec(body);
  return { ...res, grounded: false, note: null };
}

// Execute a schema-enforced Gemini call, validate the reply, and retry ONCE with the error message on failure.
async function executeValidatedJson({
  apiKey,
  model,
  baseBody,
  schema,
  customCheck,
  useGrounding = false,
  streaming = true,
  signal,
  onChunk,
  onRetry,
  timeoutMs
}) {
  const attempt1Body = withJsonSchemaConfig(baseBody, schema);
  const res1 = await runAttempt({
    apiKey,
    model,
    body: attempt1Body,
    useGrounding,
    streaming,
    signal,
    onChunk: onChunk ? (c) => onChunk({ ...c, attempt: 1 }) : undefined,
    timeoutMs
  });

  const check1 = parseAndValidateReply(res1.text, schema, customCheck);
  if (check1.valid) {
    return {
      ...res1,
      data: check1.value,
      rawText: res1.text,
      validated: true,
      retried: false,
      attempts: 1,
      firstError: null
    };
  }

  // Validation failed — retry once and include the exact validation error message
  if (typeof onRetry === 'function') {
    onRetry({ error: check1.error, attempt: 2 });
  }

  const retryBody = buildRetryBody(baseBody, schema, res1.text, check1.error);
  const res2 = await runAttempt({
    apiKey,
    model,
    body: retryBody,
    useGrounding: res1.grounded,
    streaming,
    signal,
    onChunk: onChunk ? (c) => onChunk({ ...c, attempt: 2 }) : undefined,
    timeoutMs
  });

  const check2 = parseAndValidateReply(res2.text, schema, customCheck);
  if (check2.valid) {
    return {
      ...res2,
      note: res2.note || res1.note,
      data: check2.value,
      rawText: res2.text,
      validated: true,
      retried: true,
      attempts: 2,
      firstError: check1.error
    };
  }

  const err = new Error(
    `Gemini reply failed JSON schema validation after 1 retry. Attempt 1: ${check1.error}. Attempt 2: ${check2.error}.`
  );
  err.name = 'SchemaValidationError';
  err.firstError = check1.error;
  err.secondError = check2.error;
  err.rawText = res2.text;
  throw err;
}

// ---------- Public API ----------

export async function testGeminiConnection(apiKey, model = 'gemini-flash-latest') {
  const res = await executeValidatedJson({
    apiKey,
    model,
    baseBody: {
      contents: [{ role: 'user', parts: [{ text: 'Respond with status "ok" and ready true.' }] }],
      generationConfig: {
        maxOutputTokens: 64,
        temperature: 0
      }
    },
    schema: PING_SCHEMA,
    customCheck: validatePingReply,
    useGrounding: false,
    streaming: false,
    timeoutMs: 12000
  });
  return {
    ok: true,
    model: res.model,
    data: res.data,
    retried: res.retried
  };
}

function summarizeFeedItems(items, limit = 35) {
  if (!Array.isArray(items) || items.length === 0) return 'No catalog items are currently loaded.';
  return items.slice(0, limit).map((item, idx) => {
    const parts = [
      `${idx + 1}. ${item.title}`,
      `OTT: ${item.provider || 'Streaming'}`,
      item.airDate ? `Date: ${item.airDate}` : null,
      item.rating ? `Rating: ${item.rating}/10` : null,
      item.genres?.length ? `Genres: ${item.genres.slice(0, 3).join(', ')}` : null,
      item.episodeLabel ? `Release: ${item.episodeLabel}` : null
    ].filter(Boolean);
    return parts.join(' | ');
  }).join('\n');
}

function buildFeedRequestBody({ query, items, region, selectedProvider }) {
  const today = new Date().toISOString().slice(0, 10);
  const feedContext = summarizeFeedItems(items);
  const filterNote = selectedProvider && selectedProvider !== 'ALL'
    ? `Active OTT filter: ${selectedProvider}.`
    : 'Active OTT filter: All OTT networks.';

  const systemText = [
    `You are StreamPulse AI, a concise TV & OTT streaming guide.`,
    `Today's date is ${today}. User region: ${region}. ${filterNote}`,
    `Respond ONLY with JSON matching the provided response_schema (no markdown fences, no extra keys).`,
    `Prioritize accurate titles across Netflix, Prime Video, Apple TV+, Disney+, JioHotstar, Max, Hulu, Crunchyroll, Paramount+, Peacock, SonyLIV, Zee5, and all OTT networks.`,
    `Set is_from_feed to true only when the recommended series appears in the loaded feed below. Keep summary, reason, and follow_up_tip crisp and spoiler-free.`
  ].join(' ');

  const userText = `User question: ${query}\n\nCurrently loaded OTT feed (${items.length} total, showing up to 35):\n${feedContext}`;

  return {
    systemInstruction: { parts: [{ text: systemText }] },
    contents: [{ role: 'user', parts: [{ text: userText }] }],
    generationConfig: {
      temperature: 0.35,
      maxOutputTokens: 900
    }
  };
}

function buildSeriesRequestBody({ item, region }) {
  const prompt = [
    `Respond ONLY with JSON matching the provided response_schema (no markdown fences, no extra keys).`,
    `Provide a crisp, spoiler-free quick take on the TV series "${item.title}"`,
    item.provider ? `(streaming on ${item.provider})` : '',
    item.premiered ? `premiered ${item.premiered}` : '',
    item.genres?.length ? `genres: ${item.genres.join(', ')}` : '',
    item.summary ? `Synopsis: ${item.summary.slice(0, 400)}` : '',
    `User region: ${region}.`
  ].filter(Boolean).join('\n');

  return {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.35,
      maxOutputTokens: 420
    }
  };
}

export async function askGeminiAboutFeedStream({
  apiKey,
  model = 'gemini-flash-latest',
  query,
  items = [],
  region = 'US',
  selectedProvider = 'ALL',
  useGrounding = true,
  signal,
  onChunk,
  onRetry
}) {
  const baseBody = buildFeedRequestBody({ query, items, region, selectedProvider });
  return executeValidatedJson({
    apiKey,
    model,
    baseBody,
    schema: FEED_RESPONSE_SCHEMA,
    customCheck: validateFeedReply,
    useGrounding,
    streaming: true,
    signal,
    onChunk,
    onRetry
  });
}

export async function explainSeriesWithGeminiStream({
  apiKey,
  model = 'gemini-flash-latest',
  item,
  region = 'US',
  useGrounding = true,
  signal,
  onChunk,
  onRetry
}) {
  const baseBody = buildSeriesRequestBody({ item, region });
  return executeValidatedJson({
    apiKey,
    model,
    baseBody,
    schema: SERIES_TAKE_SCHEMA,
    customCheck: validateSeriesTakeReply,
    useGrounding,
    streaming: true,
    signal,
    onChunk,
    onRetry
  });
}

// Non-streaming wrappers (still schema-validated with retry-once)
export async function askGeminiAboutFeed(opts) {
  return askGeminiAboutFeedStream({ ...opts, onChunk: undefined });
}

export async function explainSeriesWithGemini(opts) {
  return explainSeriesWithGeminiStream({ ...opts, onChunk: undefined });
}
