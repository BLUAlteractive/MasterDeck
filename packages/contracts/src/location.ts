import { z } from 'zod';
/** Ephemeral local diagnostic only. This shape is never a server location proof. */
export const foregroundFixSchema = z
  .object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy: z.number().positive().max(100000),
    timestamp: z.number().int().positive(),
    mocked: z.boolean().nullable(),
  })
  .strict();
export type ForegroundFix = z.infer<typeof foregroundFixSchema>;
