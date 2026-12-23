import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const MAIN = new URL('../run-task/main.js', import.meta.url).pathname;

/** Serves `handler(req, res, body)` as a trigger and records each request. */
export async function startTrigger(t, handler) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ method: req.method, headers: req.headers, body, json: JSON.parse(body) });
    handler(req, res, requests.length);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { requests, url: `http://127.0.0.1:${server.address().port}/run_qbash/entrypoints/ep-1` };
}

/** Runs the action as the GitHub runner does, and returns what a workflow would see. */
export async function runAction(inputs, { env = {}, event } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'qbash-actions-'));
  const files = { GITHUB_OUTPUT: join(dir, 'output'), GITHUB_STEP_SUMMARY: join(dir, 'summary'), GITHUB_EVENT_PATH: join(dir, 'event.json') };
  writeFileSync(files.GITHUB_OUTPUT, '');
  writeFileSync(files.GITHUB_STEP_SUMMARY, '');
  writeFileSync(files.GITHUB_EVENT_PATH, JSON.stringify(event ?? {}));

  const child = spawn(process.execPath, [MAIN], {
    env: {
      PATH: process.env.PATH,
      GITHUB_SERVER_URL: 'https://github.com',
      GITHUB_REPOSITORY: 'acme/shop',
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/main',
      GITHUB_SHA: 'abc123',
      GITHUB_ACTOR: 'octocat',
      GITHUB_WORKFLOW: 'CI',
      GITHUB_RUN_ID: '42',
      ...files,
      ...env,
      // The runner fills in the defaults from action.yml.
      INPUT_INPUTS: '{}',
      'INPUT_GITHUB-CONTEXT': 'true',
      'INPUT_TIMEOUT-MINUTES': '15',
      'INPUT_SHOW-OUTPUT': 'false',
      ...Object.fromEntries(Object.entries(inputs).map(([name, value]) => [`INPUT_${name.toUpperCase()}`, value])),
    },
  });

  let log = '';
  child.stdout.on('data', (chunk) => (log += chunk));
  child.stderr.on('data', (chunk) => (log += chunk));
  const [code] = await once(child, 'close');

  const outputs = {};
  for (const [, name, , value] of readFileSync(files.GITHUB_OUTPUT, 'utf8').matchAll(/^(.+?)<<(qbash_.+)\n([\s\S]*?)\n\2$/gm)) {
    outputs[name] = value;
  }
  const summary = readFileSync(files.GITHUB_STEP_SUMMARY, 'utf8');
  rmSync(dir, { recursive: true });
  return { code, log, outputs, summary };
}

export function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
}

export function sendEvents(res, events) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  for (const [event, data] of events) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** A port nothing listens on. */
export async function closedPort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}
