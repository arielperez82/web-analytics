import { createServer } from 'node:http';

import { FAKE_TINYBIRD_PORT, READ_TOKEN } from './paste-in-dashboard';

const REPORTS: Readonly<Record<string, readonly unknown[]>> = {
  tenants: [{ tenant_id: 'pasted-tenant' }],
  domains: [{ domain: 'pasted.example' }],
  top_pages: [{ pathname: '/only-in-the-pasted-workspace', hits: 7 }],
};

const LISTING = {
  pipes: Object.keys(REPORTS).map(name => ({
    name,
    nodes: [{ params: [{ name: 'device' }] }],
  })),
};

const answerTo = (
  path: string,
  token: string
): { readonly status: number; readonly body: unknown } => {
  if (path === '/health') return { status: 200, body: {} };
  if (token !== READ_TOKEN) return { status: 403, body: { error: 'no' } };
  if (path === '/v0/pipes') return { status: 200, body: LISTING };
  const report = /^\/v0\/pipes\/(\w+)\.json$/.exec(path)?.[1];
  return report === undefined
    ? { status: 403, body: { error: 'no' } }
    : { status: 200, body: { data: REPORTS[report] ?? [] } };
};

createServer((request, response) => {
  const { pathname } = new URL(request.url ?? '/', 'https://fake');
  const token = (request.headers.authorization ?? '').replace('Bearer ', '');
  const { status, body } = answerTo(pathname, token);
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}).listen(FAKE_TINYBIRD_PORT, '127.0.0.1');
