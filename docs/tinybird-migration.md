# Moving the cloud workspace onto this repo's Tinybird project

Status: run on the cloud workspace on 2026-12-30; see "What happened on the cloud cutover". Written from the throwaway
rehearsal (`scripts/tinybird-migration/rehearse.ts`) and corrected by what the cloud did differently.

## What moves

The cloud `web_analytics` workspace was deployed from an older starter-kit project (commit `78941923`). It now takes
this repo's `apps/tinybird` project. Events stay in `analytics_events`; nothing is deleted.

Three things need care, all seen on Tinybird Local and not yet confirmed on cloud:

- **Events that arrive between staging and promote.** The staged deployment is copied from live at stage time, so a
  promote can drop in-window events. `cutover.ts finish` finds them in the live deployment and replays them.
- **Writes right after a promote can land in the retired deployment.** On Tinybird Local, rows written to
  `analytics_events` in the first seconds after a promote were accepted (HTTP 200, nothing quarantined) and then never
  appeared. `replay` therefore reads back what it wrote, writes again only what is still missing, and fails loudly if rows
  are still missing after 12 attempts. Never trust the HTTP status of a write during cutover.
- **Events with no tenant.** The old project stored `tenant_id = ''`. The restamp adds tenanted copies, picked by the
  event's `href` host, and keeps the originals. A host claimed by no site (and an event with no usable `href`) is
  left alone, unless the command is given `--default-tenant <tenantId>`: then it is stamped with that tenant, and the
  hosts that went that way are reported. For this workspace every untenanted event ends up with a tenant:
  `--default-tenant the-adaptive-alchemist`.

## Before the day

1. The site repos pin a commit of this repo in `tinybird.pin` and deploy by hand (workflow `Deploy Tinybird`:
   `check`, `stage`, `promote`). Pin both sites to the same commit.
2. `scripts/tinybird-migration/sites.json` lists each tenant and its hosts. Add a host there before cutover or its
   events stay untenanted.
3. Run the rehearsal and see every invariant PASS:

   ```bash
   pnpm exec tsx scripts/tinybird-migration/rehearse.ts --seed <export.ndjson>
   ```

   It starts its own Tinybird Local container and deletes it at the end (`--keep` leaves it). It only talks to
   localhost.

## Cutover

All steps use a token with admin rights on the workspace, in `TINYBIRD_TOKEN`.

1. **Check** from the site repo: run `Deploy Tinybird` with `check`.
2. **Stage**: run it with `stage`. Live traffic is unaffected.
3. **Plan** (read-only). It prints what is stored, what a restamp would add, which hosts no site claims, and how many
   events a promote now would drop:

   ```bash
   TINYBIRD_TOKEN=... pnpm exec tsx scripts/tinybird-migration/cutover.ts plan \
     --host https://<region>.tinybird.co --allow-cloud-host https://<region>.tinybird.co \
     --since "YYYY-MM-DD HH:MM:SS" --default-tenant the-adaptive-alchemist
   ```

   `--since` is the time just before staging. A host that is not localhost is refused unless `--allow-cloud-host`
   names it exactly.

4. **Finish**: the same command with `finish --yes`. It promotes, replays the events only the old deployment held
   (written straight to `analytics_events` with `reception_timestamp = timestamp`, because the landing refuses events
   older than a day), then restamps. Without `--yes` it counts and changes nothing.

   Do not use the workflow's `promote` for the cutover itself: it does not replay.

5. Set the repo variables the sites need (`TINYBIRD_HOST`, and for arielperez.io `TINYBIRD_TRACKER_TOKEN`) and ship both
   sites together. the-adaptive-alchemist already has `TINYBIRD_HOST`, `TINYBIRD_TRACKER_TOKEN` (variables) and
   `TINYBIRD_TOKEN` (secret) on its `github-pages` environment. arielperez.io has `SITE_URL`, `TINYBIRD_HOST` and
   `TINYBIRD_TOKEN` there too but no `TINYBIRD_TRACKER_TOKEN`, and its deploy job names no environment, so its `vars.*`
   read the (empty) repository variables. Either add `environment: github-pages` to that job or set the variables at
   repository level.

## What the rehearsal does not cover

Events the old endpoint accepts between the final snapshot of the live deployment and the moment it stops accepting
are in neither deployment, so nothing can replay them. In the full rehearsal (40,883 seeded events, 20 new events/s)
that was 233 events: the 2.0 s between the snapshot and the promote returning, plus the seconds after it until the old
endpoint began refusing. Cut over in a quiet period and run `finish` straight after `plan`, so the gap stays short.
Senders are refused for a while once the old schema is gone (132 refused sends in that run), so ship both sites with the
new client right after.

## What the cloud plan showed

`cutover.ts plan` against workspace `web_analytics` (`api.eu-west-1.aws.tinybird.co`), 2026-12-30, with a temporary
`WORKSPACE:READ_ALL` token (created for the run, deleted after it):

- 41,190 events stored; 40,720 (98.9%) have no tenant.
- A restamp would add 40,717 tenanted copies. The other 3 are `rssamp.com`, claimed by no site; with
  `--default-tenant the-adaptive-alchemist` they get a copy too, so all 40,720 do.
- No staged deployment existed, so the plan could not count what a promote would drop. Run `plan` again after staging.
- The workspace holds five tokens: `create datasource token`, `admin token`, an admin token for the owner, `tracker` and
  `dashboard`.

`plan` only reads (`POST /v0/sql`), so a read token is enough for it. `finish --yes` promotes and writes, so it needs the
admin token. Whether `WORKSPACE:READ_ALL` can also query the staged deployment is untested.

The restamp roughly doubles the stored rows (originals are kept), so counts taken before and after differ by design.

Hosts in `analytics_events` (read-only query, 2026-12-30, by `href` host):

| Tenant                 | Host                         | Events |
| ---------------------- | ---------------------------- | -----: |
| none                   | `www.adaptivealchemist.com`  | 37,149 |
| none                   | `www.arielperez.io`          |  3,549 |
| none                   | `adaptivealchemist.com`      |     24 |
| none                   | `rssamp.com`                 |      8 |
| none                   | `arielperez.io`              |      4 |
| the-adaptive-alchemist | `www.adaptivealchemist.com`  |    278 |
| the-adaptive-alchemist | `blog.adaptivealchemist.com` |    192 |

## Decisions (owner, 2026-12-30)

- Untenanted arielperez.io events (3,553) go to `ariel-perez-io`, matched by host. arielperez.io stays a tenant of the
  shared workspace.
- Every other untenanted event goes to `the-adaptive-alchemist`: its hosts are in `sites.json`, and
  `--default-tenant the-adaptive-alchemist` takes the rest. That includes `rssamp.com`, which only shows the site in an
  iframe, so those events are the owner's own visits.
- The `tracker` token gets `APPEND` on `analytics_events_landing` and loses it on `analytics_events` in the same
  deploy, because the project declares the scope in code. No overlap period: real traffic is about 80 events a day, so
  the refused sends between promote and the site deploys are few.

## What happened on the cloud cutover

Run 2026-12-30 from a laptop with the owner's `tb login`, because the sites' `Deploy Tinybird` workflow only runs from
`main` (the `github-pages` environment allows no other branch) and the sites' pointer PRs were not merged yet.

- `tinybird deploy --check`, then `deploy --no-auto` from `apps/tinybird` at the pinned commit. A stale staged
  deployment (10, from 2026-11-10, never promoted) was replaced by the new one (12).
- `cutover.ts plan` showed 41,220 events, 0 dropped by a promote. `finish --yes` promoted (deployment 12 live), replayed
  0 events, then the restamp went wrong.
- **The restamp wrote surplus copies.** It sent its 40,750 copies as parallel chunks of 2,000 rows and read the table
  back after 5 s. Right after the promote some chunks showed late, were judged missing and were written again (about
  22,400 surplus rows, whole months doubled). The next read-back passed Tinybird's 100 MiB result cap and stopped it.
  The materialised views took the surplus too. Fixed in `steps.ts`: `replay` waits up to six checks before it writes
  anything again, and `exportEvents` reads in day windows.
- **Repair, by partition replace.** Deletes cannot take out one of two identical rows and do not cascade to the views;
  populate is not available in Forward workspaces; a conditional replace recalculates the dependent views. Steps:
  back up the table to a local file, build the corrected set (every untenanted row plus each tenanted row once), then
  `POST /v0/datasources?name=analytics_events&mode=replace` with `replace_condition=toYYYYMM(timestamp)=<month>` for each
  month with surplus, one at a time, checking the row count after each. Bodies over 8 MB need multipart (`-F ndjson=@file`).
  A 2025-07 canary (no surplus) left every column checksum and view count unchanged first. December is still receiving
  events, so it went last from a fresh export; events arriving during a replace of an active month can be discarded.
- Result: untenanted 40,750, `ariel-perez-io` 3,541, `the-adaptive-alchemist` 37,669 (37,638 plus 31 live events). No
  tenanted surplus, every original has a copy, and page hits in `analytics_pages_mv` equal the raw rows per tenant.
- The `tracker` token survived the promote: both sites' stored values still resolve to it, now with only `APPEND` on
  `analytics_events_landing`.
- arielperez.io's GitHub Actions deploy was blocked by GitHub billing, so it was built from merged `main` and deployed
  with `wrangler deploy` from a laptop.

## Open questions

- Does a cloud promote drop in-window events? Not seen: the plan counted 0 and `finish` replayed 0, but traffic was
  about 80 events a day, so the window was nearly empty.
- Views other than `analytics_pages_mv` were recalculated by the same replace but not compared with the raw data one by
  one.
