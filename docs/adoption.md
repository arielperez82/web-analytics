# Using web-analytics from another repo

A repo can use web-analytics in three ways, in any combination:

| Role      | What it does                                                        | Skill              |
| --------- | ------------------------------------------------------------------- | ------------------ |
| Client    | Sends its events to a workspace that someone runs                   | `adopt-client`     |
| Deployer  | Owns one Tinybird workspace and decides which version it runs, when | `deploy-workspace` |
| Dashboard | Owns one dashboard, on Cloudflare, and decides the same for it      | `deploy-dashboard` |

All pin web-analytics to a full commit hash. Release tags (`analytics-v1`, `analytics-v2`) are how a person names a
version; only the hash they stand for is stored.

A deployer's repo gets a `tinybird/` directory, like any Tinybird project, but without the project in it:

```text
tinybird/
  web-analytics.pin   the commit of web-analytics to deploy
  .gitignore          keeps .tinyb, the admin token a Tinybird login leaves here, out of git
```

The deploy workflow fetches the tables and endpoints from this repo at that commit.

A repo with a dashboard gets `dashboard/web-analytics.pin`, a commit of its own: the dashboard and the workspace can move
at different times.

## With Claude Code

Add this repo as a marketplace at a release tag, then install the plugin:

```bash
claude plugin marketplace add arielperez82/web-analytics@<tag>
claude plugin install web-analytics-adoption@web-analytics --scope project
```

Then ask for what you want, such as "add web-analytics to this site".

## With another agent, or by hand

Give the agent the skill at the same commit. Each is one Markdown file:

```text
https://raw.githubusercontent.com/arielperez82/web-analytics/<commit>/plugins/web-analytics-adoption/skills/adopt-client/SKILL.md
https://raw.githubusercontent.com/arielperez82/web-analytics/<commit>/plugins/web-analytics-adoption/skills/deploy-workspace/SKILL.md
https://raw.githubusercontent.com/arielperez82/web-analytics/<commit>/plugins/web-analytics-adoption/skills/deploy-dashboard/SKILL.md
```

## The CLI

The skills use a small CLI that runs without being installed:

```bash
pnpm dlx "github:arielperez82/web-analytics#<commit>&path:/packages/adopt" --help
```

- `pin` writes the version into the repo.
- `doctor` checks the setup and changes nothing.
- `guard` runs inside the deploy workflows. It stops a deploy that would replace another repo's workspace, or a Worker that
  is not this repo's dashboard.

It is committed as JavaScript in `packages/adopt/bin`, because pnpm refuses to run a package from git that has to be built
first. After changing `packages/adopt/src`, run `pnpm build:adopt` and commit the result; a test fails if you forget.

## Who deployed a workspace

Every deployment carries the repo and commit it was made from, readable with an admin token as the `deployed_from`
endpoint. It is part of the deployment, so it is staged and promoted with it. A deployment made by hand carries nothing,
and `guard` treats it as unmarked.

A dashboard carries the same two values as the variables `DEPLOYING_REPO` and `DEPLOYED_COMMIT` of its Worker.
