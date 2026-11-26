import type { ReplacingRouter } from "./router-url-search";

export type LateRouter = ReplacingRouter & {
  readonly asked: () => readonly string[];
  readonly land: () => void;
};

export const lateRouter = (): LateRouter => {
  const held: { asked: readonly string[] } = { asked: [] };
  return {
    replace: (href) => {
      held.asked = [...held.asked, href];
    },
    asked: () => held.asked,
    land: () => {
      const latest = held.asked.at(-1);
      held.asked = [];
      if (latest !== undefined) window.history.replaceState({ landedByRouter: true }, "", latest);
    },
  };
};
