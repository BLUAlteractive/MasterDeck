import { it, expect, vi, afterEach } from 'vitest';
import { locationBridge, type ForegroundLocationNative } from './bridge';
const now = 1900000000000,
  fix = {
    latitude: 34,
    longitude: -118,
    accuracy: 10,
    timestamp: now - 1000,
    mocked: null,
  };
function fixture(value: unknown = fix) {
  let foreground = true,
    consented = true;
  const remove = vi.fn(),
    native: ForegroundLocationNative = {
      permission: vi.fn(async () => 'GRANTED' as const),
      requestPermission: vi.fn(async () => 'GRANTED' as const),
      watch: vi.fn(async (next) => {
        queueMicrotask(() => next(value));
        return { remove };
      }),
    };
  const bridge = locationBridge(
    native,
    () => foreground,
    () => consented,
    () => now,
  );
  return {
    native,
    bridge,
    remove,
    background: () => {
      foreground = false;
    },
    withdraw: () => {
      consented = false;
    },
  };
}
afterEach(() => vi.useRealTimers());
it('requires explicit consent and foreground state before requesting OS access or reading any fix', async () => {
  for (const mode of ['background', 'withdraw'] as const) {
    const f = fixture();
    f[mode]();
    await expect(f.bridge.requestPermission()).rejects.toThrow('CONSENT');
    await expect(f.bridge.read()).rejects.toThrow('CONSENT');
    expect(f.native.requestPermission).not.toHaveBeenCalled();
    expect(f.native.watch).not.toHaveBeenCalled();
  }
  expect(
    await locationBridge(
      null,
      () => true,
      () => true,
    ).requestPermission(),
  ).toBe('UNAVAILABLE');
});
it('removes its subscription after one fresh fix and preserves an unknown mock flag without claiming trust', async () => {
  const f = fixture();
  expect(await f.bridge.read()).toEqual(fix);
  await Promise.resolve();
  expect(f.remove).toHaveBeenCalledTimes(1);
});
it('rejects stale, future, low-accuracy, detected mock and malformed coordinates', async () => {
  for (const value of [
    { ...fix, timestamp: now - 15001 },
    { ...fix, timestamp: now + 1 },
    { ...fix, accuracy: 51 },
    { ...fix, accuracy: null },
    { ...fix, mocked: true },
    { ...fix, latitude: 91 },
  ]) {
    const f = fixture(value);
    await expect(f.bridge.read()).rejects.toThrow();
    await Promise.resolve();
    expect(f.remove).toHaveBeenCalledTimes(1);
  }
});
it('rejects denied/revoked OS permission and discards a fix returned after consent withdrawal', async () => {
  const denied = fixture();
  vi.mocked(denied.native.permission).mockResolvedValue('DENIED');
  await expect(denied.bridge.read()).rejects.toThrow('PERMISSION');
  expect(denied.native.watch).not.toHaveBeenCalled();
  const revoked = fixture();
  vi.mocked(revoked.native.permission)
    .mockResolvedValueOnce('GRANTED')
    .mockResolvedValueOnce('DENIED');
  await expect(revoked.bridge.read()).rejects.toThrow('PERMISSION');
  expect(revoked.remove).toHaveBeenCalledTimes(1);
  const withdrawn = fixture();
  vi.mocked(withdrawn.native.watch).mockImplementation(async (next) => {
    withdrawn.withdraw();
    queueMicrotask(() => next(fix));
    return { remove: withdrawn.remove };
  });
  await expect(withdrawn.bridge.read()).rejects.toThrow('CONSENT');
  expect(withdrawn.remove).toHaveBeenCalledTimes(1);
});
it('cancels during native subscription setup and removes a handle that resolves late', async () => {
  const f = fixture();
  let resolve!: (value: { remove: () => void }) => void;
  let started!: () => void;
  const ready = new Promise<void>((r) => {
    started = r;
  });
  vi.mocked(f.native.watch).mockImplementation(async () => {
    started();
    return new Promise((r) => {
      resolve = r;
    });
  });
  const outcome = expect(f.bridge.read()).rejects.toThrow('CANCELLED');
  await ready;
  f.background();
  f.bridge.cancel();
  resolve({ remove: f.remove });
  await outcome;
  await Promise.resolve();
  expect(f.remove).toHaveBeenCalledTimes(1);
});
it('times out and removes a silent subscription without retaining a trace', async () => {
  vi.useFakeTimers();
  const f = fixture();
  vi.mocked(f.native.watch).mockResolvedValue({ remove: f.remove });
  const outcome = expect(f.bridge.read()).rejects.toThrow('TIMEOUT');
  await vi.advanceTimersByTimeAsync(15001);
  await outcome;
  expect(f.remove).toHaveBeenCalledTimes(1);
});
