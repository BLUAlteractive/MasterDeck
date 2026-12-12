import { it, expect } from 'vitest';
import { dropDefinitionSchema } from './drops';
const d = {
  category: 'PUBLIC_PARK',
  point: { latitude: 0, longitude: 0 },
  approachRadiusM: 40,
  publicAccess: true,
  safeApproach: true,
  noRoadCrossing: true,
  notSensitive: true,
  noPurchaseRequired: true,
  noBrandAffiliation: true,
  permissionEvidence: 'TEST_ONLY',
  accessibility: 'UNKNOWN',
  safetyReviewDueAt: '2030-01-02T00:00:00Z',
  legal: {
    datasetId: 'TEST_ONLY',
    version: 'TEST_ONLY',
    licenseUrl: 'https://example.invalid/license',
    attribution: 'TEST_ONLY',
    approvalReference: 'TEST_ONLY',
  },
  windows: [
    { opensAt: '2030-01-01T00:00:00Z', closesAt: '2030-01-01T01:00:00Z' },
  ],
  cooldownSeconds: 3600,
  dailyClaimCap: 1,
  capacity: 1,
  rewardPoolVersion: 'TEST_ONLY',
  pool: [{ weight: 1, reward: { kind: 'TRAIL_INK', units: 1 } }],
};
it('rejects sensitive/private/unsafe/purchased/branded drops and undisclosed reward modifiers', () => {
  expect(dropDefinitionSchema.parse(d).category).toBe('PUBLIC_PARK');
  for (const change of [
    { category: 'SCHOOL' },
    { category: 'HEALTHCARE' },
    { category: 'RESIDENTIAL' },
    { publicAccess: false },
    { safeApproach: false },
    { noRoadCrossing: false },
    { notSensitive: false },
    { noPurchaseRequired: false },
    { noBrandAffiliation: false },
    { brandName: 'Sponsor' },
    { paidBoost: 2 },
    { point: { latitude: 91, longitude: 0 } },
    { pool: [{ weight: 1, reward: { kind: 'STORE_GEMS', units: 1 } }] },
    { pool: [{ weight: 0, reward: { kind: 'TRAIL_INK', units: 1 } }] },
  ])
    expect(dropDefinitionSchema.safeParse({ ...d, ...change }).success).toBe(
      false,
    );
});
it('requires bounded nonoverlapping public operating windows inside the safety review and a safe license URL', () => {
  for (const change of [
    {
      windows: [
        { opensAt: '2030-01-02T00:00:00Z', closesAt: '2030-01-03T00:00:00Z' },
      ],
    },
    { windows: [...d.windows, ...d.windows] },
    { windows: [] },
    {
      legal: {
        ...d.legal,
        licenseUrl: 'https://user:secret@example.invalid/license',
      },
    },
  ])
    expect(dropDefinitionSchema.safeParse({ ...d, ...change }).success).toBe(
      false,
    );
});
import { dropClaimSchema } from './drops';
it('accepts only an opaque bound command, never client location, prices, chosen rewards or success flags', () => {
  const id = '00000000-0000-4000-8000-000000000001',
    input = {
      commandId: id,
      siteId: id,
      expectedDefinitionHash: 'a'.repeat(64),
      evidence: 'opaque-provider-evidence',
    };
  expect(dropClaimSchema.parse(input)).toEqual(input);
  for (const extra of [
    { latitude: 0, longitude: 0 },
    { verified: true },
    { reward: { kind: 'TRAIL_INK', units: 1000 } },
    { price: 0 },
    { sourceId: 'client-device' },
  ])
    expect(dropClaimSchema.safeParse({ ...input, ...extra }).success).toBe(
      false,
    );
});
