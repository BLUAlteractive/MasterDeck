import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID, randomBytes } from 'node:crypto';
import { writeCardTransition } from '@deckforge/database';
import type {
  AccessiblePolicy,
  ScreenPatternDefinition,
} from '@deckforge/contracts';
import { identityFixture } from '../test/auth-fixture';
import { fixturePress, testPressPolicy } from '../test/press-fixture';
import { testScreenDefinition } from '../test/screen-fixture';
import { fullHouseFixture } from '../test/progress-fixture';
import { PressProgressService } from './press/progress';
import { PressClaimService } from './press/claim';
import { ActivityService, type ActivityConfig } from './activity/service';
import { PrivacyService, type PrivacyConfig } from './privacy/service';
import { AccessibleQuestService } from './accessibility';
import { ProgressionService } from './progression';
import { hash, json } from './rooms/shared';
let f: Awaited<ReturnType<typeof identityFixture>>,
  progress: PressProgressService,
  activity: ActivityService,
  privacy: PrivacyService,
  claim: PressClaimService;
const proofs = new Map<string, unknown>();
const config: ActivityConfig = {
  policy: {
    version: 'TEST_ONLY_PRESS_ACTIVITY',
    approvalReference: 'TEST_ONLY_NOT_APPROVAL',
    stepsPerCredit: 1,
    dailyCreditCap: 1,
    maxStepsPerMinute: 300,
    maxDailySteps: 100000,
    lookbackHours: 24,
    retentionHours: 48,
  },
  verifier: {
    async verify(evidence) {
      if (!proofs.has(evidence)) throw new Error('TEST_ONLY_UNVERIFIED');
      return proofs.get(evidence);
    },
  },
};
const privacyConfig: PrivacyConfig = {
  policyVersion: 'TEST_ONLY_PRESS_PRIVACY',
  policyUrl: 'https://example.invalid/privacy',
  approvalReference: 'TEST_ONLY_NOT_APPROVAL',
  retentionApprovalReference: 'TEST_ONLY_RETENTION',
  analyticsRetentionDays: 30,
  identityHashKey: randomBytes(32),
  provider: null,
};
beforeAll(async () => {
  f = await identityFixture(null, null, null, {
    activity: config,
    privacy: privacyConfig,
    pressPolicy: testPressPolicy,
  });
  progress = new PressProgressService(f.db, testPressPolicy);
  activity = new ActivityService(f.db, {
    ...config,
    allocatePress: (tx, userId, records, batchId) =>
      progress.activity(tx, userId, records, batchId),
  });
  privacy = new PrivacyService(f.auth, privacyConfig);
  claim = new PressClaimService(f.db);
});
afterAll(async () => {
  await f?.close();
});
type X = Awaited<ReturnType<typeof fixturePress>>;
function evidence(
  userId: string,
  records: {
    source: 'HEALTHKIT';
    recordId: string;
    revision: number;
    start: string;
    end: string;
    steps: number;
    manual: boolean;
    deleted: boolean;
  }[],
) {
  const key = randomUUID();
  proofs.set(key, { userId, proofId: randomUUID(), records });
  return { commandId: randomUUID(), evidence: key };
}
async function source(x: X) {
  // Real server start/resume times, then bounded elapsed wall time: never backdate a job or fake its clock.
  await new Promise((r) => setTimeout(r, 1300));
  const job = (await x.service.view(x.p.principal)).active!;
  let end = Date.now() - 30,
    start = Math.max(
      end - 900,
      new Date(job.activeSince ?? job.startedAt).getTime() + 1,
      new Date(end).setUTCHours(0, 0, 0, 0),
    );
  if (end - start < 500) {
    await new Promise((r) => setTimeout(r, 650));
    end = Date.now() - 30;
    start = end - 600;
  }
  return {
    source: 'HEALTHKIT' as const,
    recordId: randomUUID(),
    revision: 1,
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
    steps: 2,
    manual: false,
    deleted: false,
  };
}
async function setup(
  recipe: ScreenPatternDefinition = {
    ...testScreenDefinition,
    requiredSteps: 2,
  },
  level = 1,
) {
  const x = await fixturePress(f, level, 'BLUE', recipe);
  await privacy.consent(x.p.principal, {
    commandId: randomUUID(),
    purpose: 'ACTIVITY_UPLOAD',
    enabled: true,
    policyVersion: privacyConfig.policyVersion,
  });
  const started = await x.service.start(x.p.principal, x.input);
  return { ...x, started };
}
async function quest(x: X, pressUnits?: number, trailInk?: number) {
  const goalId = 'PRESS_QUEST_TEST:' + randomUUID(),
    eligibility = {
      requirePermanent: false,
      minimumOpponents: 1,
      minimumPlayerCommands: 1,
    },
    policy: AccessiblePolicy = {
      ...eligibility,
      version: 'TEST_ONLY_EQUIVALENCE',
      approvalReference: 'TEST_ONLY_NOT_APPROVAL',
      maxTrailPerDay: 1000000,
      goals: [
        {
          goalId,
          equivalencePlanId: 'TEST_ONLY_MATCHED_BENEFIT',
          trailCredits: 1,
          pressRecipeId: x.pattern.patternId,
          ...(pressUnits ? { pressUnits } : {}),
          ...(trailInk ? { trailInk } : {}),
        },
      ],
    },
    goal = {
      id: 'PRESS_QUEST',
      kind: 'POKER_COMPLETED',
      target: 1,
      badge: 'Test equivalent quest',
      window: 'WEEKLY',
      startsAt: '2020-01-01T00:00:00.000Z',
      endsAt: '2040-01-01T00:00:00.000Z',
    };
  await f.db.progressGoal.create({
    data: { id: goalId, definition: json(goal), policyHash: hash(policy) },
  });
  const service = new AccessibleQuestService(f.db, policy, progress),
    { enrollmentId } = await service.start(x.p.principal, {
      goalId,
      commandId: randomUUID(),
    });
  await new ProgressionService(f.db, {
    ...eligibility,
    version: 'TEST_ONLY_FACTS',
    approvalReference: 'TEST_ONLY',
    goals: [],
  }).ingest(
    'POKER',
    await fullHouseFixture(f.db, [x.p.userId, f.players[0]!.userId]),
  );
  const input = { enrollmentId, commandId: randomUUID() },
    replies = await Promise.all(
      Array.from({ length: 10 }, () => service.claim(x.p.principal, input)),
    );
  for (const r of replies) expect(r).toEqual(replies[0]);
  return { receipt: replies[0]!, service, input };
}
it('allocates one real job from 100 repeated canonical imports at the shared credit cap and claims the original UUID once after a game unlock', async () => {
  const x = await setup(),
    record = await source(x),
    body = evidence(x.p.userId, [record]),
    results = await Promise.all(
      Array.from({ length: 100 }, () => activity.ingest(x.p.principal, body)),
    );
  for (const r of results) expect(r).toEqual(results[0]);
  expect(results[0]).toMatchObject({
    acceptedSteps: 2,
    trailCreditsGranted: '0',
  });
  expect((await x.service.view(x.p.principal)).active).toMatchObject({
    status: 'READY_TO_CLAIM',
    acceptedSteps: 2,
    accessibleUnits: 0,
    stateVersion: 2,
  });
  expect(
    await f.db.pressProgress.count({ where: { userId: x.p.userId } }),
  ).toBe(1);
  expect(
    await f.db.activityAllocation.count({
      where: { userId: x.p.userId, channel: 'PRESS_STEPS' },
    }),
  ).toBe(1);
  const token = randomUUID();
  await f.db.$transaction((tx) =>
    writeCardTransition(tx, {
      instanceId: x.card.id,
      ownerId: x.p.userId,
      expectedVersion: 1,
      command: { action: 'LOCK', lockToken: token, lockReason: 'TEST_MATCH' },
      operatorId: 'test.press-game',
      sourceKey: randomUUID(),
      reason: 'TEST_ONLY',
    }),
  );
  const input = {
    commandId: randomUUID(),
    jobId: x.started.jobId,
    expectedVersion: 2,
  };
  await expect(claim.claim(x.p.principal, input)).rejects.toMatchObject({
    code: 'CARD_GAME_LOCKED',
  });
  expect(
    (
      await f.db.ownedScreen.findUniqueOrThrow({
        where: { id: x.input.screenId },
      })
    ).status,
  ).toBe('ASSIGNED');
  expect(
    (await f.request('press/jobs/claim', x.p.bearer, { ...input, level: 5 }))
      .status,
  ).toBe(400);
  await f.db.$transaction((tx) =>
    writeCardTransition(tx, {
      instanceId: x.card.id,
      ownerId: x.p.userId,
      expectedVersion: 2,
      command: { action: 'UNLOCK', lockToken: token },
      operatorId: 'test.press-game',
      sourceKey: randomUUID(),
      reason: 'TEST_ONLY',
    }),
  );
  const claims = await Promise.all(
    Array.from({ length: 10 }, () => claim.claim(x.p.principal, input)),
  );
  for (const r of claims) expect(r).toEqual(claims[0]);
  expect(claims[0]).toMatchObject({
    cardId: x.card.id,
    level: 3,
    cardVersion: 4,
    inkConsumed: 0,
  });
  expect(
    await f.db.cardInstance.findUniqueOrThrow({ where: { id: x.card.id } }),
  ).toMatchObject({
    originEventId: x.card.originEventId,
    templateId: x.card.templateId,
    rarity: 'COMMON',
    branch: 'BLUE',
    level: 3,
  });
  expect(
    await f.db.cardInstance.count({ where: { ownerId: x.p.userId } }),
  ).toBe(1);
  expect(await f.db.pressClaim.count({ where: { userId: x.p.userId } })).toBe(
    1,
  );
  expect(
    await f.db.ownershipEvent.count({
      where: { instanceId: x.card.id, action: 'PRESS_EVOLVE' },
    }),
  ).toBe(1);
  expect(
    await claim.claim(x.p.principal, { ...input, commandId: randomUUID() }),
  ).toEqual(claims[0]);
  expect(
    await activity.ingest(x.p.principal, evidence(x.p.userId, [record])),
  ).toMatchObject({ acceptedSteps: 0, duplicates: 1 });
  expect(
    (
      await f.db.ownedScreen.findUniqueOrThrow({
        where: { id: x.input.screenId },
      })
    ).status,
  ).toBe('CONSUMED');
}, 30000);
it('completes a Master print from a real equivalent quest and earned ink without activity/location permission or fabricated steps', async () => {
  const x = await fixturePress(f, 3, 'BLUE', {
    ...testScreenDefinition,
    tier: 'MASTER',
    sourceLevel: 3,
    targetLevel: 5,
    requiredSteps: 2,
    requiredTrailInk: 1,
  });
  const started = await x.service.start(x.p.principal, x.input),
    q = await quest(x, 2, 1);
  expect(q.receipt).toMatchObject({
    trailInk: 1,
    pressProof: { status: 'ALLOCATED', jobId: started.jobId, units: 2 },
  });
  expect((await x.service.view(x.p.principal)).active).toMatchObject({
    acceptedSteps: 0,
    accessibleUnits: 2,
    status: 'READY_TO_CLAIM',
  });
  const result = await claim.claim(x.p.principal, {
    commandId: randomUUID(),
    jobId: started.jobId,
    expectedVersion: 2,
  });
  expect(result).toMatchObject({ cardId: x.card.id, level: 5, inkConsumed: 1 });
  expect(
    (
      await f.db.supplyBalance.findUniqueOrThrow({
        where: { userId_kind: { userId: x.p.userId, kind: 'TRAIL_INK' } },
      })
    ).units,
  ).toBe(0);
  expect(await f.db.supplyEvent.count({ where: { userId: x.p.userId } })).toBe(
    2,
  );
  expect(
    await q.service.claim(x.p.principal, {
      ...q.input,
      commandId: randomUUID(),
    }),
  ).toEqual(q.receipt);
  expect(await f.db.supplyEvent.count({ where: { userId: x.p.userId } })).toBe(
    2,
  );
  expect(
    await f.db.activitySource.count({ where: { userId: x.p.userId } }),
  ).toBe(0);
}, 30000);
it('excludes paused samples and replay after resume, rejects post-progress cancellation and freezes a corrected ready job before deletion cleanup', async () => {
  const x = await setup({ ...testScreenDefinition, requiredSteps: 4 }),
    first = await source(x);
  await activity.ingest(x.p.principal, evidence(x.p.userId, [first]));
  await expect(
    x.service.command(x.p.principal, {
      commandId: randomUUID(),
      jobId: x.started.jobId,
      expectedVersion: 2,
      action: 'CANCEL',
    }),
  ).rejects.toMatchObject({ code: 'INVALID_PRESS_TRANSITION' });
  await x.service.command(x.p.principal, {
    commandId: randomUUID(),
    jobId: x.started.jobId,
    expectedVersion: 2,
    action: 'PAUSE',
  });
  const pausedRecord = await source(x);
  await activity.ingest(x.p.principal, evidence(x.p.userId, [pausedRecord]));
  expect((await x.service.view(x.p.principal)).active?.acceptedSteps).toBe(2);
  await x.service.command(x.p.principal, {
    commandId: randomUUID(),
    jobId: x.started.jobId,
    expectedVersion: 3,
    action: 'RESUME',
  });
  await activity.ingest(x.p.principal, evidence(x.p.userId, [pausedRecord]));
  expect((await x.service.view(x.p.principal)).active?.acceptedSteps).toBe(2);
  await activity.ingest(x.p.principal, evidence(x.p.userId, [await source(x)]));
  const corrected = { ...first, revision: 2, steps: 1 };
  expect(
    await activity.ingest(x.p.principal, evidence(x.p.userId, [corrected])),
  ).toMatchObject({ reviewRequired: true });
  await expect(
    claim.claim(x.p.principal, {
      commandId: randomUUID(),
      jobId: x.started.jobId,
      expectedVersion: 5,
    }),
  ).rejects.toMatchObject({ code: 'ACTIVITY_REVIEW_REQUIRED' });
  await f.auth.requestDeletion(x.p.principal);
  expect(
    (await f.db.pressJob.findUniqueOrThrow({ where: { id: x.started.jobId } }))
      .status,
  ).toBe('REVOKED');
  expect(
    (await f.db.cardInstance.findUniqueOrThrow({ where: { id: x.card.id } }))
      .level,
  ).toBe(1);
}, 30000);
it('leaves a ready card/screen untouched when required ink is missing', async () => {
  const x = await setup(
    {
      ...testScreenDefinition,
      tier: 'MASTER',
      sourceLevel: 3,
      targetLevel: 5,
      requiredSteps: 2,
      requiredTrailInk: 1,
    },
    3,
  );
  await activity.ingest(x.p.principal, evidence(x.p.userId, [await source(x)]));
  await expect(
    claim.claim(x.p.principal, {
      commandId: randomUUID(),
      jobId: x.started.jobId,
      expectedVersion: 2,
    }),
  ).rejects.toMatchObject({ code: 'INSUFFICIENT_TRAIL_INK' });
  expect(
    (await f.db.cardInstance.findUniqueOrThrow({ where: { id: x.card.id } }))
      .level,
  ).toBe(3);
  expect(
    (
      await f.db.ownedScreen.findUniqueOrThrow({
        where: { id: x.input.screenId },
      })
    ).status,
  ).toBe('ASSIGNED');
  expect(await f.db.pressClaim.count({ where: { userId: x.p.userId } })).toBe(
    0,
  );
}, 30000);
