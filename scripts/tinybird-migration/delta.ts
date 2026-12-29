export type Keyed = { readonly key: string };

export const missingFrom = <Row extends Keyed>({
  live,
  keptKeys,
}: {
  readonly live: readonly Row[];
  readonly keptKeys: readonly string[];
}): readonly Row[] => {
  const budget = keptKeys.reduce(
    (counts, key) => new Map(counts).set(key, (counts.get(key) ?? 0) + 1),
    new Map<string, number>()
  );
  const { missing } = live.reduce(
    (state, row) => {
      const left = state.budget.get(row.key) ?? 0;
      return left > 0
        ? {
            budget: new Map(state.budget).set(row.key, left - 1),
            missing: state.missing,
          }
        : { budget: state.budget, missing: [...state.missing, row] };
    },
    { budget, missing: [] as readonly Row[] }
  );
  return missing;
};
