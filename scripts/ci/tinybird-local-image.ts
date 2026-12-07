const REFERENCE = /tinybirdco\/tinybird-local[:@]\S+/g;
const PINNED = /^tinybirdco\/tinybird-local@sha256:[a-f0-9]{64}$/;

const referencesIn = (workflow: string): readonly string[] =>
  workflow.match(REFERENCE) ?? [];

export const tinybirdLocalImageProblems = (
  workflows: Readonly<Record<string, string>>
): readonly string[] => {
  const references = Object.entries(workflows).flatMap(([name, workflow]) =>
    referencesIn(workflow).map(reference => ({ name, reference }))
  );
  const unpinned = references.filter(
    ({ reference }) => !PINNED.test(reference)
  );
  const distinct = new Set(
    references
      .map(({ reference }) => reference)
      .filter(reference => PINNED.test(reference))
  );
  return [
    ...(references.length === 0 ? ['no workflow runs Tinybird Local'] : []),
    ...unpinned.map(
      ({ name, reference }) => `${name}: ${reference} is not pinned by digest`
    ),
    ...(distinct.size > 1
      ? [`more than one Tinybird Local image: ${[...distinct].join(', ')}`]
      : []),
  ];
};
