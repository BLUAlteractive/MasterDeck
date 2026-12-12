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
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import { createCardWithOrigin, type Prisma } from '@deckforge/database';
import {
  dropWindowOpen,
  nearbyProofQuality,
  rewardPoolIndex,
  rewardPoolTotal,
} from '@deckforge/card-domain';
import {
  dropClaimSchema,
  dropClaimReceiptSchema,
  dropClaimPolicySchema,
  dropDefinitionSchema,
  dropHistoryQuerySchema,
  dropHistorySchema,
  type DropClaimPolicy,
  type PackOpeningReceipt,
} from '@deckforge/contracts';
import type { AuthService, Principal } from '../auth/service';
import { ApiFailure } from '../auth/errors';
import { hash, json, lockPrincipal } from '../rooms/shared';
import { sealBilling, openBilling } from '../billing/vault';
import { changeTrailInk } from '../packs/supplies';
import { packDraws } from '../packs/rng';
import { DropCatalogService } from './catalog';
import { DropAdmission } from './admission';
/** Trusted server integration must verify bound provider evidence and spoof confidence.
 * No native JSON, mock flag or client attestation by itself implements this port. Main supplies none. */
export interface DropVerifier {
  verify(
    evidence: string,
    userId: string,
    siteId: string,
    definitionHash: string,
  ): Promise<unknown>;
}
export type DropClaimConfig = {
  policy: DropClaimPolicy;
  verifierId: string;
  verifier: DropVerifier;
  encryptionKey: Buffer;
  keyVersion: string;
};
const verifiedProof = z
  .object({
    issuer: z.string().min(3).max(100),
    proofId: z.string().min(16).max(200),
    sourceId: z.string().min(16).max(200),
    userId: z.uuid(),
    siteId: z.uuid(),
    definitionHash: z.string().regex(/^[a-f0-9]{64}$/),
    capturedAt: z.iso.datetime(),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracyM: z.number().positive().max(100000),
    foreground: z.boolean(),
    mocked: z.boolean(),
  })
  .strict();
export class DropClaimService {
  readonly admission = new DropAdmission();
  constructor(
    readonly catalog: DropCatalogService,
    readonly config: DropClaimConfig | null = null,
  ) {
    if (config) {
      dropClaimPolicySchema.parse(config.policy);
      if (
        config.encryptionKey.length !== 32 ||
        !config.keyVersion ||
        config.verifierId.length < 3
      )
        throw new Error('REVIEWED_DROP_CONFIG_REQUIRED');
    }
  }
  private async consent(tx: Prisma.TransactionClient, p: Principal) {
    if (!this.config || !this.catalog.policy)
      throw new ApiFailure('DROP_VERIFIER_NOT_CONFIGURED', 503);
    const user = await tx.user.findUniqueOrThrow({ where: { id: p.userId } });
    if (this.config.policy.requirePermanent && user.isGuest)
      throw new ApiFailure('PERMANENT_ACCOUNT_REQUIRED', 403);
    const choice = await tx.privacyChoice.findUnique({
        where: { userId: p.userId },
      }),
      record = await tx.privacyConsent.findFirst({
        where: { userId: p.userId, purpose: 'FOREGROUND_LOCATION' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
    if (
      !choice?.foregroundLocation ||
      !record?.enabled ||
      record.policyVersion !== this.config.policy.privacyVersion
    )
      throw new ApiFailure('LOCATION_CONSENT_REQUIRED', 403);
    return record;
  }
  async claim(p: Principal, body: unknown) {
    const parsed = dropClaimSchema.safeParse(body);
    if (!parsed.success) throw new ApiFailure('INVALID_REQUEST', 400);
    const input = parsed.data,
      digest = hash(input);
    const original = await this.catalog.db.$transaction(async (tx) => {
      await lockPrincipal(tx, p);
      const old = await tx.dropClaim.findUnique({
        where: {
          userId_commandId: { userId: p.userId, commandId: input.commandId },
        },
      });
      if (old) {
        if (old.requestHash !== digest)
          throw new ApiFailure('IDEMPOTENCY_CONFLICT', 409);
        return dropClaimReceiptSchema.parse(old.result);
      }
      await this.consent(tx, p);
      return null;
    });
    if (original) return original;
    this.admission.take(p.userId, this.config!.policy.maxChecksPerMinute);
    let raw: unknown;
    try {
      raw = await this.config!.verifier.verify(
        input.evidence,
        p.userId,
        input.siteId,
        input.expectedDefinitionHash,
      );
    } catch {
      throw new ApiFailure('DROP_VERIFICATION_UNAVAILABLE', 503);
    }
    const checked = verifiedProof.safeParse(raw);
    if (
      !checked.success ||
      checked.data.userId !== p.userId ||
      checked.data.siteId !== input.siteId ||
      checked.data.definitionHash !== input.expectedDefinitionHash ||
      checked.data.issuer !== this.config!.verifierId
    )
      throw new ApiFailure('UNVERIFIED_DROP_PROOF', 422);
    const proof = checked.data,
      proofKey = hash({ issuer: proof.issuer, id: proof.proofId }),
      proofHash = hash(proof),
      sourceKey = hash({ issuer: proof.issuer, source: proof.sourceId });
    const receipt = await this.catalog.db.$transaction(
      async (tx) => {
        await lockPrincipal(tx, p);
        const old = await tx.dropClaim.findUnique({
          where: {
            userId_commandId: { userId: p.userId, commandId: input.commandId },
          },
        });
        if (old) {
          if (old.requestHash !== digest)
            throw new ApiFailure('IDEMPOTENCY_CONFLICT', 409);
          return dropClaimReceiptSchema.parse(old.result);
        }
        const currentConsent = await this.consent(tx, p);
        if (Date.parse(proof.capturedAt) < currentConsent.createdAt.getTime())
          throw new ApiFailure('DROP_PROOF_PREDATES_CONSENT', 422);
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${proofKey},6874))::text`;
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${sourceKey},6875))::text`;
        await tx.$queryRaw`SELECT id FROM "DropSite" WHERE id=${input.siteId}::uuid FOR SHARE`;
        const site = await tx.dropSite.findUnique({
          where: { id: input.siteId },
        });
        if (
          !site ||
          site.status !== 'PUBLISHED' ||
          !this.catalog.policy!.allowedSiteIds.includes(site.id)
        )
          throw new ApiFailure('DROP_UNAVAILABLE', 409);
        const d = dropDefinitionSchema.parse(site.definition);
        if (hash(d) !== site.definitionHash) throw new Error('DROP_INTEGRITY');
        if (site.definitionHash !== input.expectedDefinitionHash)
          throw new ApiFailure('DROP_CHANGED', 409);
        await this.catalog.validate(tx, d);
        await tx.$executeRaw`INSERT INTO "DropStock" ("siteId") VALUES (${site.id}::uuid) ON CONFLICT ("siteId") DO NOTHING`;
        await tx.$queryRaw`SELECT "siteId" FROM "DropStock" WHERE "siteId"=${site.id}::uuid FOR UPDATE`;
        const stock = await tx.dropStock.findUniqueOrThrow({
          where: { siteId: site.id },
        });
        const [clock] = await tx.$queryRaw<
            { now: Date }[]
          >`SELECT clock_timestamp() AS now`,
          now = clock!.now;
        if (!dropWindowOpen(d, now.getTime()))
          throw new ApiFailure('DROP_CLOSED', 409);
        if (nearbyProofQuality(proof, d, now.getTime(), this.config!.policy))
          throw new ApiFailure('DROP_PROOF_QUALITY', 422);
        const repeated = await tx.dropClaim.findUnique({ where: { proofKey } });
        if (repeated) throw new ApiFailure('DROP_PROOF_REPLAY', 409);
        const last = await tx.dropClaim.findFirst({
          where: { userId: p.userId, logicalId: site.logicalId },
          orderBy: { createdAt: 'desc' },
        });
        if (
          last &&
          now.getTime() - last.createdAt.getTime() < d.cooldownSeconds * 1000
        )
          throw new ApiFailure('DROP_COOLDOWN', 409);
        const dayStart = new Date(now);
        dayStart.setUTCHours(0, 0, 0, 0);
        const dayEnd = new Date(dayStart.getTime() + 86400000);
        if (
          (await tx.dropClaim.count({
            where: {
              userId: p.userId,
              logicalId: site.logicalId,
              createdAt: { gte: dayStart, lt: dayEnd },
            },
          })) >= d.dailyClaimCap
        )
          throw new ApiFailure('DROP_DAILY_CAP', 409);
        if (
          (await tx.dropClaim.count({
            where: { sourceKey, createdAt: { gte: dayStart, lt: dayEnd } },
          })) >= this.config!.policy.maxClaimsPerSourcePerDay
        )
          throw new ApiFailure('DROP_SOURCE_CAP', 429);
        if (d.capacity !== null && stock.issued >= d.capacity)
          throw new ApiFailure('DROP_CAPACITY', 409);
        const id = randomUUID(),
          seed = randomBytes(32),
          seedCommitment = createHash('sha256').update(seed).digest('hex'),
          draw = packDraws(seed, rewardPoolTotal(d.pool), 1, 'DROP')[0]!,
          selected = d.pool[rewardPoolIndex(d.pool, draw)]!.reward;
        let reward: PackOpeningReceipt['outcomes'][number],
          cardId: string | null = null,
          ownershipEventId: string | null = null,
          supplyEventId: string | null = null;
        if (selected.kind === 'TRAIL_INK') {
          const event = await changeTrailInk(tx, {
            userId: p.userId,
            delta: selected.units,
            sourceKey: 'drop:' + id + ':ink',
            reason: 'TRAIL_REWARD',
          });
          supplyEventId = event.id;
          reward = { kind: 'TRAIL_INK', units: selected.units };
        } else {
          const template = await tx.cardTemplate.findUniqueOrThrow({
              where: { id: selected.templateId },
            }),
            card = await createCardWithOrigin(
              tx,
              {
                ownerId: p.userId,
                templateId: template.id,
                seriesId: template.seriesId,
                faceId: template.faceId,
                branch: selected.branch,
                level: selected.branch === 'BLUE' ? 1 : 2,
                rarity: template.rarity,
              },
              {
                operatorId: 'system.nearby-drop',
                actorUserId: p.userId,
                sourceKey: 'drop:' + id + ':card',
                reason: 'NEARBY_DROP',
              },
            );
          cardId = card.id;
          ownershipEventId = card.originEventId;
          reward = {
            kind: 'CARD',
            instanceId: card.id,
            templateId: template.id,
            faceId: card.faceId,
            branch: card.branch,
            level: card.level,
            rarity: card.rarity,
          };
        }
        const result = dropClaimReceiptSchema.parse({
          claimId: id,
          siteId: site.id,
          logicalId: site.logicalId,
          siteVersion: site.version,
          definitionHash: site.definitionHash,
          rewardPoolVersion: d.rewardPoolVersion,
          rngVersion: 'HMAC_SHA256_DROP_V1',
          seedCommitment,
          reward,
          validationStatus: 'ACCEPTED',
          claimedAt: now.toISOString(),
        });
        await tx.dropClaim.create({
          data: {
            id,
            siteId: site.id,
            logicalId: site.logicalId,
            userId: p.userId,
            commandId: input.commandId,
            requestHash: digest,
            proofKey,
            proofHash,
            sourceKey,
            definitionHash: site.definitionHash,
            snapshot: json(d),
            policy: json(this.config!.policy),
            result: json(result),
            draw,
            seedCommitment,
            rngBox: sealBilling(
              { seed: seed.toString('hex') },
              this.config!.encryptionKey,
              'deckforge.drop.v1:' + id,
            ),
            rngKeyVersion: this.config!.keyVersion,
            cardId,
            ownershipEventId,
            supplyEventId,
            createdAt: now,
          },
        });
        await tx.dropStock.update({
          where: { siteId: site.id },
          data: { issued: { increment: 1 } },
        });
        return result;
      },
      { timeout: 30000, maxWait: 15000 },
    );
    console.info(JSON.stringify({ event: 'drop.claim', status: 'recorded' }));
    return receipt;
  }
  async history(p: Principal, query: unknown) {
    const parsed = dropHistoryQuerySchema.safeParse(query);
    if (!parsed.success) throw new ApiFailure('INVALID_REQUEST', 400);
    const q = parsed.data;
    return this.catalog.db.$transaction(async (tx) => {
      await lockPrincipal(tx, p);
      if (q.cursor) {
        const cursor = await tx.dropClaim.findUnique({
          where: { id: q.cursor },
        });
        if (!cursor || cursor.userId !== p.userId)
          throw new ApiFailure('CLAIM_UNAVAILABLE', 404);
      }
      const rows = await tx.dropClaim.findMany({
        where: {
          userId: p.userId,
          ...(q.cursor ? { id: { gt: q.cursor } } : {}),
        },
        orderBy: { id: 'asc' },
        take: q.limit + 1,
      });
      return dropHistorySchema.parse({
        items: rows
          .slice(0, q.limit)
          .map((r) => dropClaimReceiptSchema.parse(r.result)),
        nextCursor: rows.length > q.limit ? rows[q.limit - 1]!.id : null,
      });
    });
  }
  /** Internal key-authorized integrity check only; never a public seed endpoint. */
  async replay(id: string) {
    const row = await this.catalog.db.dropClaim.findUniqueOrThrow({
      where: { id },
    });
    if (!this.config || row.rngKeyVersion !== this.config.keyVersion)
      throw new Error('DROP_RNG_KEY_REQUIRED');
    const vault = z
        .object({ seed: z.string().regex(/^[a-f0-9]{64}$/) })
        .strict()
        .parse(
          openBilling(
            row.rngBox,
            this.config.encryptionKey,
            'deckforge.drop.v1:' + id,
          ),
        ),
      seed = Buffer.from(vault.seed, 'hex'),
      d = dropDefinitionSchema.parse(row.snapshot);
    return {
      matches:
        createHash('sha256').update(seed).digest('hex') ===
          row.seedCommitment &&
        packDraws(seed, rewardPoolTotal(d.pool), 1, 'DROP')[0] === row.draw,
    };
  }
}
@Controller('v1/explore/drops')
export class DropClaimController {
  constructor(
    @Inject('AUTH_SERVICE') readonly auth: AuthService | null,
    @Inject('DROP_CLAIMS') readonly service: DropClaimService | null,
  ) {}
  private async principal(req: Request) {
    if (!this.auth || !this.service)
      throw new ApiFailure('AUTH_NOT_CONFIGURED', 503);
    return this.auth.authenticate(req.headers.authorization);
  }
  @Post('claim') @HttpCode(200) async claim(
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    const p = await this.principal(req);
    return this.service!.claim(p, body);
  }
  @Get('claims') async history(@Req() req: Request, @Query() query: unknown) {
    const p = await this.principal(req);
    return this.service!.history(p, query);
  }
}
