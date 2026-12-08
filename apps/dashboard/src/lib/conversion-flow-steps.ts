const MARKER_NAMES: Readonly<Record<string, string>> = {
  "(entry)": "Entry",
  "(earlier)": "Earlier pages",
  "(other)": "Other pages",
};

export const GOAL_STEP = "(goal)";

/** What a step of the API's conversion flows is called on screen: its page, or words for the API's markers. */
export const flowStepName = (step: string, goalName: string): string => (step === GOAL_STEP ? goalName : (MARKER_NAMES[step] ?? step));

/** Whether a step is the goal, a page, or one of the API's markers, to tell them apart on screen. */
export const flowStepKind = (step: string): "goal" | "marker" | "page" => {
  if (step === GOAL_STEP) return "goal";
  return step in MARKER_NAMES ? "marker" : "page";
};

const ELLIPSIS = "…";

/** A name cut to at most `length` characters, keeping its start and its end around an ellipsis. */
export const abbreviateStep = (name: string, length: number): string => {
  const characters = Array.from(name);
  if (characters.length <= length) return name;
  const kept = length - 1;
  const head = Math.ceil(kept / 2);
  return [...characters.slice(0, head), ELLIPSIS, ...characters.slice(characters.length - (kept - head))].join("");
};
