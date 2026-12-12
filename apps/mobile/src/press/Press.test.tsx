import { it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  pressJobViewSchema,
  ownedScreenViewSchema,
} from '@deckforge/contracts';
import { Press, PressPlaten, PressRecipe } from './Press';
const id = '00000000-0000-4000-8000-000000000001';
const definition = {
  name: 'TEST_ONLY Basic Blue',
  tier: 'BASIC',
  branch: 'BLUE',
  sourceLevel: 1,
  targetLevel: 3,
  requiredSteps: 4000,
  requiredTrailInk: 0,
  creditPrice: 60,
  currency: 'TRAIL_CREDITS',
  consumable: true,
  ruleVersion: 'TEST_ONLY',
  visualThemeId: 'ORIGINAL_PLATEN_V1',
  cancelAfterProgress: 'DISABLED',
};
it('provides a text-complete platen and instant reveal with walking and accessible progress distinguished', () => {
  const job = pressJobViewSchema.parse({
    id,
    cardId: id,
    screenId: id,
    status: 'READY_TO_CLAIM',
    stateVersion: 2,
    acceptedSteps: 3000,
    accessibleUnits: 1000,
    definitionHash: 'a'.repeat(64),
    definition,
    startedAt: '2026-01-01T00:00:00Z',
    activeSince: null,
  });
  const html = renderToStaticMarkup(
    <PressPlaten
      job={job}
      receipt={{
        jobId: id,
        screenId: id,
        cardId: id,
        ownershipEventId: id,
        level: 3,
        cardVersion: 2,
        stateVersion: 3,
        inkConsumed: 0,
      }}
    />,
  );
  for (const label of [
    '3000 accepted walking steps',
    '1000 nonwalking quest units',
    '4000/4000',
    'progressbar',
    'Print confirmed',
    'No second card was created',
    'Cancellation is disabled after progress',
  ])
    expect(html).toContain(label);
});
it('discloses exact earned recipe and preserves the original instance in the preview', () => {
  const screen = ownedScreenViewSchema.parse({
    screenId: id,
    patternId: id,
    status: 'AVAILABLE',
    stateVersion: 1,
    definitionHash: 'a'.repeat(64),
    definition,
    acquiredAt: '2026-01-01T00:00:00Z',
  });
  const html = renderToStaticMarkup(
    <PressRecipe
      screen={screen}
      card={{
        instanceId: id,
        faceId: 'K-H',
        level: 1,
        branch: 'BLUE',
        rarity: 'COMMON',
        stateVersion: 1,
        status: 'OWNED',
        seriesId: id,
        seriesName: 'Original',
        templateVersion: 1,
        favorite: false,
      }}
    />,
  );
  for (const label of [
    '4000',
    '0 Trail Ink',
    'keeps instance',
    '1',
    '3',
    'cancellation disabled',
    'Health/GPS access is optional',
  ])
    expect(html).toContain(label);
});
it('renders an account-free preview without reward or permission claims', () => {
  const html = renderToStaticMarkup(
    <Press client={null} makeId={() => id} onChanged={() => {}} />,
  );
  expect(html).toContain('Preview does not grant progress or cards.');
  expect(html).toContain('No progress is estimated locally.');
  expect(html).not.toContain('Buy TEST_ONLY');
});
