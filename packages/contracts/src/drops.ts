import { z } from 'zod';
import { adminCommandSchema } from './admin';
import { earnedRewardSchema, packOutcomeSchema } from './packs';
const https = z
  .url()
  .max(500)
  .refine((s) => {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password && !u.hash;
  });
export const dropDatasetSchema = z
  .object({
    datasetId: z.string().regex(/^[A-Z0-9_:-]{3,100}$/),
    version: z.string().min(1).max(100),
    licenseUrl: https,
    attribution: z.string().min(3).max(200),
    approvalReference: z.string().min(8).max(200),
  })
  .strict();
export const dropDefinitionSchema = z
  .object({
    category: z.enum([
      'PUBLIC_PARK',
      'PUBLIC_LIBRARY_PLAZA',
      'PUBLIC_COMMUNITY_PLAZA',
    ]),
    point: z
      .object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
      })
      .strict(),
    approachRadiusM: z.number().int().min(10).max(100),
    publicAccess: z.literal(true),
    safeApproach: z.literal(true),
    noRoadCrossing: z.literal(true),
    notSensitive: z.literal(true),
    noPurchaseRequired: z.literal(true),
    noBrandAffiliation: z.literal(true),
    permissionEvidence: z.string().min(8).max(200),
    accessibility: z.enum([
      'WHEELCHAIR_ACCESSIBLE',
      'NOT_WHEELCHAIR_ACCESSIBLE',
      'UNKNOWN',
    ]),
    safetyReviewDueAt: z.iso.datetime(),
    legal: dropDatasetSchema,
    windows: z
      .array(
        z
          .object({ opensAt: z.iso.datetime(), closesAt: z.iso.datetime() })
          .strict(),
      )
      .min(1)
      .max(30),
    cooldownSeconds: z.number().int().min(60).max(604800),
    dailyClaimCap: z.number().int().min(1).max(20),
    capacity: z.number().int().min(1).max(1000000).nullable(),
    rewardPoolVersion: z.string().min(1).max(100),
    pool: z
      .array(
        z
          .object({
            weight: z.number().int().min(1).max(1000000),
            reward: earnedRewardSchema,
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict()
  .refine((d) => {
    let prior = -Infinity;
    for (const w of d.windows) {
      const start = Date.parse(w.opensAt),
        end = Date.parse(w.closesAt);
      if (
        start < prior ||
        end <= start ||
        end - start > 86400000 ||
        end > Date.parse(d.safetyReviewDueAt)
      )
        return false;
      prior = end;
    }
    return true;
  }, 'Operating windows must be ordered, nonoverlapping, bounded and within the safety review');
export type DropDefinition = z.infer<typeof dropDefinitionSchema>;
export const dropPolicySchema = z
  .object({
    version: z.string().min(1).max(100),
    approvalReference: z.string().min(8).max(200),
    allowedSiteIds: z
      .array(z.uuid())
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length),
    datasets: z
      .array(dropDatasetSchema)
      .max(100)
      .refine(
        (ds) =>
          new Set(ds.map((d) => d.datasetId + ':' + d.version)).size ===
          ds.length,
      ),
  })
  .strict();
export type DropPolicy = z.infer<typeof dropPolicySchema>;
export const dropAdminSchema = z.discriminatedUnion('action', [
  adminCommandSchema
    .extend({
      action: z.literal('DRAFT'),
      siteId: z.uuid(),
      logicalId: z.uuid(),
      version: z.number().int().positive(),
      definition: dropDefinitionSchema,
    })
    .strict(),
  adminCommandSchema
    .extend({
      action: z.literal('REVIEW'),
      siteId: z.uuid(),
      review: z.enum(['SAFETY', 'RIGHTS', 'ECONOMY']),
      definitionHash: z.string().regex(/^[a-f0-9]{64}$/),
      evidence: z.string().min(8).max(200),
    })
    .strict(),
  adminCommandSchema
    .extend({
      action: z.enum(['PUBLISH', 'RETIRE']),
      siteId: z.uuid(),
      expectedVersion: z.number().int().positive(),
    })
    .strict(),
]);
export const dropSiteViewSchema = z
  .object({
    id: z.uuid(),
    logicalId: z.uuid(),
    version: z.number().int().positive(),
    definitionHash: z.string().regex(/^[a-f0-9]{64}$/),
    category: dropDefinitionSchema.shape.category,
    point: dropDefinitionSchema.shape.point,
    approachRadiusM: z.number().int().positive(),
    windows: dropDefinitionSchema.shape.windows,
    cooldownSeconds: z.number().int().positive(),
    dailyClaimCap: z.number().int().positive(),
    capacity: z.number().int().positive().nullable(),
    remainingCapacity: z.number().int().nonnegative().nullable(),
    rewardPoolVersion: z.string(),
    odds: z
      .array(
        z
          .object({
            reward: earnedRewardSchema,
            numerator: z.number().int().positive(),
            denominator: z.number().int().positive(),
          })
          .strict(),
      )
      .max(100),
    accessibility: dropDefinitionSchema.shape.accessibility,
    dataLicense: z
      .object({ licenseUrl: https, attribution: z.string() })
      .strict(),
    activeNow: z.boolean(),
  })
  .strict();
export const dropCatalogSchema = z
  .object({
    available: z.boolean(),
    sites: z.array(dropSiteViewSchema).max(100),
  })
  .strict();
export const dropClaimPolicySchema = z
  .object({
    version: z.string().min(1).max(100),
    approvalReference: z.string().min(8).max(200),
    privacyVersion: z.string().min(1).max(128),
    maxProofAgeMs: z.number().int().min(1000).max(60000),
    maxAccuracyM: z.number().int().min(1).max(50),
    maxChecksPerMinute: z.number().int().min(1).max(30),
    maxClaimsPerSourcePerDay: z.number().int().min(1).max(100),
    requirePermanent: z.boolean(),
  })
  .strict();
export type DropClaimPolicy = z.infer<typeof dropClaimPolicySchema>;
export const dropClaimSchema = z
  .object({
    commandId: z.uuid(),
    siteId: z.uuid(),
    expectedDefinitionHash: z.string().regex(/^[a-f0-9]{64}$/),
    evidence: z.string().min(1).max(8192),
  })
  .strict();

export const dropClaimReceiptSchema = z
  .object({
    claimId: z.uuid(),
    siteId: z.uuid(),
    logicalId: z.uuid(),
    siteVersion: z.number().int().positive(),
    definitionHash: z.string().regex(/^[a-f0-9]{64}$/),
    rewardPoolVersion: z.string(),
    rngVersion: z.literal('HMAC_SHA256_DROP_V1'),
    seedCommitment: z.string().regex(/^[a-f0-9]{64}$/),
    reward: packOutcomeSchema,
    validationStatus: z.literal('ACCEPTED'),
    claimedAt: z.iso.datetime(),
  })
  .strict();
export const dropHistoryQuerySchema = z
  .object({
    cursor: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export const dropHistorySchema = z
  .object({
    items: z.array(dropClaimReceiptSchema).max(100),
    nextCursor: z.uuid().nullable(),
  })
  .strict();
