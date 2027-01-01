// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Status } from "./ui";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const TOO_OLD = "This project’s workspace does not have this report yet.";

describe("a report the workspace cannot answer", () => {
  it("says why, with no retry and no claim that loading failed", () => {
    render(<Status loading={false} empty={false} unsupported={TOO_OLD} onRetry={() => undefined} />);

    expect(screen.getByText(TOO_OLD)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.queryByText(/Could not load/)).toBeNull();
  });

  it("still shows a real failure beside it, with its retry", () => {
    render(<Status loading={false} empty={false} unsupported={TOO_OLD} error="Upstream error" onRetry={() => undefined} />);

    expect(screen.getByText(TOO_OLD)).toBeTruthy();
    expect(screen.getByText(/Could not load this: Upstream error/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("does not also say there is no data", () => {
    render(<Status loading={false} empty unsupported={TOO_OLD} />);

    expect(screen.queryByText(/No data for this range/)).toBeNull();
  });
});
