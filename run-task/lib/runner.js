// The parts of the GitHub Actions runner protocol this action needs.
// https://docs.github.com/actions/reference/workflow-commands-for-github-actions
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';

const SUMMARY_LIMIT = 200_000;

/** An error whose message is written for the person reading the workflow log. */
export class ActionError extends Error {}

export function getInput(name, env = process.env) {
  return (env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
}

export function getBooleanInput(name, env = process.env) {
  const value = getInput(name, env).toLowerCase();
  if (value === 'true') return true;
  if (value === 'false' || value === '') return false;
  throw new ActionError(`${name} must be true or false.`);
}

export function info(message) {
  process.stdout.write(`${message}\n`);
}

function command(name, message) {
  const escaped = message.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
  info(`::${name}::${escaped}`);
}

export const error = (message) => command('error', message);
export const warning = (message) => command('warning', message);

export function mask(secret) {
  for (const line of secret.split(/\r?\n/)) {
    if (line.trim()) command('add-mask', line);
  }
}

/**
 * Runs `fn` with workflow commands switched off, so text the Task prints
 * (`::add-mask::`, `::error::`) can't act on the workflow.
 */
export async function withoutCommands(fn) {
  const token = randomUUID();
  info(`::stop-commands::${token}`);
  try {
    return await fn();
  } finally {
    info(`::${token}::`);
  }
}

export function setOutput(name, value, env = process.env) {
  if (!env.GITHUB_OUTPUT) return;
  const delimiter = `qbash_${randomUUID()}`;
  appendFileSync(env.GITHUB_OUTPUT, `${name}<<${delimiter}\n${value}\n${delimiter}\n`);
}

/** Adds the Task's result to the job summary. Text is rendered as Markdown. */
export function addSummary(result, env = process.env) {
  if (!env.GITHUB_STEP_SUMMARY || result === null || result === undefined) return;

  let text = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
  const cut = text.length > SUMMARY_LIMIT;
  if (cut) text = text.slice(0, SUMMARY_LIMIT);
  if (typeof result !== 'string') text = `~~~json\n${text}\n~~~`;
  if (cut) text += '\n\nThe rest of the result is in qbash.';

  appendFileSync(env.GITHUB_STEP_SUMMARY, `### qbash Task result\n\n${text}\n`);
}
