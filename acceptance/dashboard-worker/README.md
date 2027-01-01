# Dashboard on a Cloudflare Worker

The dashboard as it runs on Cloudflare: the built Worker in `wrangler dev` (port 3104), a real browser, and the small
fake Tinybird of the dashboard acceptance tests (port 3103). Cloudflare's runtime differs from Node in ways no unit test
sees, so this covers what depends on it: being signed in, reading a workspace and the production settings. What the pages
show is covered in `acceptance/dashboard`.

Three things are not covered here. Signing in with Google needs a real account, so the tests make the cookie it would
leave. Adding a project that is accepted needs a real workspace, because this build takes Tinybird's own addresses only.
The identity proxy (`/api/tracking`) is not called.

Build first, then run. The values in `worker.env` are made up.

```bash
pnpm build:dashboard:cloudflare
pnpm test:acceptance:dashboard-worker
```
