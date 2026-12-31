import { readFile } from 'node:fs/promises';
import { request } from 'node:https';
import { isIPv4 } from 'node:net';
import { join } from 'node:path';
import type { IncomingMessage } from 'node:http';
import { completion, type Job } from './inferenceProtocol.js';

export const serverName = 'ops-inference.clor.internal';
export const port = 9443;
export const path = '/v1/ops/infer';

// Explicit private IPv4 only. No DNS, proxy, public provider or redirect.
export function inferenceAddress() {
  const ip = process.env.OPS_AI_INFERENCE_IP?.trim() || '';
  return isIPv4(ip) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|127\.0\.0\.1$)/.test(ip) ? ip : '';
}

export async function credentials() {
  const directory = process.env.OPS_AI_TLS_DIR;
  if (!directory) throw new Error('Set OPS_AI_TLS_DIR to the private service credentials directory.');
  const [ca, cert, key] = await Promise.all(['ca.pem', 'cert.pem', 'key.pem'].map(file => readFile(join(directory, file))));
  return { ca, cert, key };
}

export async function readJson(message: IncomingMessage) {
  if (message.headers['content-type'] !== 'application/json') throw new Error('Expected JSON');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of message) {
    size += chunk.length;
    if (size > 1024) throw new Error('Response too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

export async function centralCompletion(job: Job) {
  const hostname = inferenceAddress();
  if (!hostname) throw new Error('Invalid private inference address');
  const tls = await credentials();
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = request({ ...tls, hostname, servername: serverName, port, path, method: 'POST',
      rejectUnauthorized: true, agent: false, signal: AbortSignal.timeout(6500),
      headers: { 'Content-Type': 'application/json' } }, resolve);
    req.on('error', reject);
    req.end(JSON.stringify(job));
  });
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Error('Inference unavailable');
  }
  return completion.parse(await readJson(response));
}
