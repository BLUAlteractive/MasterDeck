import { pendingPressSchema, type PendingPress } from '@deckforge/contracts';
import type { SecretStore } from '../session/storage';
import { CollectionError, type CollectionClient } from '../collection/client';
import { pendingPackKey } from '../packs/pending';
export const pendingPressKey = (ownerId: string, origin: string) =>
  pendingPackKey(ownerId, origin).replace(
    'deckforge.pack.',
    'deckforge.press.',
  );
export async function readPendingPress(
  store: SecretStore,
  ownerId: string,
  origin: string,
) {
  const value = await store.getItem(pendingPressKey(ownerId, origin));
  return value === null ? null : pendingPressSchema.parse(JSON.parse(value));
}
export async function attemptPress(
  store: SecretStore,
  client: Pick<
    CollectionClient,
    'apiOrigin' | 'buyScreen' | 'startPress' | 'commandPress' | 'claimPress'
  >,
  ownerId: string,
  input: PendingPress,
  signal?: AbortSignal,
) {
  const parsed = pendingPressSchema.parse(input),
    key = pendingPressKey(ownerId, client.apiOrigin),
    old = await readPendingPress(store, ownerId, client.apiOrigin);
  if (old && JSON.stringify(old) !== JSON.stringify(parsed))
    throw new Error('Resolve the saved Press action first.');
  await store.setItem(key, JSON.stringify(parsed));
  let result;
  try {
    result =
      parsed.kind === 'BUY'
        ? await client.buyScreen(parsed.patternId, parsed.command, signal)
        : parsed.kind === 'START'
          ? await client.startPress(parsed.command, signal)
          : parsed.kind === 'COMMAND'
            ? await client.commandPress(parsed.command, signal)
            : await client.claimPress(parsed.command, signal);
  } catch (error) {
    // A definitive server rejection did not commit. Ambiguous transport/schema failures retain intent.
    if (
      error instanceof CollectionError &&
      [400, 403, 404, 409, 422].includes(error.status)
    )
      await store.removeItem(key);
    throw error;
  }
  let cleanupPending = false;
  try {
    await store.removeItem(key);
  } catch {
    cleanupPending = true;
  }
  return { result, cleanupPending };
}
