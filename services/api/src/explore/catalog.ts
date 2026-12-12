import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@deckforge/database';
import {
  dropAdminSchema,
  dropDefinitionSchema,
  dropPolicySchema,
  dropSiteViewSchema,
  dropCatalogSchema,
  type DropPolicy,
} from '@deckforge/contracts';
import type { AuthService, Principal } from '../auth/service';
import { ApiFailure } from '../auth/errors';
import {
  adminAccess,
  adminPrior,
  adminRecord,
  type Capability,
} from '../admin/access';
import { hash, json } from '../rooms/shared';
import { dropWindowOpen } from '@deckforge/card-domain';
import { validateEarnedPool } from '../packs/catalog';
import type { DropDefinition } from '@deckforge/contracts';
export class DropCatalogService {
  constructor(
    readonly db: PrismaClient,
    readonly policy: DropPolicy | null = null,
  ) {
    if (policy) dropPolicySchema.parse(policy);
  }
  async validate(
    tx: Parameters<typeof validateEarnedPool>[0],
    definition: DropDefinition,
  ) {
    if (!this.policy) throw new ApiFailure('GEO_RIGHTS_NOT_CONFIGURED', 503);
    if (!this.policy.datasets.some((d) => hash(d) === hash(definition.legal)))
      throw new ApiFailure('GEO_RIGHTS_NOT_APPROVED', 409);
    await validateEarnedPool(tx, definition.pool);
  }
  async command(p: Principal, body: unknown) {
    const parsed = dropAdminSchema.safeParse(body);
    if (!parsed.success) throw new ApiFailure('INVALID_REQUEST', 400);
    const input = parsed.data;
    const capability: Capability =
      input.action === 'DRAFT'
        ? 'CONTENT_EDITOR'
        : input.action === 'REVIEW'
          ? 'CONTENT_REVIEWER'
          : 'CONTENT_PUBLISHER';
    return this.db.$transaction(
      async (tx) => {
        await adminAccess(tx, p, capability);
        const prior = await adminPrior(tx, p, input, input.commandId);
        if (prior) return prior.result;
        const logicalId =
          input.action === 'DRAFT'
            ? input.logicalId
            : (await tx.dropSite.findUnique({ where: { id: input.siteId } }))
                ?.logicalId;
        if (!logicalId) throw new ApiFailure('DROP_UNAVAILABLE', 404);
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${logicalId},6873))::text`;
        let result: unknown;
        if (input.action === 'DRAFT') {
          await tx.dropSite.create({
            data: {
              id: input.siteId,
              logicalId: input.logicalId,
              version: input.version,
              definition: json(input.definition),
              definitionHash: hash(input.definition),
              creatorId: p.userId,
            },
          });
          result = {
            id: input.siteId,
            status: 'DRAFT',
            stateVersion: 1,
            definitionHash: hash(input.definition),
          };
        } else {
          const row = await tx.dropSite.findUnique({
            where: { id: input.siteId },
          });
          if (!row) throw new ApiFailure('DROP_UNAVAILABLE', 404);
          const definition = dropDefinitionSchema.parse(row.definition);
          if (hash(definition) !== row.definitionHash)
            throw new Error('DROP_INTEGRITY');
          if (input.action === 'REVIEW' || input.action === 'PUBLISH')
            await this.validate(tx, definition);
          if (input.action === 'REVIEW') {
            if (
              row.status !== 'DRAFT' ||
              input.definitionHash !== row.definitionHash ||
              row.creatorId === p.userId
            )
              throw new ApiFailure('INDEPENDENT_DROP_REVIEW_REQUIRED', 409);
            await tx.dropReview.create({
              data: {
                siteId: row.id,
                reviewerId: p.userId,
                review: input.review,
                definitionHash: row.definitionHash,
                evidence: input.evidence,
              },
            });
            result = {
              id: row.id,
              review: input.review,
              definitionHash: row.definitionHash,
            };
          } else {
            if (
              row.stateVersion !== input.expectedVersion ||
              row.status !==
                (input.action === 'PUBLISH' ? 'DRAFT' : 'PUBLISHED')
            )
              throw new ApiFailure('STALE_DROP_VERSION', 409);
            if (input.action === 'PUBLISH') {
              const reviews = await tx.dropReview.findMany({
                where: {
                  siteId: row.id,
                  definitionHash: row.definitionHash,
                },
              });
              if (
                reviews.length !== 3 ||
                new Set([
                  row.creatorId,
                  p.userId,
                  ...reviews.map((r) => r.reviewerId),
                ]).size !== 5
              )
                throw new ApiFailure('INDEPENDENT_DROP_REVIEW_REQUIRED', 409);
            }
            if (input.action === 'PUBLISH') {
              if (
                new Date(definition.safetyReviewDueAt) <= new Date() ||
                definition.windows.every(
                  (w) => new Date(w.closesAt) <= new Date(),
                )
              )
                throw new ApiFailure('DROP_WINDOW_EXPIRED', 409);
              if (
                await tx.dropSite.findFirst({
                  where: { logicalId: row.logicalId, status: 'PUBLISHED' },
                })
              )
                throw new ApiFailure('ACTIVE_DROP_VERSION_EXISTS', 409);
            }
            const updated = await tx.dropSite.update({
              where: { id: row.id },
              data: {
                status: input.action === 'PUBLISH' ? 'PUBLISHED' : 'RETIRED',
                stateVersion: { increment: 1 },
                ...(input.action === 'PUBLISH'
                  ? { publisherId: p.userId }
                  : {}),
              },
            });
            result = {
              id: row.id,
              status: updated.status,
              stateVersion: updated.stateVersion,
              definitionHash: row.definitionHash,
            };
          }
        }
        await adminRecord(
          tx,
          p,
          { ...input, action: 'DROP_' + input.action },
          capability,
          input.siteId,
          input,
          result,
        );
        return result;
      },
      { timeout: 30000 },
    );
  }
  async list() {
    if (!this.policy)
      return dropCatalogSchema.parse({ available: false, sites: [] });
    return this.db.$transaction(async (tx) => {
      const rows = await tx.dropSite.findMany({
        where: { id: { in: this.policy!.allowedSiteIds }, status: 'PUBLISHED' },
        orderBy: { id: 'asc' },
        take: 100,
      });
      const sites = [];
      for (const row of rows) {
        const d = dropDefinitionSchema.parse(row.definition);
        if (hash(d) !== row.definitionHash) throw new Error('DROP_INTEGRITY');
        await this.validate(tx, d);
        const denominator = d.pool.reduce((n, e) => n + e.weight, 0);
        const stock = await tx.dropStock.findUnique({
          where: { siteId: row.id },
        });
        sites.push(
          dropSiteViewSchema.parse({
            id: row.id,
            logicalId: row.logicalId,
            version: row.version,
            definitionHash: row.definitionHash,
            category: d.category,
            point: d.point,
            approachRadiusM: d.approachRadiusM,
            windows: d.windows,
            cooldownSeconds: d.cooldownSeconds,
            dailyClaimCap: d.dailyClaimCap,
            capacity: d.capacity,
            remainingCapacity:
              d.capacity === null
                ? null
                : Math.max(0, d.capacity - (stock?.issued ?? 0)),
            rewardPoolVersion: d.rewardPoolVersion,
            odds: d.pool.map((e) => ({
              reward: e.reward,
              numerator: e.weight,
              denominator,
            })),
            accessibility: d.accessibility,
            dataLicense: {
              licenseUrl: d.legal.licenseUrl,
              attribution: d.legal.attribution,
            },
            activeNow: dropWindowOpen(d, Date.now()),
          }),
        );
      }
      return dropCatalogSchema.parse({ available: true, sites });
    });
  }
}
@Controller('v1/explore/drops')
export class DropCatalogController {
  constructor(
    @Inject('DROP_CATALOG') readonly service: DropCatalogService | null,
    @Inject('AUTH_SERVICE') readonly auth: AuthService | null,
  ) {}
  @Get('catalog') async list(@Query() query: unknown) {
    if (!z.object({}).strict().safeParse(query).success)
      throw new ApiFailure('INVALID_REQUEST', 400);
    return this.service
      ? this.service.list()
      : dropCatalogSchema.parse({ available: false, sites: [] });
  }
  @Post('admin') @HttpCode(200) async command(
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    if (!this.auth || !this.service)
      throw new ApiFailure('AUTH_NOT_CONFIGURED', 503);
    return this.service.command(
      await this.auth.authenticate(req.headers.authorization),
      body,
    );
  }
}
