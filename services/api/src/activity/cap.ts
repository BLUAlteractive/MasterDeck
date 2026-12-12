/** Both configured earning paths share one reviewed daily allowance. Never select a larger cap silently. */
export function sharedTrailCreditCap(
  activity: number | null,
  quests: number | null,
) {
  for (const cap of [activity, quests])
    if (
      cap !== null &&
      (!Number.isSafeInteger(cap) || cap < 1 || cap > 1000000)
    )
      throw new Error('INVALID_TRAIL_CREDIT_CAP');
  if (activity !== null && quests !== null && activity !== quests)
    throw new Error('SHARED_TRAIL_CREDIT_CAP_MISMATCH');
  return activity ?? quests;
}
