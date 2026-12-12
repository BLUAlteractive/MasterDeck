import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { identityFixture } from '../test/auth-fixture';
import { fixtureDrop } from '../test/drop-fixture';
import { DropCatalogService } from './explore/catalog';
import { hash } from './rooms/shared';
let f: Awaited<ReturnType<typeof identityFixture>>;
beforeAll(async () => {
  f = await identityFixture();
});
afterAll(async () => {
  await f?.close();
});
it('defaults off, rejects unscoped/unsafe commands and requires separately configured dataset rights before review', async () => {
  const service = new DropCatalogService(f.db);
  expect(await service.list()).toEqual({ available: false, sites: [] });
  expect(await (await f.request('explore/drops/catalog')).json()).toEqual({
    available: false,
    sites: [],
  });
  const x = await fixtureDrop(f, {}, false);
  await expect(
    service.command(f.players[0]!.principal, x.command),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(
    x.catalog.command(x.editor.principal, {
      ...x.command,
      commandId: randomUUID(),
      siteId: randomUUID(),
      definition: { ...x.definition, category: 'SCHOOL' },
    }),
  ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  await expect(
    service.command(x.safety.principal, {
      commandId: randomUUID(),
      reason: 'TEST_ONLY',
      siteId: x.siteId,
      action: 'REVIEW',
      review: 'SAFETY',
      definitionHash: hash(x.definition),
      evidence: 'TEST_ONLY',
    }),
  ).rejects.toMatchObject({ code: 'GEO_RIGHTS_NOT_CONFIGURED' });
  expect(await f.db.dropReview.count({ where: { siteId: x.siteId } })).toBe(0);
});
it('requires three exact-hash independent reviews and a fifth publisher, without granting cards or supplies', async () => {
  const x = await fixtureDrop(f, {}, false),
    review = {
      commandId: randomUUID(),
      reason: 'TEST_ONLY',
      siteId: x.siteId,
      action: 'REVIEW',
      review: 'SAFETY',
      definitionHash: hash(x.definition),
      evidence: 'TEST_ONLY',
    };
  await expect(
    x.catalog.command(x.editor.principal, review),
  ).rejects.toMatchObject({ code: 'INDEPENDENT_DROP_REVIEW_REQUIRED' });
  await expect(
    x.catalog.command(x.safety.principal, {
      ...review,
      definitionHash: 'a'.repeat(64),
    }),
  ).rejects.toMatchObject({ code: 'INDEPENDENT_DROP_REVIEW_REQUIRED' });
  await expect(
    x.catalog.command(x.publisher.principal, {
      commandId: randomUUID(),
      reason: 'TEST_ONLY',
      siteId: x.siteId,
      action: 'PUBLISH',
      expectedVersion: 1,
    }),
  ).rejects.toMatchObject({ code: 'INDEPENDENT_DROP_REVIEW_REQUIRED' });
  await x.review();
  const input = {
    commandId: randomUUID(),
    reason: 'TEST_ONLY',
    siteId: x.siteId,
    action: 'PUBLISH',
    expectedVersion: 1,
  };
  const replies = await Promise.all(
    Array.from({ length: 10 }, () =>
      x.catalog.command(x.publisher.principal, input),
    ),
  );
  for (const reply of replies) expect(reply).toEqual(replies[0]);
  expect((await x.catalog.list()).sites[0]).toMatchObject({
    id: x.siteId,
    activeNow: true,
    category: 'PUBLIC_PARK',
    capacity: 2,
    remainingCapacity: 2,
  });
  expect(
    await f.db.cardInstance.count({ where: { ownerId: x.publisher.userId } }),
  ).toBe(0);
  expect(
    await f.db.supplyEvent.count({ where: { userId: x.publisher.userId } }),
  ).toBe(0);
});
it('discloses exact odds/attribution, rejects rights drift and immutable edits, and retires unsafe admission while retaining history', async () => {
  const x = await fixtureDrop(f, {
      pool: [
        { weight: 2, reward: { kind: 'TRAIL_INK', units: 1 } },
        { weight: 1, reward: { kind: 'TRAIL_INK', units: 2 } },
      ],
    }),
    view = await x.catalog.list();
  expect(view.sites[0]?.odds.map((o) => [o.numerator, o.denominator])).toEqual([
    [2, 3],
    [1, 3],
  ]);
  expect(view.sites[0]?.dataLicense.attribution).toBe(
    x.definition.legal.attribution,
  );
  expect(JSON.stringify(view)).not.toContain('permissionEvidence');
  await expect(
    new DropCatalogService(f.db, {
      ...x.policy,
      datasets: [{ ...x.definition.legal, version: 'UNREVIEWED' }],
    }).list(),
  ).rejects.toMatchObject({ code: 'GEO_RIGHTS_NOT_APPROVED' });
  await expect(
    f.db.dropSite.update({
      where: { id: x.siteId },
      data: { definition: { ...x.definition, dailyClaimCap: 20 } },
    }),
  ).rejects.toThrow();
  const input = {
    commandId: randomUUID(),
    reason: 'TEST_ONLY_SAFETY_DISABLE',
    siteId: x.siteId,
    action: 'RETIRE',
    expectedVersion: 2,
  };
  await Promise.all(
    Array.from({ length: 10 }, () =>
      x.catalog.command(x.publisher.principal, input),
    ),
  );
  expect((await x.catalog.list()).sites).toEqual([]);
  expect(await f.db.dropReview.count({ where: { siteId: x.siteId } })).toBe(3);
  expect(
    (await f.db.dropSite.findUniqueOrThrow({ where: { id: x.siteId } })).status,
  ).toBe('RETIRED');
});
it('allows only one published immutable version per logical site and preserves the retired version', async () => {
  const x = await fixtureDrop(f),
    siteId = randomUUID(),
    command = { ...x.command, siteId, version: 2, commandId: randomUUID() };
  await x.catalog.command(x.editor.principal, command);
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
  const publish = {
    commandId: randomUUID(),
    reason: 'TEST_ONLY',
    siteId,
    action: 'PUBLISH',
    expectedVersion: 1,
  };
  await expect(
    x.catalog.command(x.publisher.principal, publish),
  ).rejects.toMatchObject({ code: 'ACTIVE_DROP_VERSION_EXISTS' });
  await x.catalog.command(x.publisher.principal, {
    commandId: randomUUID(),
    reason: 'TEST_ONLY',
    siteId: x.siteId,
    action: 'RETIRE',
    expectedVersion: 2,
  });
  await x.catalog.command(x.publisher.principal, publish);
  expect(
    (
      await new DropCatalogService(f.db, {
        ...x.policy,
        allowedSiteIds: [siteId],
      }).list()
    ).sites[0]?.version,
  ).toBe(2);
  expect(await f.db.dropSite.count({ where: { logicalId: x.logicalId } })).toBe(
    2,
  );
});
