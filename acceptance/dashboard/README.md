# Dashboard acceptance

The real dashboard in a real browser (Playwright, `next dev` on port 3101, dist dir `.next-acceptance`), with
`/api/endpoints/*` answered by the test. No Tinybird is needed: the tests pin what the UI does with the figures it is
given, so the numbers in a fixture are deliberately unlike anything derivable from each other.

`paste-project` is the exception: it uses a second dashboard with no projects (port 3102, dist dir
`.next-acceptance-empty`) whose server really calls a small fake Tinybird (port 3103), so a pasted token takes its whole
path. It needs `DASHBOARD_PROJECTS` and `DASHBOARD_TENANT_ID` left out of `apps/dashboard/.env.local`, which would give
that dashboard projects or an error.

A running `next dev` adds `.next-acceptance` types to `apps/dashboard/tsconfig.json`; that edit is committed.

```bash
pnpm test:acceptance:dashboard
```
