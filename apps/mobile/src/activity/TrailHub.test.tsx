import { it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { activitySummarySchema } from '@deckforge/contracts';
import { TrailSummary, TrailHub } from './TrailHub';
const summary = activitySummarySchema.parse({
  available: false,
  consented: false,
  day: '2026-12-12',
  acceptedSteps: 100,
  trailCreditsGranted: '1',
  dailyAllowance: { cap: 150, earned: '150', remaining: '0' },
  sources: [{ source: 'HEALTHKIT', acceptedRecords: 1, excludedRecords: 2 }],
  reviewRequired: true,
  policy: { version: 'TEST_ONLY', stepsPerCredit: 100, dailyCreditCap: 150 },
});
it('separates local diagnostics, source day and shared grant-day allowance without claiming trust or permission', () => {
  const html = renderToStaticMarkup(
    <TrailSummary summary={summary} jobs={null} />,
  );
  for (const label of [
    'raw diagnostics',
    '100 accepted steps',
    '150 earned from activity and nonwalking quests together',
    '0 remaining',
    'Spending does not restore',
    'trusted activity verifier is not configured',
    'HealthKit: 1 accepted records, 2 excluded',
    'not a list of connected devices',
    'correction needs review',
    'Health or GPS denial does not block ordinary games',
  ])
    expect(html).toContain(label);
});
it('keeps the unconnected hub readable and never estimates an accepted balance', () => {
  const html = renderToStaticMarkup(<TrailHub client={null} />);
  expect(html).toContain('No totals are estimated here.');
  expect(html).toContain('aria-disabled="true"');
  expect(html).not.toContain('150 earned');
});
