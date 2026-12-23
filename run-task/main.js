import { githubContext } from './lib/context.js';
import { ActionError, addSummary, error, getBooleanInput, getInput, info, mask, setOutput, warning, withoutCommands } from './lib/runner.js';
import { checkTriggerUrl, runTrigger } from './lib/trigger.js';

// GitHub allows 1 MB of outputs for a whole job, counted as UTF-16.
const OUTPUT_LIMIT = 500_000;

function readOptions() {
  const apiToken = getInput('api-token');
  const webhookSecret = getInput('webhook-secret');
  if (apiToken) mask(apiToken);
  if (webhookSecret) mask(webhookSecret);
  if (apiToken && webhookSecret) {
    throw new ActionError('Set api-token for an API trigger or webhook-secret for a Webhook trigger, and leave the other out.');
  }

  const minutes = Number(getInput('timeout-minutes') || 15);
  if (!(minutes > 0 && minutes <= 360)) throw new ActionError('timeout-minutes must be a number up to 360.');

  return {
    url: checkTriggerUrl(getInput('trigger-url')),
    apiToken,
    webhookSecret,
    minutes,
    showOutput: getBooleanInput('show-output'),
    inputs: { ...(getBooleanInput('github-context') && githubContext()), ...parseInputs(getInput('inputs')) },
  };
}

function parseInputs(text) {
  let value;
  try {
    value = JSON.parse(text || '{}');
  } catch {
    throw new ActionError('inputs is not valid JSON. Put ${{ }} values through toJSON(), without quotes around them.');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ActionError('inputs must be a JSON object, such as {"company": "Acme"}.');
  }
  return value;
}

function finish({ status, runId, result, error: message }, showOutput) {
  if (runId) setOutput('run-id', runId);
  if (status === 'error') return fail(message);

  setOutput('status', status);
  if (status === 'accepted') return info(`qbash accepted the request (run ${runId}). The Task runs in the background.`);

  info(`The Task finished (run ${runId}).`);
  if (showOutput) addSummary(result);

  const text = typeof result === 'string' ? result : JSON.stringify(result ?? null);
  if (text.length > OUTPUT_LIMIT) {
    warning('The result is too large for a step output, so result is empty. Read it in qbash.');
  } else {
    setOutput('result', text);
  }
}

function fail(message) {
  setOutput('status', 'error');
  setOutput('error', message);
  error(message);
  process.exitCode = 1;
}

async function main() {
  const { url, apiToken, webhookSecret, minutes, showOutput, inputs } = readOptions();
  if (!apiToken && !webhookSecret) {
    warning('Neither api-token nor webhook-secret is set. If this trigger accepts that, anyone with its URL can run the Task.');
  }

  let runId;
  const run = () =>
    runTrigger({
      url,
      apiToken,
      webhookSecret,
      inputs,
      signal: AbortSignal.timeout(minutes * 60_000),
      onStart: (id) => {
        runId = id;
        info(`The Task started (run ${id}).`);
      },
      onLog: showOutput ? info : undefined,
      onRetry: (reason, delay) => info(`${reason} Trying again in ${delay / 1000} seconds.`),
    });

  try {
    finish(await withoutCommands(run), showOutput);
  } catch (err) {
    if (runId) setOutput('run-id', runId);
    if (err.name === 'TimeoutError' || err.cause?.name === 'TimeoutError') {
      throw new ActionError(`Stopped waiting after ${minutes} minutes. ${runId ? 'The Task keeps running in qbash.' : 'qbash had not confirmed a run, so check the Task\'s logs before you run it again.'}`);
    }
    if (!(err instanceof ActionError)) {
      throw new ActionError(`The request to qbash failed: ${err.cause?.message ?? err.message}. The Task may have started, so check its logs before you run it again.`);
    }
    throw err;
  }
}

try {
  await main();
} catch (err) {
  fail(err.message);
}
