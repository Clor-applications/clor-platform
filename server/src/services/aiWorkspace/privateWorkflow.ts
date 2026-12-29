import { request } from 'node:http';

// Fixed internal destinations. Each workflow uses its own API-only credential.
export function connection(name: 'sales' | 'triage') {
  const sales = name === 'sales';
  const target = sales ? process.env.OPS_N8N_SALES_TARGET : process.env.OPS_N8N_TRIAGE_TARGET;
  const token = sales ? process.env.OPS_N8N_SALES_TOKEN : process.env.OPS_N8N_TRIAGE_TOKEN;
  if (!token || !/^[a-f0-9]{64}$/i.test(token)) return;
  if (!sales && token === process.env.OPS_N8N_SALES_TOKEN) return;
  if (target !== 'local' && target !== 'sidecar') return;
  const port = target === 'local' ? Number(process.env.OPS_N8N_LOCAL_PORT || 5678) : 5678;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return;
  return { hostname: target === 'local' ? '127.0.0.1' : 'ops-n8n', port, token,
    path: sales ? '/webhook/clor-sales-v1' : '/webhook/clor-triage-v1',
    header: sales ? 'X-CLOR-Sales-Key' : 'X-CLOR-Triage-Key' };
}

export function post({ hostname, port, token, path, header }: NonNullable<ReturnType<typeof connection>>, body: string) {
  return new Promise<unknown>((resolve, reject) => {
    // Use a direct private connection, without HTTP proxies or redirects.
    const req = request({ hostname, port, method: 'POST', agent: false,
      path, signal: AbortSignal.timeout(2000),
      headers: { 'Content-Type': 'application/json', [header]: token },
    }, res => {
      res.on('error', reject);
      if (res.statusCode !== 200 || !/^application\/json\b/i.test(res.headers['content-type'] || '')) {
        res.destroy();
        return reject(new Error('Private workflow unavailable'));
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        data += chunk;
        if (data.length > 1024) res.destroy(new Error('Oversized response'));
      });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}
