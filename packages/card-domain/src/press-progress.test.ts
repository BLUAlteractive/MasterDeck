import { it, expect } from 'vitest';
import { advancePress } from './press-progress';
it('caps a single selected job at its exact requirement without relabelling accessible units as walking', () => {
  for (let required = 1; required <= 100; required++) {
    const partial = advancePress({
      status: 'ACTIVE',
      acceptedSteps: 0,
      accessibleUnits: 0,
      required,
      units: 1,
      kind: 'ACTIVITY',
    });
    if (required > 1) {
      const done = advancePress({
        status: partial.status,
        acceptedSteps: partial.acceptedSteps,
        accessibleUnits: 0,
        required,
        units: 1000,
        kind: 'ACCESSIBLE_QUEST',
      });
      expect(done).toEqual({
        units: required - 1,
        acceptedSteps: 1,
        accessibleUnits: required - 1,
        status: 'READY_TO_CLAIM',
      });
    }
  }
  for (const status of ['PAUSED', 'READY_TO_CLAIM', 'COMPLETED', 'CANCELLED'])
    expect(() =>
      advancePress({
        status,
        acceptedSteps: 0,
        accessibleUnits: 0,
        required: 2,
        units: 1,
        kind: 'ACTIVITY',
      }),
    ).toThrow();
});
import { transitionCardState } from './lifecycle';
it('permits in-place evolution only from owned state along the fixed branch and rejects terminal levels', () => {
  const state = {
    status: 'OWNED' as const,
    stateVersion: 1,
    lockToken: null,
    lockReason: null,
  };
  expect(
    transitionCardState(state, {
      action: 'PRESS_EVOLVE',
      branch: 'BLUE',
      sourceLevel: 1,
      targetLevel: 3,
    }),
  ).toEqual({ ...state, stateVersion: 2 });
  expect(() =>
    transitionCardState(state, {
      action: 'PRESS_EVOLVE',
      branch: 'RED',
      sourceLevel: 1,
      targetLevel: 3,
    }),
  ).toThrow();
  expect(() =>
    transitionCardState(state, {
      action: 'PRESS_EVOLVE',
      branch: 'BLUE',
      sourceLevel: 5,
      targetLevel: 7,
    }),
  ).toThrow();
});
