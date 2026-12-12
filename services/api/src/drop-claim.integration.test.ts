import { beforeAll, afterAll, it, expect, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import type { DropDefinition } from '@deckforge/contracts';
import { dropClaimReceiptSchema } from '@deckforge/contracts';
import { identityFixture } from '../test/auth-fixture';
import { fixtureDrop } from '../test/drop-fixture';
import { fixturePack } from '../test/pack-fixture';
import { PrivacyService, type PrivacyConfig } from './privacy/service';
import { DropClaimService, type DropClaimConfig } from './explore/claims';
import { DropCatalogService } from './explore/catalog';
import { changeTrailInk } from './packs/supplies';
import { createApp } from './app';
import { hash } from './rooms/shared';
let f: Awaited<ReturnType<typeof identityFixture>>, privacy: PrivacyService;
const proofs = new Map<string, unknown>(),
  privacyConfig: PrivacyConfig = {
    policyVersion: 'TEST_ONLY_DROP_PRIVACY',
    policyUrl: 'https://example.invalid/privacy',
    approvalReference: 'TEST_ONLY_NOT_APPROVAL',
    retentionApprovalReference: 'TEST_ONLY_RETENTION',
    analyticsRetentionDays: 30,
    identityHashKey: randomBytes(32),
    provider: null,
  };
const config: DropClaimConfig = {
  policy: {
    version: 'TEST_ONLY_DROP_CLAIMS',
    approvalReference: 'TEST_ONLY_NOT_APPROVAL',
    privacyVersion: privacyConfig.policyVersion,
    maxProofAgeMs: 15000,
    maxAccuracyM: 20,
    maxChecksPerMinute: 30,
    maxClaimsPerSourcePerDay: 10,
    requirePermanent: true,
  },
  verifierId: 'TEST_ONLY_NOT_A_PROVIDER',
  verifier: { verify: vi.fn(async (evidence) => proofs.get(evidence)) },
  encryptionKey: randomBytes(32),
  keyVersion: 'TEST_ONLY_DROP_KEY',
};
beforeAll(async () => {
  f = await identityFixture(null, null, null, { privacy: privacyConfig });
  privacy = new PrivacyService(f.auth, privacyConfig);
});
afterAll(async () => {
  await f?.close();
});
async function actor(consent = true) {
  const p = await f.actor(false);
  if (consent)
    await privacy.consent(p.principal, {
      commandId: randomUUID(),
      purpose: 'FOREGROUND_LOCATION',
      enabled: true,
      policyVersion: privacyConfig.policyVersion,
    });
  return p;
}
type Actor = Awaited<ReturnType<typeof actor>>;
type Site = Awaited<ReturnType<typeof fixtureDrop>>;
function input(p: Actor, x: Site, changes: Record<string, unknown> = {}) {
  const evidence = randomUUID(),
    proof = {
      issuer: config.verifierId,
      proofId: randomUUID(),
      sourceId: randomUUID(),
      userId: p.userId,
      siteId: x.siteId,
      definitionHash: hash(x.definition),
      capturedAt: new Date().toISOString(),
      latitude: 0.000012345678,
      longitude: 0,
      accuracyM: 10,
      foreground: true,
      mocked: false,
      ...changes,
    };
  proofs.set(evidence, proof);
  return {
    command: {
      commandId: randomUUID(),
      siteId: x.siteId,
      expectedDefinitionHash: hash(x.definition),
      evidence,
    },
    proof,
  };
}
it('claims once over HTTP under ten retries, replays RNG, fences new cooldown attempts and exposes only owner receipts after disable', async () => {
  const x = await fixtureDrop(f),
    p = await actor(),
    { command, proof } = input(p, x),
    service = new DropClaimService(x.catalog, config),
    app = await createApp([], f.auth, f.db, null, null, null, {
      dropPolicy: x.policy,
      dropClaims: config,
    });
  await app.listen(0, '127.0.0.1');
  try {
    const replies = await Promise.all(
      Array.from({ length: 10 }, async () => {
        const response = await fetch(
          (await app.getUrl()) + '/v1/explore/drops/claim',
          {
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + p.bearer,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(command),
          },
        );
        expect(response.status).toBe(200);
        return dropClaimReceiptSchema.parse(await response.json());
      }),
    );
    for (const r of replies) expect(r).toEqual(replies[0]);
    const receipt = replies[0]!;
    expect(receipt.reward).toEqual({ kind: 'TRAIL_INK', units: 1 });
    expect(await service.replay(receipt.claimId)).toEqual({ matches: true });
    expect(await f.db.dropClaim.count({ where: { userId: p.userId } })).toBe(1);
    expect((await x.catalog.list()).sites[0]?.remainingCapacity).toBe(1);
    await expect(
      service.claim(p.principal, { ...command, commandId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'DROP_PROOF_REPLAY' });
    await expect(
      service.claim(p.principal, input(p, x).command),
    ).rejects.toMatchObject({ code: 'DROP_COOLDOWN' });
    const stored = await f.db.dropClaim.findUniqueOrThrow({
      where: { id: receipt.claimId },
    });
    for (const secret of [
      command.evidence,
      proof.sourceId,
      proof.proofId,
      String(proof.latitude),
    ])
      expect(JSON.stringify(stored)).not.toContain(secret);
    for (const key of ['latitude', 'longitude', 'capturedAt', 'accuracyM'])
      expect(stored).not.toHaveProperty(key);
    await expect(
      f.db.dropClaim.update({
        where: { id: receipt.claimId },
        data: { draw: 1 },
      }),
    ).rejects.toThrow();
    await x.catalog.command(x.publisher.principal, {
      commandId: randomUUID(),
      reason: 'TEST_ONLY_DISABLE',
      siteId: x.siteId,
      action: 'RETIRE',
      expectedVersion: 2,
    });
    const off = new DropClaimService(x.catalog, null);
    expect(await off.claim(p.principal, command)).toEqual(receipt);
    expect((await off.history(p.principal, {})).items).toEqual([receipt]);
    const outsider = await actor(false);
    await expect(
      off.history(outsider.principal, { cursor: receipt.claimId }),
    ).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
    const exported = await privacy.export(p.principal, {
      resource: 'DROP_CLAIMS',
    });
    expect(exported.items).toHaveLength(1);
    expect(JSON.stringify(exported)).not.toContain('rngBox');
    expect(JSON.stringify(exported)).not.toContain('sourceKey');
  } finally {
    await app.close();
  }
}, 30000);
it('serializes the last capacity slot across owners and rolls back supply changes missing authoritative claim provenance', async () => {
  const x = await fixtureDrop(f, { capacity: 1 }),
    a = await actor(),
    b = await actor(),
    service = new DropClaimService(x.catalog, config),
    results = await Promise.allSettled([
      service.claim(a.principal, input(a, x).command),
      service.claim(b.principal, input(b, x).command),
    ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(
    results.filter((r) => r.status === 'rejected').map((r) => r.reason.code),
  ).toEqual(['DROP_CAPACITY']);
  expect(
    (await f.db.dropStock.findUniqueOrThrow({ where: { siteId: x.siteId } }))
      .issued,
  ).toBe(1);
  expect(await f.db.dropClaim.count({ where: { siteId: x.siteId } })).toBe(1);
  expect((await x.catalog.list()).sites[0]?.remainingCapacity).toBe(0);
  const outsider = await actor(false);
  await expect(
    f.db.$transaction((tx) =>
      changeTrailInk(tx, {
        userId: outsider.userId,
        delta: 1,
        reason: 'TRAIL_REWARD',
        sourceKey: 'drop:' + randomUUID() + ':ink',
      }),
    ),
  ).rejects.toThrow();
  expect(
    await f.db.supplyEvent.count({ where: { userId: outsider.userId } }),
  ).toBe(0);
}, 30000);
it('rejects raw/native spoof flags, stale/future/outside/inaccurate/nonforeground proofs and cross-owner/site binding without any reward', async () => {
  const x = await fixtureDrop(f),
    p = await actor(),
    service = new DropClaimService(x.catalog, config);
  await expect(
    service.claim(p.principal, {
      ...input(p, x).command,
      latitude: 0,
      verified: true,
    }),
  ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  for (const changes of [
    { capturedAt: new Date(Date.now() - 60000).toISOString() },
    { capturedAt: new Date(Date.now() + 60000).toISOString() },
    { mocked: true },
    { foreground: false },
    { accuracyM: 100 },
    { latitude: 1 },
    { userId: randomUUID() },
    { siteId: randomUUID() },
    { definitionHash: 'a'.repeat(64) },
    { issuer: 'UNTRUSTED_CLIENT' },
  ])
    await expect(
      service.claim(p.principal, input(p, x, changes).command),
    ).rejects.toThrow();
  await expect(
    service.claim(p.principal, {
      ...input(p, x).command,
      evidence: JSON.stringify({
        latitude: 0,
        longitude: 0,
        mocked: false,
        foreground: true,
      }),
    }),
  ).rejects.toMatchObject({ code: 'UNVERIFIED_DROP_PROOF' });
  expect(await f.db.dropClaim.count({ where: { userId: p.userId } })).toBe(0);
  expect(await f.db.supplyEvent.count({ where: { userId: p.userId } })).toBe(0);
  expect(await f.db.activitySource.count({ where: { userId: p.userId } })).toBe(
    0,
  );
}, 30000);
it('checks withdrawal again after external verification and prevents pre-opt-in proof reuse after re-enabling', async () => {
  const x = await fixtureDrop(f),
    p = await actor(),
    { command, proof } = input(p, x);
  let resolve!: (v: unknown) => void, started!: () => void;
  const ready = new Promise<void>((r) => {
      started = r;
    }),
    service = new DropClaimService(x.catalog, {
      ...config,
      verifier: {
        async verify() {
          started();
          return new Promise((r) => {
            resolve = r;
          });
        },
      },
    });
  const outcome = expect(
    service.claim(p.principal, command),
  ).rejects.toMatchObject({ code: 'LOCATION_CONSENT_REQUIRED' });
  await ready;
  await privacy.consent(p.principal, {
    commandId: randomUUID(),
    purpose: 'FOREGROUND_LOCATION',
    enabled: false,
  });
  resolve(proof);
  await outcome;
  await privacy.consent(p.principal, {
    commandId: randomUUID(),
    purpose: 'FOREGROUND_LOCATION',
    enabled: true,
    policyVersion: privacyConfig.policyVersion,
  });
  await expect(
    new DropClaimService(x.catalog, config).claim(p.principal, command),
  ).rejects.toMatchObject({ code: 'DROP_PROOF_PREDATES_CONSENT' });
  expect(await f.db.dropClaim.count({ where: { userId: p.userId } })).toBe(0);
}, 30000);
it('enforces a durable source daily cap across owners and cooldown across reviewed site versions', async () => {
  const x = await fixtureDrop(f, { capacity: 10 }),
    a = await actor(),
    b = await actor(),
    sharedSource = randomUUID(),
    service = new DropClaimService(x.catalog, {
      ...config,
      policy: { ...config.policy, maxClaimsPerSourcePerDay: 1 },
    });
  await service.claim(
    a.principal,
    input(a, x, { sourceId: sharedSource }).command,
  );
  await expect(
    service.claim(b.principal, input(b, x, { sourceId: sharedSource }).command),
  ).rejects.toMatchObject({ code: 'DROP_SOURCE_CAP' });
  const siteId = randomUUID();
  await x.catalog.command(x.editor.principal, {
    ...x.command,
    siteId,
    commandId: randomUUID(),
    version: 2,
  });
  for (const [actor, review] of [
    [x.safety, 'SAFETY'],
    [x.rights, 'RIGHTS'],
    [x.economy, 'ECONOMY'],
  ] as const)
    await x.catalog.command(actor.principal, {
      commandId: randomUUID(),
      reason: 'TEST_ONLY',
      siteId,
      action: 'REVIEW',
      review,
      definitionHash: hash(x.definition),
      evidence: 'TEST_ONLY',
    });
  await x.catalog.command(x.publisher.principal, {
    commandId: randomUUID(),
    reason: 'TEST_ONLY',
    siteId: x.siteId,
    action: 'RETIRE',
    expectedVersion: 2,
  });
  await x.catalog.command(x.publisher.principal, {
    commandId: randomUUID(),
    reason: 'TEST_ONLY',
    siteId,
    action: 'PUBLISH',
    expectedVersion: 1,
  });
  const updated = { ...x, siteId },
    next = new DropClaimService(
      new DropCatalogService(f.db, { ...x.policy, allowedSiteIds: [siteId] }),
      config,
    );
  await expect(
    next.claim(a.principal, input(a, updated).command),
  ).rejects.toMatchObject({ code: 'DROP_COOLDOWN' });
}, 30000);
it('grants exactly one original published card with immutable nearby-drop origin and rejects admission retired during verification', async () => {
  const pack = await fixturePack(f, { cardOnly: true });
  try {
    const pool: DropDefinition['pool'] = [
        {
          weight: 1,
          reward: {
            kind: 'CARD',
            templateId: pack.templates[0]!.id,
            branch: 'BLUE',
          },
        },
      ],
      x = await fixtureDrop(f, { pool }),
      p = await actor(),
      service = new DropClaimService(x.catalog, config),
      command = input(p, x).command;
    const receipts = await Promise.all(
      Array.from({ length: 10 }, () => service.claim(p.principal, command)),
    );
    for (const r of receipts) expect(r).toEqual(receipts[0]);
    const r = receipts[0]!;
    expect(r.reward.kind).toBe('CARD');
    if (r.reward.kind !== 'CARD') throw new Error('TEST_CARD_REQUIRED');
    const card = await f.db.cardInstance.findUniqueOrThrow({
        where: { id: r.reward.instanceId },
      }),
      event = await f.db.ownershipEvent.findUniqueOrThrow({
        where: { id: card.originEventId! },
      });
    expect(event).toMatchObject({
      action: 'GRANT',
      reason: 'NEARBY_DROP',
      sourceKey: 'drop:' + r.claimId + ':card',
    });
    expect(
      await f.db.cardInstance.count({ where: { ownerId: p.userId } }),
    ).toBe(1);
    const other = await actor(),
      candidate = input(other, x);
    let resolve!: (v: unknown) => void, started!: () => void;
    const ready = new Promise<void>((r) => {
        started = r;
      }),
      delayed = new DropClaimService(x.catalog, {
        ...config,
        verifier: {
          async verify() {
            started();
            return new Promise((r) => {
              resolve = r;
            });
          },
        },
      });
    const outcome = expect(
      delayed.claim(other.principal, candidate.command),
    ).rejects.toMatchObject({ code: 'DROP_UNAVAILABLE' });
    await ready;
    await x.catalog.command(x.publisher.principal, {
      commandId: randomUUID(),
      reason: 'TEST_ONLY_SAFETY_DISABLE',
      siteId: x.siteId,
      action: 'RETIRE',
      expectedVersion: 2,
    });
    resolve(candidate.proof);
    await outcome;
    expect(
      await f.db.cardInstance.count({ where: { ownerId: other.userId } }),
    ).toBe(0);
  } finally {
    await f.db.cardSeries.updateMany({
      where: { id: pack.seriesId },
      data: { status: 'RETIRED' },
    });
  }
}, 30000);
