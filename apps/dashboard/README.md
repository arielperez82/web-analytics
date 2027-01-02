# Web Analytics dashboard

Next.js dashboard over this repo's Tinybird endpoints.
Self-hosted (for example on Vercel); nothing in the code is specific to one organisation.

## Configure a deployment

| Variable                                   | Purpose                                                                                                          |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `TINYBIRD_HOST`, `TINYBIRD_TOKEN`          | Tinybird workspace and a read token. Server-side only.                                                           |
| `DASHBOARD_TENANT_ID`                      | Pins every query to one tenant; the browser cannot override it.                                                  |
| `DASHBOARD_GOALS`                          | JSON array of goals: one conversions panel per goal (max 10). See [Conversion goals](#conversion-goals).         |
| `ALLOWED_EMAIL_DOMAINS`                    | Comma-separated domains allowed to sign in, for example `example.com`. Exact match, subdomains are not admitted. |
| `ALLOWED_EMAILS`                           | Comma-separated individual addresses allowed in addition to the domains.                                         |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth client for the deployment.                                                                          |
| `NEXTAUTH_URL`, `NEXTAUTH_SECRET`          | next-auth base URL and signing secret.                                                                           |

These settings show one workspace. For several, see [Several projects](#several-projects).

Access is deny-all unless a domain or address is listed, and the Google email must be verified.

The Channels report and the conversions panels do not apply the device, location or browser filters; the
overview says so. One panel is shown per goal; a malformed goal is dropped and its error is shown on the page.

## Run it on Cloudflare

`pnpm build:dashboard:cloudflare` builds a Cloudflare Worker in `.open-next`, set up by `wrangler.jsonc` and
`open-next.config.ts`. Every page is rendered per request, so it needs no storage. To try it locally, put the variables
above in `apps/dashboard/.dev.vars` and run `pnpm exec wrangler dev` there. Build without a `.env.local`: the build
copies the values of env files into the Worker.

To deploy it from a repo of your own, at a commit you choose, use the `deploy-dashboard` skill: see
[docs/adoption.md](../../docs/adoption.md).

`wrangler.jsonc` sets `TRACKING_CLIENT_IP_HEADER` for the identity proxy. Keep it, and after the first deployment do the
check under [Which address header to trust](#which-address-header-to-trust).

## Several projects

One dashboard can show several projects, each from its own Tinybird workspace or its own tenant of a shared one. A
picker in the sidebar switches between them. The projects may have dashboards of their own as well: this one only needs
a read token for each workspace.

Set `DASHBOARD_PROJECTS` to a JSON array in place of `TINYBIRD_TOKEN`, `DASHBOARD_TENANT_ID` and `DASHBOARD_GOALS`,
which are refused beside it:

```json
[
  {
    "id": "blog",
    "name": "My blog",
    "host": "https://api.europe-west2.gcp.tinybird.co",
    "tokenEnv": "PERSONAL_READ_TOKEN",
    "tenant": "my-blog",
    "goals": [{ "name": "Subscribed", "path": "/welcome" }]
  },
  {
    "id": "shop",
    "name": "The shop",
    "host": "https://api.us-east.aws.tinybird.co",
    "tokenEnv": "SHOP_READ_TOKEN",
    "tenant": "shop"
  }
]
```

| Key        | Meaning                                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| `id`       | Names the project in links and API calls (`project=blog`): 1 to 40 lowercase letters, digits or `-`.       |
| `name`     | What the picker shows.                                                                                     |
| `host`     | The workspace's API address.                                                                               |
| `tokenEnv` | The name of the variable that holds the workspace's `dashboard` token. Projects of one workspace share it. |
| `tenant`   | The tenant every query of this project is pinned to.                                                       |
| `goals`    | Optional: this project's [conversion goals](#conversion-goals), at most 10.                                |

The list holds no secrets, so it can be kept in a repo; the tokens go in the variables it names. The browser gets only
the ids, names and goals. A mistake in the list stops the whole dashboard with a message that says what to fix, so that
a project is never left out unnoticed. With more than one of them, an API call has to say which:
`project=blog`.

Everyone who may sign in sees every project in the settings.

## Adding a project from the dashboard

Anyone signed in can add a project under **Add or remove projects** in the account menu, without touching the settings.
A dashboard with neither `TINYBIRD_TOKEN` nor `DASHBOARD_PROJECTS` starts on that page. It asks for a name, the
workspace's API address and its `dashboard` token.

- **Who sees it:** only the person who added it, in that browser.
- **How long:** until they sign out, and never more than 12 hours. Closing the browser usually ends it too, unless the
  browser restores its last session.
- **Where the token is:** in a cookie encrypted with `NEXTAUTH_SECRET` that scripts cannot read. The server keeps no
  copy of it on disk and never logs it or puts it in an address. Changing `NEXTAUTH_SECRET` ends every added project.
- **What is accepted:** only Tinybird's own API addresses over https (and Tinybird Local outside production), because
  the server sends the token there. An admin token is refused; so is one that cannot read the reports. The
  dashboard does not check what else a token may do, so paste the one named `dashboard`, which can only read.
- **In API calls:** it answers only when it is named, as `project=` and the id in the page's address.
- **Limits:** five at a time. They have no goals and no pinned tenant: the sidebar offers the workspace's tenants.

A project that should stay belongs in `DASHBOARD_PROJECTS`.

## A workspace older than the dashboard

The dashboard and the workspaces it reads are deployed separately, so a workspace can be behind.

- **A report it does not have:** the panel says the workspace does not have it yet. The other panels still work.
- **A filter one of its reports does not take:** Tinybird would ignore the filter and answer with unfiltered figures, so
  the API refuses instead and the panel names the filter.

Both answer with status 501, which asking again will not change. Deploying a newer version to the workspace fixes them.
The dashboard may take five minutes to notice new filters, because it keeps each workspace's list of them that long.

The list is read with the project's read token from Tinybird's `GET /v0/pipes`, only when a filter is in use. If it
cannot be read, a filtered request fails with 502 rather than showing figures that may be unfiltered.

## Conversion goals

Each entry of `DASHBOARD_GOALS`, or of a project's `goals`, has a `name` and exactly one way to recognise the conversion:

| Key      | Matches                                                                                                        |
| -------- | -------------------------------------------------------------------------------------------------------------- |
| `path`   | A page: starts with `/`, no `%`, `?` or `#`. A trailing slash is ignored.                                      |
| `event`  | A tracked event by exact name (letters, digits, `_` `.` `:` `-`, at most 100). This is the default for events. |
| `events` | A tracked event by conditions: a list of up to 5, see below.                                                   |

```json
[
  { "name": "Booked", "path": "/book/confirmed" },
  { "name": "Signed up", "event": "signup_completed" },
  {
    "name": "Real signups",
    "events": [
      { "startsWith": ["signup_", "register_"] },
      { "endsWith": "_test", "not": true }
    ]
  }
]
```

### Event conditions

`events` is a list of 1 to 5 conditions. A session converts when one of its events satisfies every condition.

Each condition has exactly one operator, whose value is a name or a list of up to 10 names (each 1 to 100 characters):

| Operator     | Matches an event name that                                           |
| ------------ | -------------------------------------------------------------------- |
| `equals`     | is the name                                                          |
| `startsWith` | starts with the name                                                 |
| `endsWith`   | ends with the name                                                   |
| `contains`   | contains the name                                                    |
| `glob`       | fits the name, where `*` is any run of characters and `?` is any one |

- A condition with several names is satisfied by any one of them.
- `"not": true` turns the condition around: the event must not match.
- `"ignoreCase": true` compares without regard to case. The default is case sensitive.
- Names use letters, digits and `_` `.` `:` `-`; a `glob` may also use `*` and `?`. A literal `_` is never a wildcard.
  A goal with a name outside these is dropped and its error is shown on the page.
- Conditions look at custom events only: a page view or a web vital never counts, so a goal made only of `not`
  conditions does not convert every session that viewed a page.
- A goal whose conditions come to more than 1000 characters once sent is refused on the page with that reason.
- An `eventPattern` goal, from before regex goals were removed, is refused on the page: use `events`. For example
  `{ "eventPattern": "signup_.*" }` becomes `{ "events": [{ "startsWith": "signup_" }] }`.
- The dashboard checks the list before it asks the API, the proxy checks it again and forwards the list it
  validated, and the API checks the structure and limits a third time, so a direct call with a read token cannot
  bypass them.

### Denominator

Every goal can add `"denominator"`, which sets what the conversion rate divides by. The API computes the rate; the
dashboard only shows it. The panel states which denominator it uses.

| Value               | Rate is                                                 | Conversions counts                                     |
| ------------------- | ------------------------------------------------------- | ------------------------------------------------------ |
| `session` (default) | Sessions that converted, per session in range           | Sessions that reached the goal, once each              |
| `visitor`           | Visitors that converted, per visitor in range           | Distinct visitors with at least one converting session |
| `page_view`         | Sessions that converted, per page view in range         | Sessions with a page view that reached the goal, once  |
| `none`              | None: the panel shows the count only and no rate column | Sessions that reached the goal, once each              |

- **The default is `session`.** A goal that names no denominator uses it, and its panel says "Rate per session
  (default)".
- A session is any session in the range that sent a page view or an event, so a session that only sent events is a
  session. It converts on an event goal. It can never reach a path goal, but it still counts in the denominator.
  Sessions that only sent web vitals are not sessions here. An event with no session id belongs to no session and is
  ignored.
- A visitor without a stored id counts as one visitor per session. In a per-channel table the same visitor is counted
  in each channel they arrived through, so channel rows can add up to more than the headline.
- Under `page_view` only converting sessions that had a page view count as conversions, so the rate never goes over
  100%. A session with events and no page view adds nothing to either side; a channel made only of such sessions shows
  0 conversions and a rate of 0%.
- Visitor identity is kept per tenant and per domain: the same id on two domains counts as two visitors.
- **This changes historical rates.** The denominator used to be only the sessions that had a page view. The default
  now also counts sessions with events only, so the same range can show a lower rate than before, most visibly for
  event goals. Nothing is recomputed in storage: the new definition applies to every range you open.

```json
[
  { "name": "Booked", "path": "/book/confirmed", "denominator": "visitor" },
  {
    "name": "Newsletter signups",
    "event": "newsletter_signup",
    "denominator": "none"
  }
]
```

### One action, two goals

Each goal is independent. If one action is configured both as a path goal and as an event goal, it is counted once in
each panel, and the panels do not know they describe the same action. For example, with
`{ "name": "Booked (page)", "path": "/book/confirmed" }` and `{ "name": "Booked (event)", "event": "booking_confirmed" }`,
one visitor who lands on `/book/confirmed` and sends `booking_confirmed` is one conversion in "Booked (page)" and one
conversion in "Booked (event)". Do not add the two panels together.

## Identity proxy (`POST /api/tracking`)

Tracked sites that set the client to `anonymousIdentity: 'proxy'` post events here without ids while consent is
not granted. The proxy mints `visitor_id` (HMAC of IP, user agent and domain under a salt that rotates daily; the
IP is never stored or forwarded) and `session_id` (reused until 30 minutes of inactivity), sets
`id_mode: daily_proxy`, and forwards to Tinybird with a write token the browser never sees. Events that already
carry client ids (consented `persistent` mode) pass through unchanged. It fails closed: missing config,
a disallowed origin or a session-store error means the event is dropped, never forwarded unidentified.

| Variable                                             | Purpose                                                                                                                                                                                                                 |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TRACKING_TINYBIRD_TOKEN`                            | Tinybird tracker (append-only) token. Not the read token. Server-side only.                                                                                                                                             |
| `IDENTITY_SALT_SECRET`                               | Secret keying the daily salt. Rotating it resets every visitor id.                                                                                                                                                      |
| `TRACKING_ALLOWED_ORIGINS`                           | Comma-separated `origin=tenant` pairs, e.g. `https://spliceops.ai=splice,https://splicelabs.ai=splice`. The proxy stamps `tenant_id` and `domain` from the matching pair; malformed pairs are dropped; empty drops all. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Session cache (Vercel Marketplace Upstash Redis). Keys expire after a day.                                                                                                                                              |
| `TRACKING_DATASOURCE`                                | Optional. Defaults to `analytics_events_landing`.                                                                                                                                                                       |
| `TRACKING_CLIENT_IP_HEADER`                          | Which header holds the visitor's address. Unset: `x-forwarded-for`. On Cloudflare: `cf-connecting-ip`. See below.                                                                                                       |

Several domains can share one tenant (for example `spliceops.ai` and `splicelabs.ai` under `splice`); set
`DASHBOARD_TENANT_ID=splice` and the domain dropdown still separates them. The map fails closed: a pair with
extra `=`, a pair without a tenant, a non-bare origin (path, trailing slash) and an origin listed twice are all
dropped. The value used to be a plain origin list; an old value now drops every entry, so every request is
refused with 403 until it is rewritten as `origin=tenant` pairs.

Point the client at it with `proxy: 'https://<dashboard-host>'` (the client appends `/api/tracking`).

### Which address header to trust

The visitor's address decides who counts as the same visitor, so it has to come from a header the visitor cannot write.
Only you know what stands in front of the dashboard, so the proxy does not guess it from the request.

| Where it runs                                   | `TRACKING_CLIENT_IP_HEADER`                                                                                                                                                                                                                                                             |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vercel                                          | Leave it unset. Vercel sets `x-forwarded-for` itself; a `cf-connecting-ip` there can be sent by anyone, and is ignored.                                                                                                                                                                 |
| Cloudflare (a Worker)                           | `cf-connecting-ip`, which `wrangler.jsonc` already sets. Cloudflare [adds the real address after](https://developers.cloudflare.com/fundamentals/reference/http-headers/) any `x-forwarded-for` the visitor sent, so the first entry, which the proxy reads, would be theirs to choose. |
| Your own server behind Cloudflare               | `cf-connecting-ip`, once the server refuses connections that do not come through Cloudflare. Until then anyone can send that header to it directly.                                                                                                                                     |
| Your own server (Node), with or without a proxy | Leave it unset, and have the proxy in front replace `x-forwarded-for` rather than add to it. With no proxy in front, visitors can choose their address.                                                                                                                                 |

With `cf-connecting-ip` set, an event that needs an id and arrives without that header is dropped with a 502; the proxy
never falls back to `x-forwarded-for`. So do not turn on Cloudflare's "Remove visitor IP headers". A name other
than these two is a configuration error: every request gets a 500.

After the first deployment to Cloudflare, check it once. Send three anonymous events from the same machine, with the same
user agent:

1. An ordinary one, with no made-up headers: 202. A 502 means `cf-connecting-ip` does not reach the Worker, and every
   anonymous event is being dropped.
2. The same with a made-up `x-forwarded-for`: 202, and the same `visitor_id` as the first.
3. The same with a made-up `cf-connecting-ip` instead: the same `visitor_id` again, or refused by Cloudflare itself with
   a 403. A 502 is not a pass.

## Local development

1. Start Tinybird Local and build the project in `../tinybird`.
2. Copy `.env.example` to `.env.local`. Use the local workspace token, `DASHBOARD_DEV_LOGIN=1` for a stub login
   (ignored in production), and `ALLOWED_EMAILS` for the address you sign in with.
3. `pnpm --filter @web-analytics/dashboard dev`

## URL state

Range, domain and filters live in the query string (`?days=30&domain=…&device=mobile-ios`, or
`?from=2026-11-05&to=2026-11-05` for a single day), so any view can be shared or bookmarked.

The sidebar's Pages item, right after Overview, leads to the full list of pages, `/reports/pages`: the Overview's Pages
card expanded, the same list its See all opens. Pages is the current item there and on a page's own screen; Overview is
current on `/` and on its other full lists. Moving between them keeps the range, filters, comparison and domain.

A page has its own screen, `/reports/paths?page=/pricing`, opened from a row of the Pages card or its full list. It
shows, for that page: the key figures in two rows (Known visitors, Anonymous visitors, Sessions, Pageviews, Session
duration; then Bounce rate, Landing share, Entry rate, Exit rate) and the chart; Sources, Channels, Campaigns,
Locations, Devices and Speed for the sessions that viewed it; the paths sessions took to it (`paths_to_page`) and on
from it (`paths_from_page`); and the pages right before and after it. Every request on the screen carries the API's
`page` filter (see `docs/visitor-counting.md`, "A page in context"), together with the other filters, which can still be
picked there. Its widgets have no See all, since the full reports are not narrowed to the page. The page is not a filter
chip, and the overview never narrows to it: an old `/?page=/pricing` link opens the page's screen instead.
