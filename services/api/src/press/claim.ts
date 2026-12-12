import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { writeCardTransition, type PrismaClient } from '@deckforge/database';
import {
  pressClaimSchema,
  pressClaimReceiptSchema,
  screenPatternSchema,
} from '@deckforge/contracts';
import type { AuthService, Principal } from '../auth/service';
import { ApiFailure } from '../auth/errors';
import { hash, json, lockPrincipal } from '../rooms/shared';
import { changeTrailInk } from '../packs/supplies';
import { pressFrame, screenReservation } from './state';
export class PressClaimService {
  constructor(readonly db: PrismaClient) {}
  async claim(p: Principal, body: unknown) {
    const parsed = pressClaimSchema.safeParse(body);
    if (!parsed.success) throw new ApiFailure('INVALID_REQUEST', 400);
    const input = parsed.data,
      digest = hash(input);
    const receipt = await this.db.$transaction(
      async (tx) => {
        await lockPrincipal(tx, p);
        const old = await tx.pressClaim.findUnique({
          where: {
            userId_commandId: { userId: p.userId, commandId: input.commandId },
          },
        });
        if (old) {
          if (old.requestHash !== digest)
            throw new ApiFailure('IDEMPOTENCY_CONFLICT', 409);
          return pressClaimReceiptSchema.parse(old.receipt);
        }
        const job = await tx.pressJob.findUnique({
          where: { id: input.jobId },
        });
        if (!job || job.userId !== p.userId)
          throw new ApiFailure('PRESS_JOB_UNAVAILABLE', 404);
        const prior = await tx.pressClaim.findUnique({
          where: { jobId: job.id },
        });
        if (prior) return pressClaimReceiptSchema.parse(prior.receipt);
        if (
          job.status !== 'READY_TO_CLAIM' ||
          job.stateVersion !== input.expectedVersion
        )
          throw new ApiFailure('PRESS_NOT_READY', 409);
        if (await tx.activityReview.count({ where: { userId: p.userId } }))
          throw new ApiFailure('ACTIVITY_REVIEW_REQUIRED', 409);
        await tx.$queryRaw`SELECT id FROM "CardInstance" WHERE id=${job.cardId}::uuid FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "OwnedScreen" WHERE id=${job.screenId}::uuid FOR UPDATE`;
        const card = await tx.cardInstance.findUniqueOrThrow({
            where: { id: job.cardId },
          }),
          screen = await tx.ownedScreen.findUniqueOrThrow({
            where: { id: job.screenId },
          }),
          recipe = screenPatternSchema.parse(job.snapshot);
        if (card.status === 'LOCKED')
          throw new ApiFailure('CARD_GAME_LOCKED', 409);
        if (
          card.ownerId !== p.userId ||
          card.status !== 'OWNED' ||
          card.level !== recipe.sourceLevel ||
          card.branch !== recipe.branch ||
          screen.userId !== p.userId ||
          screen.status !== 'ASSIGNED' ||
          screen.jobId !== job.id ||
          hash(recipe) !== job.definitionHash ||
          screen.definitionHash !== job.definitionHash ||
          job.acceptedSteps + job.accessibleUnits !== recipe.requiredSteps
        )
          throw new ApiFailure('PRESS_SOURCE_CHANGED', 409);
        const supply = recipe.requiredTrailInk
          ? await changeTrailInk(tx, {
              userId: p.userId,
              delta: -recipe.requiredTrailInk,
              sourceKey: 'press:' + job.id + ':claim:ink',
              reason: 'PRESS_CLAIM',
            })
          : null;
        const after = await tx.pressJob.update({
          where: { id: job.id },
          data: {
            status: 'COMPLETED',
            activeSince: null,
            stateVersion: { increment: 1 },
          },
        });
        await screenReservation(
          tx,
          screen.id,
          'CONSUMED',
          job.id,
          'press:' + job.id + ':claim:screen',
          digest,
        );
        const transformed = await writeCardTransition(tx, {
          instanceId: card.id,
          ownerId: p.userId,
          expectedVersion: card.stateVersion,
          command: {
            action: 'PRESS_EVOLVE',
            branch: card.branch,
            sourceLevel: recipe.sourceLevel,
            targetLevel: recipe.targetLevel,
          },
          actorUserId: p.userId,
          operatorId: 'system.printing-press',
          sourceKey: 'press:' + job.id + ':claim:card',
          reason: recipe.ruleVersion,
        });
        await tx.pressJobEvent.create({
          data: {
            id: randomUUID(),
            jobId: job.id,
            userId: p.userId,
            version: after.stateVersion,
            action: 'CLAIM',
            sourceKey: 'press:' + job.id + ':claim',
            requestHash: digest,
            before: json(pressFrame(job)),
            after: json(pressFrame(after)),
          },
        });
        const result = pressClaimReceiptSchema.parse({
          jobId: job.id,
          screenId: screen.id,
          cardId: card.id,
          ownershipEventId: transformed.event.id,
          level: transformed.card.level,
          cardVersion: transformed.card.stateVersion,
          stateVersion: after.stateVersion,
          inkConsumed: recipe.requiredTrailInk,
        });
        await tx.pressClaim.create({
          data: {
            jobId: job.id,
            userId: p.userId,
            commandId: input.commandId,
            requestHash: digest,
            receipt: json(result),
            ownershipEventId: transformed.event.id,
            supplyEventId: supply?.id ?? null,
          },
        });
        return result;
      },
      { timeout: 30000 },
    );
    console.info(JSON.stringify({ event: 'press.claim', status: 'recorded' }));
    return receipt;
  }
}
@Controller('v1/press/jobs')
export class PressClaimController {
  constructor(
    @Inject('AUTH_SERVICE') readonly auth: AuthService | null,
    @Inject('PRESS_CLAIMS') readonly service: PressClaimService | null,
  ) {}
  @Post('claim') @HttpCode(200) async claim(
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    if (!this.auth || !this.service)
      throw new ApiFailure('AUTH_NOT_CONFIGURED', 503);
    return this.service.claim(
      await this.auth.authenticate(req.headers.authorization),
      body,
    );
  }
}
