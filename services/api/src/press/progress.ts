import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@deckforge/database';
import { advancePress } from '@deckforge/card-domain';
import { screenPatternSchema, type PressPolicy } from '@deckforge/contracts';
import { hash, json } from '../rooms/shared';
import { pressFrame } from './state';
type Job = NonNullable<
  Awaited<ReturnType<Prisma.TransactionClient['pressJob']['findUnique']>>
>;
export class PressProgressService {
  constructor(
    readonly db: PrismaClient,
    readonly policy: PressPolicy | null,
  ) {}
  private async current(tx: Prisma.TransactionClient, userId: string) {
    if (!this.policy || (await tx.activityReview.count({ where: { userId } })))
      return null;
    return tx.pressJob.findFirst({ where: { userId, status: 'ACTIVE' } });
  }
  private async allocate(
    tx: Prisma.TransactionClient,
    job: Job,
    kind: 'ACTIVITY' | 'ACCESSIBLE_QUEST',
    units: number,
    batchId: string | null,
    questId: string | null,
    sourceIds: string[],
  ) {
    const recipe = screenPatternSchema.parse(job.snapshot);
    if (hash(recipe) !== job.definitionHash || !job.activeSince)
      throw new Error('PRESS_INTEGRITY');
    const next = advancePress({
        status: job.status,
        acceptedSteps: job.acceptedSteps,
        accessibleUnits: job.accessibleUnits,
        required: recipe.requiredSteps,
        units,
        kind,
      }),
      id = randomUUID(),
      digest = hash({
        jobId: job.id,
        kind,
        batchId,
        questId,
        sourceIds,
        units: next.units,
      });
    const after = await tx.pressJob.update({
      where: { id: job.id },
      data: {
        status: next.status,
        acceptedSteps: next.acceptedSteps,
        accessibleUnits: next.accessibleUnits,
        stateVersion: { increment: 1 },
        activeSince: next.status === 'ACTIVE' ? job.activeSince : null,
      },
    });
    await tx.pressProgress.create({
      data: {
        id,
        jobId: job.id,
        userId: job.userId,
        jobVersion: after.stateVersion,
        kind,
        units: next.units,
        batchId,
        questId,
        windowStart: job.activeSince,
        requestHash: digest,
      },
    });
    if (sourceIds.length)
      await tx.pressProgressSource.createMany({
        data: sourceIds.map((sourceId) => ({ sourceId, progressId: id })),
      });
    await tx.pressJobEvent.create({
      data: {
        id: randomUUID(),
        jobId: job.id,
        userId: job.userId,
        version: after.stateVersion,
        action: 'PROGRESS',
        sourceKey: 'press:' + job.id + ':progress:' + id,
        requestHash: digest,
        before: json(pressFrame(job)),
        after: json(pressFrame(after)),
      },
    });
    return { jobId: job.id, units: next.units };
  }
  /** Called only inside canonical ingestion, under its fresh owner/consent lock. */
  async activity(
    tx: Prisma.TransactionClient,
    userId: string,
    records: readonly { id: string; steps: number; start: Date; end: Date }[],
    batchId: string,
  ) {
    if (await tx.pressProgress.findUnique({ where: { batchId } })) return null;
    const job = await this.current(tx, userId);
    if (!job?.activeSince) return null;
    const [clock] = await tx.$queryRaw<
        { now: Date }[]
      >`SELECT clock_timestamp() AS now`,
      eligible = records.filter(
        (r) =>
          r.start >= job.activeSince! && r.end <= clock!.now && r.steps > 0,
      );
    if (!eligible.length) return null;
    const sources = await tx.activitySource.findMany({
      where: {
        id: { in: eligible.map((r) => r.id) },
        userId,
        batchId,
        reason: null,
      },
    });
    if (
      sources.length !== eligible.length ||
      sources.some(
        (s) =>
          !eligible.some(
            (r) =>
              r.id === s.id &&
              r.steps === s.acceptedSteps &&
              r.start.getTime() === s.startAt?.getTime() &&
              r.end.getTime() === s.endAt?.getTime(),
          ),
      )
    )
      throw new Error('CANONICAL_PRESS_SOURCE_REQUIRED');
    return this.allocate(
      tx,
      job,
      'ACTIVITY',
      eligible.reduce((n, r) => n + r.steps, 0),
      batchId,
      null,
      eligible.map((r) => r.id).sort(),
    );
  }
  /** A completion may allocate once to its reviewed recipe after enrollment in the active window. */
  async quest(
    tx: Prisma.TransactionClient,
    userId: string,
    questId: string,
    enrolledAt: Date,
    patternId: string,
    units: number,
  ) {
    const prior = await tx.pressProgress.findUnique({ where: { questId } });
    if (prior) return { jobId: prior.jobId, units: prior.units };
    const job = await this.current(tx, userId);
    if (!job?.activeSince || enrolledAt < job.activeSince) return null;
    const screen = await tx.ownedScreen.findUniqueOrThrow({
      where: { id: job.screenId },
    });
    if (screen.patternId !== patternId) return null;
    return this.allocate(tx, job, 'ACCESSIBLE_QUEST', units, null, questId, []);
  }
}
