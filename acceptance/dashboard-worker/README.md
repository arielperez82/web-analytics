# Dashboard on a Cloudflare Worker

The dashboard as it runs on Cloudflare: the built Worker in `wrangler dev` (port 3104), a real browser, and the small
fake Tinybird of the dashboard acceptance tests (port 3103). Cloudflare's runtime differs from Node in ways no unit test
sees, so this covers what depends on it: being signed in, reading a workspace, the production settings, and that the
identity proxy (`/api/tracking`) is not misled by a made-up `x-forwarded-for`. That test has its own small stand-ins for
Tinybird's event store and Upstash (ports 3105 and 3106). What the pages show is covered in `acceptance/dashboard`.
The sign-in check that follows every deploy (`doctor live-dashboard` in `packages/adopt`) also runs against this Worker.

Three things are not covered here. Signing in with Google needs a real account, so the tests make the cookie it would
leave. Adding a project that is accepted needs a real workspace, because this build takes Tinybird's own addresses only.
What Cloudflare's own network does with a made-up `cf-connecting-ip` shows only on a deployed Worker; the dashboard's README
has the check.

Build first, then run. The values in `worker.env` are made up.

```bash
pnpm build:dashboard:cloudflare
pnpm test:acceptance:dashboard-worker
```
