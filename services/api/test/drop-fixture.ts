import { randomUUID } from 'node:crypto';
import type { DropDefinition } from '@deckforge/contracts';
import type { identityFixture } from './auth-fixture';
import { fixtureAdmin } from './admin-fixture';
import { DropCatalogService } from '../src/explore/catalog';
import { hash } from '../src/rooms/shared';
/** Synthetic rights/site attestations only, in the owned disposable test database. Never seed or activate. */
export async function fixtureDrop(
  f: Awaited<ReturnType<typeof identityFixture>>,
  changes: Partial<DropDefinition> = {},
  publish = true,
) {
  const now = Date.now(),
    siteId = randomUUID(),
    logicalId = randomUUID(),
    definition: DropDefinition = {
      category: 'PUBLIC_PARK',
      point: { latitude: 0, longitude: 0 },
      approachRadiusM: 40,
      publicAccess: true,
      safeApproach: true,
      noRoadCrossing: true,
      notSensitive: true,
      noPurchaseRequired: true,
      noBrandAffiliation: true,
      permissionEvidence: 'TEST_ONLY_NOT_A_REAL_SITE',
      accessibility: 'UNKNOWN',
      safetyReviewDueAt: new Date(now + 7200000).toISOString(),
      legal: {
        datasetId: 'TEST_ONLY',
        version: 'TEST_ONLY',
        licenseUrl: 'https://example.invalid/TEST_ONLY',
        attribution: 'TEST_ONLY_NOT_A_REAL_DATASET',
        approvalReference: 'TEST_ONLY_NOT_APPROVAL',
      },
      windows: [
        {
          opensAt: new Date(now - 60000).toISOString(),
          closesAt: new Date(now + 3600000).toISOString(),
        },
      ],
      cooldownSeconds: 3600,
      dailyClaimCap: 2,
      capacity: 2,
      rewardPoolVersion: 'TEST_ONLY_INK_V1',
      pool: [{ weight: 1, reward: { kind: 'TRAIL_INK', units: 1 } }],
      ...changes,
    };
  const editor = await fixtureAdmin(f, ['CONTENT_EDITOR', 'CONTENT_REVIEWER']),
    safety = await fixtureAdmin(f, ['CONTENT_REVIEWER']),
    rights = await fixtureAdmin(f, ['CONTENT_REVIEWER']),
    economy = await fixtureAdmin(f, ['CONTENT_REVIEWER']),
    publisher = await fixtureAdmin(f, ['CONTENT_PUBLISHER']);
  const policy = {
      version: 'TEST_ONLY_DROP_POLICY',
      approvalReference: 'TEST_ONLY_NOT_APPROVAL',
      allowedSiteIds: [siteId],
      datasets: [definition.legal],
    },
    catalog = new DropCatalogService(f.db, policy);
  const command = {
    commandId: randomUUID(),
    reason: 'TEST_ONLY_NOT_APPROVAL',
    siteId,
    logicalId,
    version: 1,
    action: 'DRAFT' as const,
    definition,
  };
  await catalog.command(editor.principal, command);
  async function review() {
    for (const [actor, review] of [
      [safety, 'SAFETY'],
      [rights, 'RIGHTS'],
      [economy, 'ECONOMY'],
    ] as const)
      await catalog.command(actor.principal, {
        commandId: randomUUID(),
        reason: 'TEST_ONLY_NOT_APPROVAL',
        siteId,
        action: 'REVIEW',
        review,
        definitionHash: hash(definition),
        evidence: 'TEST_ONLY_NOT_APPROVAL',
      });
  }
  if (publish) {
    await review();
    await catalog.command(publisher.principal, {
      commandId: randomUUID(),
      reason: 'TEST_ONLY_NOT_APPROVAL',
      siteId,
      action: 'PUBLISH',
      expectedVersion: 1,
    });
  }
  return {
    siteId,
    logicalId,
    definition,
    policy,
    catalog,
    editor,
    safety,
    rights,
    economy,
    publisher,
    command,
    review,
  };
}
