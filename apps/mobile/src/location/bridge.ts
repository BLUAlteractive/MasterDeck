import { foregroundFixSchema } from '@deckforge/contracts';
export type LocationPermission =
  'GRANTED' | 'DENIED' | 'UNDETERMINED' | 'UNAVAILABLE';
export interface ForegroundLocationNative {
  permission(): Promise<LocationPermission>;
  requestPermission(): Promise<LocationPermission>;
  watch(
    next: (fix: unknown) => void,
    fail: () => void,
  ): Promise<{ remove: () => void }>;
}
/** One ephemeral foreground fix; no background task, persistence, upload or trust claim. */
export function locationBridge(
  native: ForegroundLocationNative | null,
  foreground: () => boolean,
  consented: () => boolean,
  now: () => number = Date.now,
) {
  let epoch = 0,
    stop: (() => void) | null = null;
  function active(version: number) {
    if (version !== epoch || !foreground() || !consented())
      throw new Error('FOREGROUND_LOCATION_CONSENT_REQUIRED');
  }
  function cancel() {
    epoch++;
    stop?.();
    stop = null;
  }
  return {
    cancel,
    async requestPermission() {
      const version = epoch;
      active(version);
      if (!native) return 'UNAVAILABLE' as const;
      const p = await native.requestPermission();
      active(version);
      return p;
    },
    async read() {
      cancel();
      const version = epoch;
      active(version);
      if (!native) throw new Error('LOCATION_UNAVAILABLE');
      if ((await native.permission()) !== 'GRANTED')
        throw new Error('LOCATION_PERMISSION_REQUIRED');
      active(version);
      const raw = await new Promise<unknown>((resolve, reject) => {
        let subscription: { remove: () => void } | null = null,
          done = false;
        const cleanup = () => {
          clearTimeout(timer);
          subscription?.remove();
          if (stop === abort) stop = null;
        };
        const finish = (value: unknown, error?: Error) => {
          if (done) return;
          done = true;
          cleanup();
          if (error) reject(error);
          else resolve(value);
        };
        const abort = () => finish(null, new Error('LOCATION_CANCELLED'));
        const timer = setTimeout(
          () => finish(null, new Error('LOCATION_TIMEOUT')),
          15000,
        );
        stop = abort;
        void native
          .watch(
            (value) => finish(value),
            () => finish(null, new Error('LOCATION_UNAVAILABLE')),
          )
          .then((s) => {
            subscription = s;
            if (done) s.remove();
          })
          .catch(() => finish(null, new Error('LOCATION_UNAVAILABLE')));
      });
      active(version);
      const fix = foregroundFixSchema.parse(raw),
        age = now() - fix.timestamp;
      if (age < 0 || age > 15000 || fix.accuracy > 50 || fix.mocked === true)
        throw new Error('LOCATION_QUALITY_INSUFFICIENT');
      if ((await native.permission()) !== 'GRANTED')
        throw new Error('LOCATION_PERMISSION_REQUIRED');
      active(version);
      // Recheck freshness after the OS permission await; never return a fix that aged out while suspended.
      if (now() - fix.timestamp < 0 || now() - fix.timestamp > 15000)
        throw new Error('LOCATION_QUALITY_INSUFFICIENT');
      return fix;
    },
  };
}
