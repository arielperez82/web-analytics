---
name: adopt-client
description: Add the web-analytics tracking client to a site, or move it to a newer version, so its events go to a Tinybird workspace someone already runs. Use when asked to add, install, upgrade or fix web-analytics or tinybird-analytics tracking in a site repo. To run the workspace itself, use deploy-workspace.
---

# Add web-analytics to a site

The site sends events to a Tinybird workspace that another repo deploys. It needs three things from the workspace's
owner and one version, pinned as a full commit. Work in the site repo, on a branch.

## Before you start

Ask for what you do not have. Do not guess any of it:

- `TINYBIRD_HOST`: the API URL of the workspace's region, such as `https://api.eu-west-1.aws.tinybird.co`.
- `TINYBIRD_TRACKER_TOKEN`: the workspace token named `tracker`. It is public: it ends up in the page. Never use the
  admin token or any other token in its place.
- The tenant id: agreed with the owner, and the same for every domain of the site. It labels every stored event and
  cannot be changed later without rewriting them. Without one the client falls back to the domain.

If nobody runs a workspace yet, stop: that is the `deploy-workspace` skill.

The site must use pnpm 11 or later. npm and yarn cannot install a package from a folder of a git repo, and pnpm 10
cannot read the build permission that newer versions need. The CLI refuses a `package.json` that names an older one.
Moving a site to a new pnpm is a change of its own, so ask first, and make it before this one:

- Name pnpm 11 in `packageManager`, such as `pnpm@11.29.1`. A build host that starts with pnpm 10 switches to 11 by
  itself, but can fail to switch to 12.
- In `pnpm-workspace.yaml`, replace `onlyBuiltDependencies` and `ignoredBuiltDependencies` with one `allowBuilds` map of
  package name to `true` or `false`. pnpm 11 stops at any build script that is not in it.

The site's `package.json` and `pnpm-workspace.yaml` must be in the same folder, where you run every command below. In a
monorepo they are not, and the CLI would change the wrong package: stop and ask how to go on.

## 1. Choose the version

Use the commit the workspace runs, so the client sends what its tables expect. Ask the owner which one that is. The
releases are:

```bash
git ls-remote --tags https://github.com/arielperez82/web-analytics.git 'refs/tags/analytics-v*'
```

On an annotated tag, take the hash on the line that ends in `^{}`. If there are no tags, ask the owner for the commit.
Use that full hash as `<commit>` below.

## 2. Pin the client

```bash
pnpm dlx "github:arielperez82/web-analytics#<commit>&path:/packages/adopt" pin <commit> --client
pnpm install
```

It writes the dependency in `package.json` and the matching build permission in `pnpm-workspace.yaml`. They must name
the
same commit, so change them only with this command. Commit both with `pnpm-lock.yaml`. To upgrade, run it again with the
new commit.

## 3. Start the client

Run this in the browser on every page. Starting the client does not record the page view; `page()` does:

```typescript
import { initTinybirdAnalytics } from "tinybird-analytics";

const token = import.meta.env.PUBLIC_TINYBIRD_TRACKER_TOKEN;
const host = import.meta.env.PUBLIC_TINYBIRD_HOST;

if (token && host) {
  const analytics = initTinybirdAnalytics({
    token,
    host,
    domain: "example.com",
    tenantId: "example",
    devMode: import.meta.env.DEV,
  });
  analytics.page();
}
```

Keep the check on `token` and `host`: without them the client throws, which can stop the other scripts on the page.

If the site changes pages without a full load, start the client once and call `analytics.page()` again after each
change of
route. Call it once per page: some routers also announce the first page.

This example is for Astro. In Vite, public variables start with `VITE_`. In Next.js, read
`process.env.NEXT_PUBLIC_TINYBIRD_TRACKER_TOKEN` and `process.env.NEXT_PUBLIC_TINYBIRD_HOST`, and use
`process.env.NODE_ENV === "development"` for `devMode`. Leave `datasource` out: the default is the only table the
token can
write to.

Visitors stay anonymous unless you pass `consent`. Whether to, and what the site must tell its visitors, is the owner's
decision, so ask. The options are in `node_modules/tinybird-analytics/README.md`; skip its install
command, which is for another way to get the package.

## 4. Give the build its variables

The two values have to reach whatever builds the site, under the public names the code reads. Find out what that is:

- **A GitHub Actions job:** set `TINYBIRD_HOST` and `TINYBIRD_TRACKER_TOKEN` as GitHub variables, and map them to the
  public names in that job. Variables on a GitHub environment reach only the jobs that name that environment.
- **The host itself**, such as Vercel or Netlify: set the public names in the host's project settings. GitHub variables
  do not reach it.

Without them the values are empty, the build still passes, and the site sends nothing.

If the site sends a `Content-Security-Policy` header, add the `TINYBIRD_HOST` URL to its `connect-src`. Without it the
browser blocks every event.

## 5. Check it

```bash
pnpm dlx "github:arielperez82/web-analytics#<commit>&path:/packages/adopt" doctor client --environment production
```

This needs `gh`, signed in as someone who can read the repo's settings. Replace `production` with the environment that
holds the variables; for variables on the repo itself, any name will do. Without `--environment` it does not look at the
variables at all, not even those on the repo; leave it out when the host builds the site. Set `TINYBIRD_HOST` and
`TINYBIRD_TRACKER_TOKEN` in the shell to check the token too: that sends an empty request, which stores nothing.

Fix every `FAIL`. Report every `skip` as not checked.

Then build the site with the two public names from step 3 set, serve that build, and open a page in a browser that does
not send Do Not Track. A development server will not do: with `devMode` on, events only go to the console. Look for a
`POST` to `/v0/events?name=analytics_events_landing` that answers 202 and has `"action":"page_hit"` in its body. Other
events, such as web vitals, go to the same address, so a 202 alone does not show that page views work.

That shows the page view was accepted. Ask the owner to confirm it shows up under the tenant id. Until they do, say it
was
sent, not that it was stored.
