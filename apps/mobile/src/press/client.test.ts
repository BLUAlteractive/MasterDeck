import { it, expect, vi } from 'vitest';
import { createCollectionClient } from '../collection/client';
const id = '00000000-0000-4000-8000-000000000001',
  other = '00000000-0000-4000-8000-000000000002';
it('sends only the original versioned claim and rejects a valid receipt for another job', async () => {
  const receipt = {
    jobId: other,
    screenId: id,
    cardId: id,
    ownershipEventId: id,
    level: 3,
    cardVersion: 2,
    stateVersion: 3,
    inkConsumed: 0,
  };
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(JSON.stringify(receipt)));
  const client = createCollectionClient(
      'https://api.example.invalid',
      async () => 'private-token',
      transport,
    ),
    command = { commandId: id, jobId: id, expectedVersion: 2 };
  await expect(client.claimPress(command)).rejects.toThrow('mismatch');
  expect(transport.mock.calls[0]?.[1]?.body).toBe(JSON.stringify(command));
  expect(String(transport.mock.calls[0]?.[0])).not.toContain('private-token');
  await expect(
    client.claimPress({ ...command, expectedVersion: 0 }),
  ).rejects.toThrow();
  expect(transport).toHaveBeenCalledTimes(1);
});
