// A stand-in for a qbash API trigger, for trying the action on a real runner.
import { createServer } from 'node:http';

createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const inputs = JSON.parse(body);

  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  send('started', { execution_id: 'run-1' });
  send('log', { type: 'log', data: { kind: 'runtime_log', msg: `Looking up ${inputs.company}` } });
  if (req.headers.authorization !== 'Bearer test-token') send('error', { error: 'Wrong token', execution_id: 'run-1' });
  else send('result', { status: 'success', result: { company: inputs.company, repository: inputs.repository }, execution_id: 'run-1' });
  res.end();
}).listen(8787, '127.0.0.1');
