import { renderToStaticMarkup } from 'react-dom/server';
import { it, expect } from 'vitest';
import { QuestBoard } from './AccessibleQuests';
import type { AccessibleView } from '@deckforge/contracts';
it('offers no-GPS/health alternative without disability disclosure and states the approval gate', () => {
  const html = renderToStaticMarkup(
    <QuestBoard
      view={{ available: false, quests: [] }}
      busy={false}
      onStart={() => {}}
      onClaim={() => {}}
      onCancel={() => {}}
    />,
  );
  expect(html).toContain('No health access, GPS or disability disclosure');
  expect(html).toContain('No step sample is fabricated');
  expect(html).toContain('reviewed equivalent quest plan is not configured');
  expect(html).not.toContain('Opt in to this nonwalking alternative');
});
it('discloses opt-in, exact task/reward, cap and unfinished Press integration', () => {
  const view: AccessibleView = {
    available: true,
    quests: [
      {
        goalId: 'TEST:QUEST',
        definition: {
          id: 'QUEST',
          kind: 'POKER_COMPLETED',
          target: 2,
          badge: 'Quest',
          window: 'DAILY',
          startsAt: '2026-01-01T00:00:00.000Z',
          endsAt: '2030-01-01T00:00:00.000Z',
        },
        trailCredits: '100',
        equivalencePlanId: 'TEST_PLAN',
        pressRecipeId: 'TEST_RECIPE',
        enrollment: null,
      },
    ],
  };
  const html = renderToStaticMarkup(
    <QuestBoard
      view={view}
      busy={false}
      onStart={() => {}}
      onClaim={() => {}}
      onCancel={() => {}}
    />,
  );
  expect(html).toContain('events after enrollment');
  expect(html).toContain('100 earned-only Trail Credits');
  expect(html).toContain('shared daily cap');
  expect(html).toContain('screen and supply requirements still apply');
  expect(html).toContain('Opt in to this nonwalking alternative');
});
it('discloses actual allocated nonwalking units and ink, with a separate original-card claim', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const view: AccessibleView = {
    available: true,
    quests: [
      {
        goalId: 'TEST_ONLY',
        definition: {
          id: 'TEST_ONLY',
          kind: 'POKER_COMPLETED',
          target: 1,
          badge: 'Equivalent print',
          window: 'DAILY',
          startsAt: '2026-01-01T00:00:00Z',
          endsAt: '2030-01-01T00:00:00Z',
        },
        trailCredits: '1',
        equivalencePlanId: 'TEST_ONLY',
        pressRecipeId: id,
        pressUnits: 4000,
        trailInk: 1,
        enrollment: {
          id,
          status: 'COMPLETED',
          paused: false,
          progress: 1,
          expiresAt: '2030-01-01T00:00:00Z',
          receipt: {
            id,
            enrollmentId: id,
            trailCredits: '1',
            transferId: id,
            completedAt: '2026-12-12T00:00:00Z',
            trailInk: 1,
            pressProof: {
              kind: 'ACCESSIBLE_QUEST',
              equivalencePlanId: 'TEST_ONLY',
              recipeId: id,
              status: 'ALLOCATED',
              jobId: id,
              units: 4000,
            },
          },
        },
      },
    ],
  };
  const html = renderToStaticMarkup(
    <QuestBoard
      view={view}
      busy={false}
      onStart={() => {}}
      onClaim={() => {}}
      onCancel={() => {}}
    />,
  );
  for (const label of [
    '4000 nonwalking imprint units allocated',
    'Earned Trail Ink: 1',
    'Claim the ready print separately',
    'before enrolling',
  ])
    expect(html).toContain(label);
  expect(html).not.toContain('awaiting Printing Press integration');
});
