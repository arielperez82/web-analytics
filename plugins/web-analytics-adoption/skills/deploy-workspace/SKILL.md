---
name: deploy-workspace
description: Set up a repo to deploy its own Tinybird workspace from web-analytics at a pinned commit, or move that workspace to a newer version. Use when asked to host, self-host, deploy, stage, promote or upgrade a web-analytics workspace. To only send events to a workspace someone else runs, use adopt-client.
---

# Deploy your own web-analytics workspace

One repo deploys one workspace. That repo stores the commit of web-analytics it runs in `tinybird.pin`, and a workflow
deploys that commit when a person asks. Sites send events to the workspace with a key and a tenant id; they do not
deploy.

## When to stop

Stop and hand over to the owner when:

- **The workspace already holds tables and no repo is marked as its deployer.** `guard` calls it "unmarked". Its data
  has
  to be moved by a person: a promote can lose events, and a wrong replay can double them. Point them at
  [the migration guide](https://github.com/arielperez82/web-analytics/blob/main/docs/tinybird-migration.md), and if it
  cannot be opened, say so and wait for them. Never pass `take_over_from: unmarked` yourself.
- **Another repo deployed the workspace.** Use a new workspace. Take over only when the owner of the other repo agreed,
  and the user told you so.
- **An upgrade may change tables that hold events.** Compare the two versions as in "Upgrading". Go on by yourself when
  nothing changed, or only `endpoints.ts`. The stored tables are built from most of the other files, so for anything
  else
  show the owner the diff and let them decide whether to follow the migration guide first.
- **Someone staged a deployment by hand.** Staging deletes it, and it may be a migration in progress. Ask who staged it.

Never run `promote` without the user's go for that deployment. It replaces what is live, and Tinybird deletes the old
deployment.

## Before you start

Ask for what you do not have:

- An empty Tinybird workspace, and its region's API URL.
- An admin token of that workspace. The user puts it in GitHub. Do not ask to see it, print it or write it to a file.
- The name of the GitHub environment to use. The examples use `production`.

## 1. Choose the version

```bash
git ls-remote --tags https://github.com/arielperez82/web-analytics.git 'refs/tags/analytics-v*'
```

Take the newest. On an annotated tag, take the hash on the line that ends in `^{}`. If there are no tags, ask the user
for
the commit. Use that full hash as `<commit>` below.

## 2. Add the workflow

Write `.github/workflows/deploy-tinybird.yml`:

```yaml
name: Deploy Tinybird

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
      environment: production
      take_over_from: ${{ inputs.take_over_from }}
    secrets:
      TINYBIRD_TOKEN: ${{ secrets.TINYBIRD_TOKEN }}
```

Replace `production` with the environment's name. Then pin. This writes `tinybird.pin` and sets the workflow to the
same commit:

```bash
pnpm dlx "github:arielperez82/web-analytics#<commit>&path:/packages/adopt" pin <commit> --deployer
```

## 3. Set up the environment

In the repo's GitHub settings, the user creates the environment and gives it:

- the variable `TINYBIRD_HOST`, an `https` URL
- the secret `TINYBIRD_TOKEN`, the admin token
- a branch rule that allows only the default branch, because any branch that can use the environment can use the token

Then check all of it. This needs `gh`, signed in as someone who can read the settings:

```bash
pnpm dlx "github:arielperez82/web-analytics#<commit>&path:/packages/adopt" doctor deployer --environment production
```

Fix every `FAIL` before going on. Check yourself that the environment in the workflow is the one you gave `doctor`; it
does
not compare them.

Then open a pull request and ask the user to merge it. With that branch rule the workflow only runs from the default
branch.

## 4. Deploy

Once it is merged, run the workflow three times, and read each result before the next:

1. `check` validates and changes nothing.
2. `stage` uploads the deployment. Sites still use what is live.
3. `promote`, on the user's go, makes it live, then checks the tokens and that the pinned commit is the live one.

```bash
gh workflow run deploy-tinybird.yml -f action=check
gh run list --workflow deploy-tinybird.yml --limit 1
gh run watch <run id> --exit-status
```

For a takeover the user approved, add `-f take_over_from=<owner/repo>` to all three runs.

Each run first asks the workspace who deployed it and stops if the answer is not this repo. If a run stops, tell the
user
what it said. Do not work around it.

## 5. Hand out access

Each site needs the API URL, the token named `tracker`, and a tenant id of its own. Keep a list of the tenant ids in
use:
nothing stops two sites from sharing one, and their events cannot be told apart afterwards. The site's repo then follows
the `adopt-client` skill.

## Upgrading

Before you pin, compare the version in `tinybird.pin` with the new one:

```bash
clone="$(mktemp -d)"
git clone --quiet https://github.com/arielperez82/web-analytics.git "$clone"
git -C "$clone" diff --stat "$(cat tinybird.pin)" <commit> -- apps/tinybird packages/event-schema
```

Check the result against "When to stop". Then pin the new commit, open a pull request, and once the user has merged it,
check, stage and promote as above. Upgrade the workspace before the sites that send to it.
