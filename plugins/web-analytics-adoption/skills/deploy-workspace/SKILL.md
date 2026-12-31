---
name: deploy-workspace
description: Set up a repo to deploy its own Tinybird workspace from web-analytics at a pinned commit, or move that workspace to a newer version. Covers the first setup, with a new Tinybird account and workspace. Use when asked to host, self-host, deploy, stage, promote or upgrade a web-analytics workspace. To only send events to a workspace someone else runs, use adopt-client.
---

# Deploy your own web-analytics workspace

One repo deploys one workspace. That repo has a small `tinybird/` directory with the commit of web-analytics it runs, in
`tinybird/web-analytics.pin`, and a workflow deploys that commit when a person asks. The tables and endpoints stay in
web-analytics; do not copy them. Sites send events to the workspace with a key and a tenant id; they do not deploy.

## When to stop

Stop and hand over to the owner when:

- **The workspace already holds tables and no repo is marked as its deployer.** `guard` calls it "unmarked". A person
  has to move its data: a promote can lose events, and a wrong replay can double them. Point them at
  [the migration guide](https://github.com/arielperez82/web-analytics/blob/main/docs/tinybird-migration.md), and if it
  cannot be opened, say so and wait for them. Never pass `take_over_from: unmarked` yourself.
- **Another repo deployed the workspace.** Use a new workspace. Take over only when the owner of the other repo agreed,
  and the user told you so.
- **An upgrade may change tables that hold events.** Compare the two versions as in "Upgrading". Go on by yourself when
  nothing changed, or only `endpoints.ts`. The stored tables are built from most of the other files, so for anything
  else show the owner the diff and let them decide whether to follow the migration guide first.
- **Someone staged a deployment by hand.** Staging deletes it, and it may be a migration in progress. Ask who staged it.

Never run `promote` without the user's go for that deployment. It replaces what is live, and Tinybird deletes the old
deployment.

## Before you start

Ask the user, and do not guess:

- **Is there a Tinybird workspace for this already?** If not, they create one in step 3.
- **Which Tinybird login should own it?** The workspace belongs to that account or organization, so for a company it
  should not be someone's personal one.
- **Which region?** It is chosen when the workspace is created, and decides where the events are stored.
- **What should the workspace be called?** You compare this name with what the first run prints.

You need `pnpm`, Node 20 or later, and `gh` signed in as someone who can read the repo's settings. Work on a branch.

You never need the admin token. Do not ask for it, print it, or read it from `tinybird/.tinyb`.

## 1. Choose the version

```bash
git ls-remote --tags https://github.com/arielperez82/web-analytics.git 'refs/tags/analytics-v*'
```

Take the newest. On an annotated tag, take the hash on the line that ends in `^{}`. If there are no tags, ask the user
for the commit. Use that full hash as `<commit>` below.

## 2. Add the workflow and the pin

Write `.github/workflows/deploy-tinybird.yml`:

```yaml
name: Deploy Tinybird
run-name: Tinybird ${{ inputs.action }}

on:
  workflow_dispatch:
    inputs:
      action:
        description: check validates, stage uploads without going live, promote makes the staged deployment live
        type: choice
        options:
          - check
          - stage
          - promote
        default: check
      take_over_from:
        description: Only to replace a deployment that is not from this repo; its owner/repo, or unmarked when it names none
        type: string
        default: ""

permissions:
  contents: read

jobs:
  tinybird:
    uses: arielperez82/web-analytics/.github/workflows/deploy-workspace.yml@<commit>
    with:
      action: ${{ inputs.action }}
      environment: tinybird
      take_over_from: ${{ inputs.take_over_from }}
    secrets:
      TINYBIRD_TOKEN: ${{ secrets.TINYBIRD_TOKEN }}
```

`tinybird` is the name of the GitHub environment. If the repo already has one for this, use its name here and below.
Then pin:

```bash
pnpm dlx "github:arielperez82/web-analytics#<commit>&path:/packages/adopt" pin <commit> --deployer
```

This writes `tinybird/web-analytics.pin`, sets the workflow to the same commit, and lists `.tinyb` in
`tinybird/.gitignore`. That is the file a Tinybird login leaves behind, and it holds an admin token.

## 3. Create the workspace

The user does this part. Give them these steps with the names filled in:

1. Sign up or log in at <https://cloud.tinybird.co> with the login that should own the workspace.
2. Create an empty workspace with the agreed name, in the agreed region. Add no template or sample data: the first run
   refuses a workspace that holds tables.
3. Find the API URL of that region in <https://www.tinybird.co/docs/api-reference>. It looks like
   `https://api.eu-west-1.aws.tinybird.co`.
4. Find the admin token under Tokens. It is the one named "Workspace admin token". The one named "Admin" and an email
   address belongs to a person, so it is the wrong one.

If they have the `tb` CLI, they can log in from the repo and copy the token without showing it. It opens a browser, so
they run it themselves:

```bash
cd tinybird
tb login --interactive --workspace <name>
tb --cloud workspace current
tb --cloud token copy "workspace admin token"
```

The third command shows which workspace they are in, and the last one puts its token on the clipboard. The deploy does
not use this login, only what is in GitHub.

## 4. Give GitHub the settings

The deploy needs the variable `TINYBIRD_HOST`, the API URL, and the secret `TINYBIRD_TOKEN`, the admin token. Where they
go depends on whether the repo is private, and on the plan of the account or organization that owns it:

```bash
gh repo view --json isPrivate,owner
gh api orgs/<owner> --jq '.plan.name'
```

The second command only answers for an organization you belong to. If it shows no plan, ask the user which one it is.

**A public repo, or a private one on a paid plan.** The user creates the environment `tinybird`, with a branch rule that
allows only the default branch, because any branch that can use the environment can use the token. Then:

```bash
gh variable set TINYBIRD_HOST --env tinybird --body <API URL>
gh secret set TINYBIRD_TOKEN --env tinybird
```

**A private repo on GitHub Free** cannot have secrets or branch rules on an environment. The settings can only go on the
repo, where everyone who can push a branch can use the admin token. Tell the user that, and go on only if they accept
it:

```bash
gh variable set TINYBIRD_HOST --body <API URL>
gh secret set TINYBIRD_TOKEN
```

The user runs `gh secret set` and pastes the token when it asks. Never put the token in the command.

Then check all of it:

```bash
pnpm dlx "github:arielperez82/web-analytics#<commit>&path:/packages/adopt" doctor deployer --environment tinybird
```

Fix every `FAIL` before going on, and tell the user about every `WARN`. Check yourself that the environment in the
workflow is the one you gave `doctor`; it does not compare them.

Then open a pull request and ask the user to merge it. GitHub only offers the workflow once it is on the default branch.

## 5. Deploy

Once it is merged, run the workflow three times, and read each result before the next. First `check`, which validates
and changes nothing:

```bash
gh run list --workflow deploy-tinybird.yml --limit 1
gh workflow run deploy-tinybird.yml -f action=check
gh run list --workflow deploy-tinybird.yml --limit 3
gh run watch <run id> --exit-status
gh run view <run id> --log
```

A new run takes a few seconds to show up, and until then the newest one in the list is an older run. Take the id of a run
that was not in the first list and is called `Tinybird check`. Do the same for `stage` and `promote`.

In the log, the guard step prints `Workspace "<name>"` and what this repo may do there. **Show the user that line and
wait until they confirm it is the right workspace.** An empty workspace in the wrong account passes every other check. If
it is the wrong one, they set `TINYBIRD_HOST` and `TINYBIRD_TOKEN` again.

Then run it with `action=stage`, which uploads the deployment while sites still use what is live. Last, on the user's
go, run it with `action=promote`. That makes it live, then checks the tokens and that the pinned commit is the live one.

For a takeover the user approved, add `-f take_over_from=<owner/repo>` to all three runs.

Each run first asks the workspace who deployed it and stops if the answer is not this repo. If a run stops, tell the
user what it said. Do not work around it.

If a job never starts, open the run's page. "Your spending limit needs to be increased" is about the GitHub bill of
whoever owns the repo, and only they can fix it.

## 6. Connect the sites

Deploying the workspace collects nothing by itself: each site also needs the tracking client, which is the
`adopt-client` skill. If this repo has a site of its own, ask the user whether it should send events here. If so, go
on with `adopt-client` in this repo, with the same `<commit>`. The setup is finished when that skill's last check has
seen a page view accepted.

For any other site, give its owner the API URL, the token named `tracker`, the commit and a tenant id of its own. The
first `promote` creates the `tracker` token, and the user copies it from Tokens in Tinybird. It is public, unlike the
admin token, so you may handle it.

Keep a list of the tenant ids in use: nothing stops two sites from sharing one, and their events cannot be told apart
afterwards.

## Upgrading

Before you pin, compare the version in `tinybird/web-analytics.pin` with the new one:

```bash
clone="$(mktemp -d)"
git clone --quiet https://github.com/arielperez82/web-analytics.git "$clone"
git -C "$clone" diff --stat "$(cat tinybird/web-analytics.pin)" <commit> -- apps/tinybird packages/event-schema
```

If the repo still has its pin in `tinybird.pin` at the root, use that file in the command. After pinning, delete it and
compare the repo's workflow with the one in step 2, because the old place is no longer read.

Check the result against "When to stop". Then pin the new commit, open a pull request, and once the user has merged it,
check, stage and promote as above. Upgrade the workspace before the sites that send to it.
