import { defineEndpoint, node, t } from "@tinybirdco/sdk";

type DeployEnvironment = {
  readonly DEPLOYING_REPO?: string;
  readonly DEPLOYED_COMMIT?: string;
};

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const COMMIT = /^[0-9a-f]{40}$/;

export const deployedFromSql = ({
  DEPLOYING_REPO: repo,
  DEPLOYED_COMMIT: commit,
}: DeployEnvironment): string => {
  if (repo === undefined && commit === undefined) {
    return "SELECT '' AS repo, '' AS commit";
  }
  if (!REPO.test(repo ?? "") || !COMMIT.test(commit ?? "")) {
    throw new Error(
      "Set DEPLOYING_REPO to owner/repo and DEPLOYED_COMMIT to a full commit hash, or set neither.",
    );
  }
  return `SELECT '${repo}' AS repo, '${commit}' AS commit`;
};

/**
 * Which repo deployed this workspace, and from which commit of web-analytics.
 * Part of the deployment, so it is staged and promoted with it. No token but an
 * admin one reads it.
 */
export const deployedFrom = defineEndpoint("deployed_from", {
  description: "The repo that deployed this workspace and the web-analytics commit it deployed; empty for a build made by hand",
  nodes: [
    node({
      name: "deployed_from_marker",
      sql: deployedFromSql({
        DEPLOYING_REPO: process.env.DEPLOYING_REPO,
        DEPLOYED_COMMIT: process.env.DEPLOYED_COMMIT,
      }),
    }),
  ],
  output: {
    repo: t.string(),
    commit: t.string(),
  },
});
