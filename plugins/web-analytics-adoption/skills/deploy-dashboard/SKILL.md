---
name: deploy-dashboard
description: Set up a repo to deploy its own web-analytics dashboard to Cloudflare Workers at a pinned commit, or move that dashboard to a newer version. Covers the first setup, with the Cloudflare Worker, Google sign-in and settings. Use when asked to host, self-host, deploy, upgrade or roll back a web-analytics dashboard. To deploy the Tinybird workspace it reads, use deploy-workspace.
---

# Deploy your own web-analytics dashboard

One repo deploys one dashboard, to a Cloudflare account its owner controls. The repo holds the commit of web-analytics
it runs, in `dashboard/web-analytics.pin`, and a workflow that builds and deploys that commit when a person asks. The
dashboard's code stays in web-analytics; do not copy it.

GitHub holds only what the deploy needs. The dashboard's own settings, such as who may sign in, are on the Worker, and
a deploy leaves them as they are.

To run it on Vercel or on your own server instead, this skill does not apply: see [the dashboard's
README](https://github.com/arielperez82/web-analytics/blob/main/apps/dashboard/README.md).

## When to stop

Stop and hand over to the owner when:

- **The Worker name is in use** and the user did not say that it may be replaced. A deploy replaces the whole Worker.
  Use another name. Pass `take_over_from` only when its owner agreed, and the user told you so.
- **GitHub already has a setting of the same name** that another deploy uses, such as `CLOUDFLARE_API_TOKEN`. Writing
  it again destroys the old value, which GitHub cannot show. Do not delete one either, even if `doctor` says so.
- **The address is in use** by a site or another Worker. Never attach it yourself, and never give `wrangler deploy` a
  `--domain` or `--route`: where nobody can answer its question, it takes the address over and replaces its DNS
  record.
- **`guard` or `doctor` fails** on something you cannot fix by following a step below. Do not work around it.

Never run `deploy` without the user's go for that deployment. It is live at once; there is no staging.

Never ask for a secret, print one or put one in a command. The user types each one when the command asks for it.

## Before you start

Ask the user, and do not guess:

- **Which Cloudflare account should own it?** For a company, not someone's personal one.
- **Is that account on the Workers Paid plan?** Workers Free stops a request after 10 ms of CPU time, and Cloudflare
  says that pages rendered on the server typically take 10 to 20 ms. On Workers Free, expect pages that fail with
  error 1102.
- **What should the Worker be called?** Lowercase letters, digits and dashes, such as `acme-dashboard`.
- **Which address should people open?** Either one of their own, such as `https://stats.example.com`, whose domain
  must already be on Cloudflare in that account, or the one Cloudflare gives:
  `https://<worker>.<subdomain>.workers.dev`, with the account's subdomain from **Workers & Pages**. Call it
  `<address>` below: `https`, and no slash at the end.
- **Does the account have a `workers.dev` subdomain?** It needs one even with an address of their own, and the user
  registers it under **Workers & Pages**. Without it, `check` passes and `deploy` fails halfway.
- **Who may sign in?** Everyone with an address at a domain, or a list of addresses. They need a Google account.
- **Which workspaces should it show?** It needs the API URL of each and its token named `dashboard`, which can only
  read. Or none: then each person adds their own after signing in, until they sign out or for 12 hours.

You need `pnpm`, Node 22.19 or later, and `gh` signed in as someone who can read the repo's settings. Work on a
branch.

## 1. Choose the version

If this repo also deploys the workspace, try the commit in `tinybird/web-analytics.pin` first. Otherwise take the
newest release:

```bash
git ls-remote --tags https://github.com/arielperez82/web-analytics.git 'refs/tags/analytics-v*'
```

On an annotated tag, take the hash on the line that ends in `^{}`. If there are no tags, ask the user for the commit.
Use that full hash as `<commit>` below.

Versions from before the dashboard could be deployed this way do not work. This must print the name of the file:

```bash
gh api "repos/arielperez82/web-analytics/contents/.github/workflows/deploy-dashboard.yml?ref=<commit>" --jq .name
```

If it answers 404 for the workspace's commit, try the newest release. If it does for that too, ask the user which
commit to use; do not pick one from `main` yourself.

The commit must also be one that was merged. GitHub gives out commits of unmerged pull requests and forks too, and
what you pin runs next to the Cloudflare token. This must print `ahead` or `identical`:

```bash
gh api "repos/arielperez82/web-analytics/compare/<commit>...main" --jq .status
```

Deploy the workspace first when both move: a dashboard that is newer than its workspace says which reports the
workspace does not have.

## 2. Add the workflow and the pin

Write `.github/workflows/deploy-dashboard.yml`:

```yaml
name: Deploy dashboard
run-name: Dashboard ${{ inputs.action }}

on:
  workflow_dispatch:
    inputs:
      action:
        description: check builds and validates without uploading, deploy makes the dashboard live
        type: choice
        options:
          - check
          - deploy
        default: check
      take_over_from:
        description: Only to replace a Worker that is not from this repo; its owner/repo, or unmarked when it names none
        type: string
        default: ""

permissions:
  contents: read

jobs:
  dashboard:
    uses: arielperez82/web-analytics/.github/workflows/deploy-dashboard.yml@<commit>
    with:
      action: ${{ inputs.action }}
      environment: dashboard
      take_over_from: ${{ inputs.take_over_from }}
    secrets:
      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
```

`dashboard` is the name of the GitHub environment. If the repo already has one for this, use its name here and below.
Then pin:

```bash
pnpm dlx "github:arielperez82/web-analytics#<commit>&path:/packages/adopt" pin <commit> --dashboard
```

This writes `dashboard/web-analytics.pin` and sets the workflow to the same commit.

## 3. Create the Google sign-in

The user does this part, in <https://console.cloud.google.com/auth/clients>, in a project that the owner controls:

1. Set up the consent screen if Google asks for it. For one Google Workspace organization choose **Internal**.
   Otherwise choose **External** and publish it, because while it is in testing only listed test users can sign in.
2. Create a client of the type **Web application**, with this authorized redirect URI and no other:
   `<address>/api/auth/callback/google`
3. Keep the client ID and the client secret at hand for the next step.

## 4. Create the Worker with its settings

Setting the first secret makes an empty Worker of that name, so the settings are there before the dashboard is. The
user runs these commands, in an empty directory. The first one opens a browser; the second has to show the right
account:

```bash
pnpm dlx wrangler@4 login
pnpm dlx wrangler@4 whoami
```

If the login reaches several accounts, they first run `export CLOUDFLARE_ACCOUNT_ID=<account id>`.

Then look whether the name is free:

```bash
pnpm dlx wrangler@4 secret list --name <worker>
```

- **It says that the Worker was not found:** the name is free. Ignore its advice to run `wrangler deploy`.
- **It fails in any other way**, such as on the login: that says nothing about the name. Fix it and ask again.
- **It prints a list, even an empty one:** the name is in use: stop. There are two exceptions. If the user started
  this step before and made the Worker then, go on with the settings that are missing. If they approved a takeover,
  warn them first that each setting below changes the app that runs there now, at once, before the dashboard replaces
  it.

`guard` cannot make up for this check: a Worker with only settings looks the same to it whether or not code runs
there.

Now the settings. The first command makes the Worker and sets its address, and the second makes up a signing secret
nobody needs to know. The other three ask for their value. The user runs those one at a time, and checks which name
the command has before they paste:

```bash
echo "<address>" | pnpm dlx wrangler@4 secret put NEXTAUTH_URL --name <worker>
openssl rand -base64 32 | pnpm dlx wrangler@4 secret put NEXTAUTH_SECRET --name <worker>
pnpm dlx wrangler@4 secret put GOOGLE_CLIENT_ID --name <worker>
pnpm dlx wrangler@4 secret put GOOGLE_CLIENT_SECRET --name <worker>
pnpm dlx wrangler@4 secret put ALLOWED_EMAILS --name <worker>
```

- `NEXTAUTH_URL` is no secret: the dashboard shows it to everyone who asks. Never paste anything for it.
- `GOOGLE_CLIENT_ID` is public too, because it is in the link to Google. It ends in `.apps.googleusercontent.com`. The
  client secret starts with `GOCSPX-` and only goes into `GOOGLE_CLIENT_SECRET`.
- `ALLOWED_EMAILS` is a list of addresses, separated by commas. To allow everyone at a domain, set
  `ALLOWED_EMAIL_DOMAINS` in its place, such as `example.com`. With neither, nobody can sign in. Never list a public
  mail provider there, such as `gmail.com` or `outlook.com`: everyone with an account at it could sign in. List the
  addresses.

For one workspace also set `TINYBIRD_HOST`, its API URL, and `TINYBIRD_TOKEN`, its token named `dashboard`, and
`DASHBOARD_TENANT_ID` if the dashboard should show one tenant only. For several, set `DASHBOARD_PROJECTS` and the
variables it names; the README above describes it. For none, leave all of these out.

Never set `DASHBOARD_DEV_LOGIN` or `NODE_ENV` on the Worker. They are for development, and could let people in without
Google. `guard` refuses both.

If `<address>` is one of their own, the user attaches it now, in the Cloudflare dashboard: the Worker, then
**Settings**, **Domains & Routes**, **Add**, **Custom domain**. Cloudflare makes the DNS record. If it says that the
address is in use, stop. The `workers.dev` address keeps working beside it, but signing in there leads to `<address>`.
Every deploy turns it on again. So a rule that protects only their own address, such as Cloudflare Access, does not
protect the dashboard: it has to cover the `workers.dev` address too.

If the user logged in with `wrangler` only for this, they end with `pnpm dlx wrangler@4 logout`. Until then anything
on that machine can change their Cloudflare account. Run no `wrangler` command that changes something yourself.

## 5. Give GitHub the settings

The deploy needs three variables and one secret. The user makes the secret in the Cloudflare dashboard, under **My
Profile**, **API Tokens**: a custom token with the one permission **Account**, **Workers Scripts**, **Edit**, for that
account only. Whoever has it can replace every Worker in the account.

Where they go depends on whether the repo is private, and on the plan of the account or organization that owns it:

```bash
gh repo view --json isPrivate,owner
gh api orgs/<owner> --jq '.plan.name'
```

The second command only answers for an organization you belong to. If it shows no plan, ask the user which one it is.

Look at what is there already, on the repo and, if it exists, on the environment:

```bash
gh secret list
gh variable list
gh secret list --env dashboard
gh variable list --env dashboard
```

If `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `DASHBOARD_WORKER` or `DASHBOARD_URL` is listed where you are
about to write it, stop and ask the owner what uses it. Only go on if they say that it may be replaced. On a repo that
keeps its own settings on the environment, one of the same name on the repo can stay: the environment's is used.

**A public repo, or a private one on a paid plan.** The user creates the environment `dashboard`, with a branch rule
that allows only the default branch, because any branch that can use the environment can use the token. Then:

```bash
gh variable set CLOUDFLARE_ACCOUNT_ID --env dashboard --body <account id>
gh variable set DASHBOARD_WORKER --env dashboard --body <worker>
gh variable set DASHBOARD_URL --env dashboard --body <address>
gh secret set CLOUDFLARE_API_TOKEN --env dashboard
```

**A private repo on GitHub Free** cannot have secrets or branch rules on an environment. The settings can only go on
the repo, where everyone who can push a branch can use the token. Tell the user that, and go on only if they accept
it. Then run the same four commands without `--env dashboard`.

The user runs `gh secret set` and pastes the token when it asks. Then check all of it:

```bash
pnpm dlx "github:arielperez82/web-analytics#<commit>&path:/packages/adopt" doctor dashboard --environment dashboard
```

Fix every `FAIL` before going on, and tell the user about every `WARN`. The one that may stay is about a second
`CLOUDFLARE_API_TOKEN` on the repo, if another workflow needs it and the owner knows that any branch can use it.
`doctor` does not see settings that are kept on the organization. Check yourself that the environment in the workflow
is the one you gave `doctor`; it does not compare them.

Then open a pull request and ask the user to merge it. GitHub only offers the workflow once it is on the default
branch.

## 6. Deploy

Once it is merged, run `check`, which builds the dashboard and uploads nothing:

```bash
gh run list --workflow deploy-dashboard.yml --limit 1
gh workflow run deploy-dashboard.yml -f action=check
gh run list --workflow deploy-dashboard.yml --limit 3
gh run watch <run id> --exit-status
gh run view <run id> --log
```

A new run takes a few seconds to show up, and until then the newest one in the list is an older run. Take the id of a
run that was not in the first list and is called `Dashboard check`.

In the log, the guard step prints `Worker "<name>"`, the account and the address, and what this repo may do there.
**Show the user that line and wait until they confirm it.** On the first deploy it must say `as its first deploy`. If
it names another repo or says `unmarked`, the name was in use: stop.

On the user's go, run it again with `action=deploy`. It replaces the Worker, then tries for about two minutes until
the pinned commit is live, `<address>/login` opens, and Google sends people back to `<address>`. If it says that
Google `would send people back to` another address, `NEXTAUTH_URL` on the Worker is not `<address>`. The log does not
show what it is, because it may be a secret that was set there by mistake. Everyone can read it at
`<address>/api/auth/providers`. The user sets it again as in step 4, which takes it off the site, and you run `deploy`
again.

If a secret was set as `NEXTAUTH_URL` or `GOOGLE_CLIENT_ID`, it was public, and correcting the setting is not enough.
The user makes a new secret where the old one came from, sets it on the Worker, and must then delete the old one
there. Until they do, the old one still works. Versions before `analytics-v3` also print a wrong `NEXTAUTH_URL` in the log
of the run: if one did, ask the user whether to delete that log.

For a takeover the user approved, add `-f take_over_from=<owner/repo>` to both runs.

If a job never starts, open the run's page. "Your spending limit needs to be increased" is about the GitHub bill of
whoever owns the repo, and only they can fix it.

## 7. Check the first deploy

The workflow cannot sign in, so after the first deploy the user does this once, and tells you what they see:

1. Open `<address>`, sign in with an address that is allowed, and see the figures, or the page that adds a project.
2. Sign in with a Google account that is not allowed. It must be refused.
3. In the Cloudflare dashboard, open the Worker's **Logs** and one request. Its `Cookie` header must be missing or
   hidden. If it can be read there, everyone who can see the logs can use the sign-in of someone else: turn the
   Worker's logs off and report it to web-analytics.
4. Look at **Metrics** for the outcome `Exceeded CPU limit`. If it is there, the account needs Workers Paid. Run
   `deploy` again after changing the plan, because a version keeps the limit it was uploaded with.

Only if sites send their events through the dashboard, at `<address>/api/tracking`: also do the check under "Which
address header to trust" in the dashboard's README. Until it passes, do not point a site at it.

## Upgrading and going back

Choose the commit as in step 1, and run both checks of step 1 on it: that it has the deploy workflow, and that it was
merged. Do the same for an earlier commit you go back to.

Read what changed between the commit in `dashboard/web-analytics.pin` and the new one:

```bash
clone="$(mktemp -d)"
git clone --quiet https://github.com/arielperez82/web-analytics.git "$clone"
git -C "$clone" log --oneline "$(cat dashboard/web-analytics.pin)"..<commit> -- apps/dashboard packages .github/workflows/deploy-dashboard.yml
git -C "$clone" diff "$(cat dashboard/web-analytics.pin)" <commit> -- apps/dashboard/.env.example
```

The second shows settings that are new or gone. The user sets new ones on the Worker first, as in step 4; each takes
effect at once. Then pin the new commit, run `doctor` as in step 5, open a pull request, and once the user has merged
it, check and deploy as above.

To go back, pin the earlier commit and deploy it the same way. The dashboard stores nothing, so there is no data to
move. Do not use `wrangler rollback` for this: every change of a setting is a version too, so the one before is often
the same dashboard with an older setting, and after a first deploy it is the empty Worker.
