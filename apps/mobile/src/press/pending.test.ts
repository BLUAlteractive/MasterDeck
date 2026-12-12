import { it, expect, vi } from 'vitest';
import type { PendingPress } from '@deckforge/contracts';
import { attemptPress, readPendingPress, pendingPressKey } from './pending';
import { CollectionError } from '../collection/client';
import type { SecretStore } from '../session/storage';
const owner = '00000000-0000-4000-8000-000000000001',
  other = '00000000-0000-4000-8000-000000000002',
  apiOrigin = 'https://api.example.invalid';
const input: PendingPress = {
  kind: 'CLAIM',
  command: { commandId: owner, jobId: other, expectedVersion: 2 },
};
const receipt = {
  jobId: other,
  screenId: owner,
  cardId: owner,
  ownershipEventId: other,
  level: 3,
  cardVersion: 2,
  stateVersion: 3,
  inkConsumed: 0,
};
function storage() {
  const items = new Map<string, string>();
  const store: SecretStore = {
    getItem: async (k) => items.get(k) ?? null,
    setItem: async (k, v) => {
      items.set(k, v);
    },
    removeItem: async (k) => {
      items.delete(k);
    },
  };
  return store;
}
function client(claimPress = vi.fn(async () => receipt)) {
  return {
    apiOrigin,
    claimPress,
    buyScreen: vi.fn(),
    startPress: vi.fn(),
    commandPress: vi.fn(),
  };
}
it('saves before sending, preserves the original command after a lost reply and isolates owner and API origin', async () => {
  const store = storage(),
    c = client();
  c.claimPress.mockImplementationOnce(async () => {
    expect(await readPendingPress(store, owner, apiOrigin)).toEqual(input);
    throw new Error('Lost reply');
  });
  await expect(attemptPress(store, c, owner, input)).rejects.toThrow(
    'Lost reply',
  );
  expect(await readPendingPress(store, other, apiOrigin)).toBeNull();
  expect(
    await readPendingPress(store, owner, 'https://other.invalid'),
  ).toBeNull();
  expect(
    (
      await attemptPress(
        store,
        c,
        owner,
        (await readPendingPress(store, owner, apiOrigin))!,
      )
    ).result,
  ).toEqual(receipt);
  expect(c.claimPress.mock.calls[0]).toEqual(c.claimPress.mock.calls[1]);
  expect(await readPendingPress(store, owner, apiOrigin)).toBeNull();
});
it('does not send when storage fails or an unresolved command is replaced', async () => {
  const store = storage(),
    c = client();
  await store.setItem(pendingPressKey(owner, apiOrigin), JSON.stringify(input));
  await expect(
    attemptPress(store, c, owner, {
      ...input,
      command: { ...input.command, commandId: other },
    }),
  ).rejects.toThrow('Resolve');
  expect(c.claimPress).not.toHaveBeenCalled();
  await expect(
    attemptPress(
      {
        ...store,
        setItem: async () => {
          throw new Error('Storage unavailable');
        },
      },
      c,
      owner,
      input,
    ),
  ).rejects.toThrow('Storage');
  expect(c.claimPress).not.toHaveBeenCalled();
});
it('keeps a committed result recoverable if cleanup fails', async () => {
  const store = storage();
  expect(
    await attemptPress(
      {
        ...store,
        removeItem: async () => {
          throw new Error('No cleanup');
        },
      },
      client(),
      owner,
      input,
    ),
  ).toEqual({ result: receipt, cleanupPending: true });
  expect(await readPendingPress(store, owner, apiOrigin)).toEqual(input);
});
it('clears definitive server rejections, retaining ambiguous failures', async () => {
  const store = storage(),
    c = client();
  c.claimPress.mockRejectedValueOnce(new CollectionError(409));
  await expect(attemptPress(store, c, owner, input)).rejects.toThrow();
  expect(await readPendingPress(store, owner, apiOrigin)).toBeNull();
  c.claimPress.mockRejectedValueOnce(new CollectionError(503));
  await expect(attemptPress(store, c, owner, input)).rejects.toThrow();
  expect(await readPendingPress(store, owner, apiOrigin)).toEqual(input);
});
