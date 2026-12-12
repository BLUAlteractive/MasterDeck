export function dropWindowOpen(
  definition: {
    windows: readonly { opensAt: string; closesAt: string }[];
    safetyReviewDueAt: string;
  },
  now: number,
) {
  return (
    Number.isFinite(now) &&
    now < Date.parse(definition.safetyReviewDueAt) &&
    definition.windows.some(
      (w) => now >= Date.parse(w.opensAt) && now < Date.parse(w.closesAt),
    )
  );
}
