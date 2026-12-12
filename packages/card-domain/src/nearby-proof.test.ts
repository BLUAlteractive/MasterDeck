import { it, expect } from 'vitest';
import { distanceMeters, nearbyProofQuality } from './nearby-proof';
const now = Date.parse('2030-01-01T00:00:00Z'),
  proof = {
    latitude: 0,
    longitude: 0,
    accuracyM: 10,
    capturedAt: new Date(now - 1000).toISOString(),
    foreground: true,
    mocked: false,
  },
  site = { point: { latitude: 0, longitude: 0 }, approachRadiusM: 40 },
  policy = { maxProofAgeMs: 15000, maxAccuracyM: 20 };
it('bounds geographic distance and is symmetric for generated points', () => {
  expect(distanceMeters(site.point, site.point)).toBe(0);
  expect(
    distanceMeters(
      { latitude: 0, longitude: 0 },
      { latitude: 0, longitude: 180 },
    ),
  ).toBeCloseTo(20015086.8, 0);
  for (let n = 1; n <= 100; n++) {
    const a = { latitude: n % 90, longitude: n % 180 },
      b = { latitude: -n % 90, longitude: -n % 180 };
    expect(distanceMeters(a, b)).toBeCloseTo(distanceMeters(b, a), 6);
    expect(Number.isFinite(distanceMeters(a, b))).toBe(true);
  }
  expect(() =>
    distanceMeters({ latitude: 91, longitude: 0 }, site.point),
  ).toThrow();
});
it('requires fresh foreground nonmocked evidence and the whole reported accuracy circle inside the safe approach', () => {
  expect(nearbyProofQuality(proof, site, now, policy)).toBeNull();
  for (const change of [
    { capturedAt: new Date(now - 15001).toISOString() },
    { capturedAt: new Date(now + 1).toISOString() },
    { foreground: false },
    { mocked: true },
    { accuracyM: 21 },
    { latitude: 0.001 },
  ])
    expect(
      nearbyProofQuality({ ...proof, ...change }, site, now, policy),
    ).not.toBeNull();
  expect(
    nearbyProofQuality({ ...proof, latitude: 0.0003 }, site, now, policy),
  ).toBe('OUTSIDE_SAFE_APPROACH');
});
