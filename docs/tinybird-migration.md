# Moving the cloud workspace onto this repo's Tinybird project

Status: draft. Written from the throwaway rehearsal (`scripts/tinybird-migration/rehearse.ts`); nothing here has been run
against a cloud workspace yet.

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
  event's `href` host, and keeps the originals. A host claimed by no site is reported and left alone.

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
     --since "YYYY-MM-DD HH:MM:SS"
   ```

   `--since` is the time just before staging. A host that is not localhost is refused unless `--allow-cloud-host`
   names it exactly.

4. **Finish**: the same command with `finish --yes`. It promotes, replays the events only the old deployment held
   (written straight to `analytics_events` with `reception_timestamp = timestamp`, because the landing refuses events
   older than a day), then restamps. Without `--yes` it counts and changes nothing.

   Do not use the workflow's `promote` for the cutover itself: it does not replay.

5. Set the repo variables the sites need (`TINYBIRD_HOST`, and for arielperez.io `TINYBIRD_TRACKER_TOKEN`) and ship both
   sites together.

## What the rehearsal does not cover

Events the old endpoint accepts between the final snapshot of the live deployment and the moment it stops accepting
are in neither deployment, so nothing can replay them. In the full rehearsal (40,883 seeded events, 20 new events/s)
that was 233 events: the 2.0 s between the snapshot and the promote returning, plus the seconds after it until the old
endpoint began refusing. Cut over in a quiet period and run `finish` straight after `plan`, so the gap stays short.
Senders are refused for a while once the old schema is gone (132 refused sends in that run), so ship both sites with the
new client right after.

## Open questions

- Does a cloud promote also drop in-window events? Seen on Local only.
- Does the tracker token value survive a promote? Unknown. Check before relying on the repo variables.
- arielperez.io: client of the shared workspace, or its own account? Owner to decide.
