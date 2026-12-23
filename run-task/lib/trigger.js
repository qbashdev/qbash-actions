// Calls a Task's trigger URL. The reply says which kind of trigger it is:
// an API trigger streams the run, a Webhook trigger answers 202 and runs later.
import { createHmac } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { ActionError } from './runner.js';

// Together these outlast the trigger's 60 second rate limit window.
const RETRY_DELAYS_MS = [5_000, 10_000, 20_000, 30_000];

// The request never reached qbash. Any later failure may have started a run,
// so it isn't retried: that could do the Task's work twice.
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);

// The token and inputs are only ever sent here, so a mistyped or changed
// trigger-url can't hand them to someone else's server.
const QBASH_HOST = /^([a-z0-9-]+\.)*(qbash\.com|aisle\.sh)$/;

export function checkTriggerUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ActionError('trigger-url is not a URL. Copy it from Settings, then Triggers in the Task.');
  }

  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new ActionError('trigger-url must start with https://.');
  if (!local && !QBASH_HOST.test(url.hostname)) {
    throw new ActionError(`trigger-url points to ${url.hostname}, which is not a qbash address. Nothing was sent.`);
  }
  if (!/^\/run_(qbash|aisle)\/entrypoints\/[^/]+$/.test(url.pathname)) {
    throw new ActionError(
      'trigger-url is not a trigger. Copy the URL of the API or Webhook trigger from Settings, then Triggers in the Task. ' +
        'It looks like https://api.qbash.com/run_qbash/entrypoints/<id>.',
    );
  }
  return url.href;
}

/** The headers a Webhook trigger checks: an HMAC of the time, a dot and the exact body. */
export function signatureHeaders(body, secret, now = Date.now()) {
  const timestamp = String(Math.floor(now / 1000));
  const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return { 'X-Webhook-Timestamp': timestamp, 'X-Webhook-Signature': `sha256=${digest}` };
}

/**
 * Starts the Task and returns `{ status, runId, result, error }`, where status
 * is `success`, `error` or `accepted`. Throws an ActionError if no run started
 * or its outcome is unknown.
 */
export async function runTrigger({ url, apiToken, webhookSecret, inputs, signal, onStart, onLog, onRetry, retryDelays = RETRY_DELAYS_MS }) {
  const body = JSON.stringify(inputs);
  const auth = { apiToken, webhookSecret };

  for (let attempt = 0; ; attempt++) {
    const delay = retryDelays[attempt];
    let reason;

    try {
      const response = await post(url, body, auth, signal);
      if (response.status !== 429) return await readResponse(response, auth, { onStart, onLog });
      reason = errorText(await readJson(response)) ?? 'Too many requests.';
    } catch (err) {
      const code = err.cause?.code;
      if (!NOT_SENT.has(code)) throw err;
      reason = `Could not reach qbash (${code}).`;
    }

    if (delay === undefined) throw new ActionError(reason);
    onRetry?.(reason, delay);
    await sleep(delay, undefined, { signal });
  }
}

function post(url, body, { apiToken, webhookSecret }, signal) {
  return fetch(url, {
    method: 'POST',
    body,
    signal,
    // Following a redirect would turn the POST into a GET.
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'qbash-actions',
      // Ignored by Webhook triggers. It keeps the connection alive for runs
      // that outlast a proxy's timeout.
      'X-QBash-Stream': 'true',
      ...(apiToken && { Authorization: `Bearer ${apiToken}` }),
      // Signed on every attempt, as qbash refuses old timestamps.
      ...(webhookSecret && signatureHeaders(body, webhookSecret)),
    },
  });
}

async function readResponse(response, auth, handlers) {
  if (response.ok && response.headers.get('content-type')?.includes('text/event-stream')) {
    return readRun(response.body, handlers);
  }

  const data = await readJson(response);

  if (response.status === 202 && data?.entrypoint_run_id) {
    return { status: 'accepted', runId: data.entrypoint_run_id };
  }
  if (response.ok) {
    // A trigger that filters events answers 200 to one it ignores.
    throw new ActionError('qbash answered but did not start the Task. Use the URL of an API or Webhook trigger.');
  }

  const message = errorText(data) ?? 'No reason given.';
  if (message.includes('long_runtime')) {
    throw new ActionError('An API trigger can only run Tasks with a time limit of 15 minutes or less. Add a Webhook trigger to this Task and use its URL.');
  }
  // The Task was found and refused this call, for example over a missing input.
  if (data?.status === 'error') return { status: 'error', runId: data.execution_id, error: message };
  throw new ActionError(`qbash refused the request (HTTP ${response.status}): ${message}${hint(response.status, message, auth)}`);
}

async function readRun(stream, { onStart, onLog }) {
  let runId;

  try {
    for await (const { event, data } of parseEvents(stream)) {
      if (event === 'started') {
        runId = data.execution_id;
        onStart?.(runId);
      } else if (event === 'log') {
        const line = logLine(data);
        if (line) onLog?.(line);
      } else if (event === 'result') {
        return { status: 'success', runId, result: data.result };
      } else if (event === 'error') {
        return { status: 'error', runId, error: errorText(data) ?? 'The Task failed.' };
      }
    }
  } catch (err) {
    if (err.name === 'TimeoutError') throw err;
    // Fall through: a dropped connection and one that just ends mean the same.
  }
  throw new ActionError('Lost the connection to qbash before the Task finished. It may still be running, so check its logs before you run it again.');
}

/** Yields `{ event, data }` for each server-sent event, with data parsed as JSON. */
export async function* parseEvents(stream) {
  const decoder = new TextDecoder();
  let buffer = '';

  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop();

    for (const frame of frames) {
      const event = frame.match(/^event: ?(.*)$/m)?.[1];
      const data = frame.match(/^data: ?(.*)$/m)?.[1];
      if (event && data) yield { event, data: JSON.parse(data) };
    }
  }
}

// Only lines from qbash.log() and the runtime. The stream also carries prompt
// text as it is written and the internals of each step.
function logLine({ type, data }) {
  return type === 'log' && data?.kind === 'runtime_log' ? data.msg : undefined;
}

async function readJson(response) {
  try {
    return JSON.parse(await response.text());
  } catch (err) {
    if (err instanceof SyntaxError) return undefined;
    throw err;
  }
}

function errorText(data) {
  const value = data?.error;
  return typeof value === 'string' ? value : value?.message;
}

function hint(status, message, { apiToken, webhookSecret }) {
  if (status === 404) return '. Check that trigger-url is complete and that the trigger still exists.';
  if (status === 403 && /disabled/i.test(message)) {
    return '. Turn the trigger back on in the Task. qbash turns a Webhook trigger off after repeated requests with the wrong secret.';
  }
  if (status !== 401) return '';
  if (/signature/i.test(message)) {
    return webhookSecret
      ? '. Check that webhook-secret has the value of the Secret selected on the trigger, and that it is a Webhook trigger, as GitHub triggers only accept events from GitHub.'
      : '. This is a Webhook trigger that checks signatures, so set webhook-secret.';
  }
  return apiToken
    ? '. Check that api-token has the value of a Secret selected under API tokens on the trigger.'
    : '. This is an API trigger that needs a token, so set api-token.';
}
