export function advancePress(input: {
  status: string;
  acceptedSteps: number;
  accessibleUnits: number;
  required: number;
  units: number;
  kind: 'ACTIVITY' | 'ACCESSIBLE_QUEST';
}) {
  const { acceptedSteps, accessibleUnits, required, units } = input;
  if (
    input.status !== 'ACTIVE' ||
    ![acceptedSteps, accessibleUnits, required, units].every(
      Number.isSafeInteger,
    ) ||
    acceptedSteps < 0 ||
    accessibleUnits < 0 ||
    required < 1 ||
    units < 1 ||
    acceptedSteps + accessibleUnits >= required
  )
    throw new Error('INVALID_PRESS_PROGRESS');
  const allocated = Math.min(units, required - acceptedSteps - accessibleUnits),
    steps = acceptedSteps + (input.kind === 'ACTIVITY' ? allocated : 0),
    quest =
      accessibleUnits + (input.kind === 'ACCESSIBLE_QUEST' ? allocated : 0);
  return {
    units: allocated,
    acceptedSteps: steps,
    accessibleUnits: quest,
    status:
      steps + quest === required
        ? ('READY_TO_CLAIM' as const)
        : ('ACTIVE' as const),
  };
}
