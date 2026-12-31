import { describe, expect, it } from "vitest";

import { deployedFromSql } from "./deployed-from";

const COMMIT = "a".repeat(40);

describe("deployedFromSql", () => {
  it("carries the repo and commit the deployment was made from", () => {
    expect(
      deployedFromSql({ DEPLOYING_REPO: "someone/their.site", DEPLOYED_COMMIT: COMMIT }),
    ).toBe(`SELECT 'someone/their.site' AS repo, '${COMMIT}' AS commit`);
  });

  it("carries nothing for a build made without them, as on a laptop", () => {
    expect(deployedFromSql({})).toBe("SELECT '' AS repo, '' AS commit");
  });

  it.each([
    { DEPLOYING_REPO: "someone/site" },
    { DEPLOYED_COMMIT: COMMIT },
    { DEPLOYING_REPO: "", DEPLOYED_COMMIT: COMMIT },
    { DEPLOYING_REPO: "someone/site", DEPLOYED_COMMIT: "main" },
    { DEPLOYING_REPO: "site", DEPLOYED_COMMIT: COMMIT },
    { DEPLOYING_REPO: "a/b' OR '1", DEPLOYED_COMMIT: COMMIT },
    { DEPLOYING_REPO: "a/{{b}}", DEPLOYED_COMMIT: COMMIT },
    { DEPLOYING_REPO: "a/b\n", DEPLOYED_COMMIT: COMMIT },
  ])("refuses to build with a marker that is half set or malformed: %j", (environment) => {
    expect(() => deployedFromSql(environment)).toThrow("DEPLOYING_REPO");
  });
});
