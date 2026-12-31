// Standalone process. Run only on a private inference host, separate from the API.
import { createServer } from 'node:https';
import { credentials, inferenceAddress, path, port, readJson } from '../services/aiWorkspace/inferenceConnection.js';
import { localCompletion } from '../services/aiWorkspace/inferenceEngine.js';
import { inferenceRequest } from '../services/aiWorkspace/inferenceProtocol.js';

const host = inferenceAddress();
if (!host) throw new Error('Set OPS_AI_INFERENCE_IP to the private interface address.');
let active = 0;
const server = createServer({ ...await credentials(), requestCert: true, rejectUnauthorized: true,
  requestTimeout: 5000, headersTimeout: 4000, maxHeaderSize: 4096 }, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.url !== path || req.method !== 'POST') return res.writeHead(404).end();
  if (active >= 2) return res.writeHead(503).end();
  active++;
  try {
    const job = inferenceRequest.safeParse(await readJson(req).catch(() => null));
    if (!job.success) return res.writeHead(400).end();
    const result = await localCompletion(job.data, 'qwen3:4b-instruct', '11434');
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
  } catch {
    res.writeHead(503).end();
  } finally { active--; }
});
server.setTimeout(8000);
server.maxConnections = 16;
server.listen(port, host, () => console.log('Ops inference ready'));
