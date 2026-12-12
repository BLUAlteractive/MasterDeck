type Point = { latitude: number; longitude: number };
export function distanceMeters(a: Point, b: Point) {
  for (const p of [a, b])
    if (
      !Number.isFinite(p.latitude) ||
      !Number.isFinite(p.longitude) ||
      Math.abs(p.latitude) > 90 ||
      Math.abs(p.longitude) > 180
    )
      throw new Error('INVALID_COORDINATES');
  const rad = Math.PI / 180,
    dLat = (b.latitude - a.latitude) * rad,
    dLon = (b.longitude - a.longitude) * rad,
    s =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(a.latitude * rad) *
        Math.cos(b.latitude * rad) *
        Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, s))));
}
export function nearbyProofQuality(
  proof: Point & {
    accuracyM: number;
    capturedAt: string;
    foreground: boolean;
    mocked: boolean;
  },
  site: { point: Point; approachRadiusM: number },
  now: number,
  policy: { maxAccuracyM: number; maxProofAgeMs: number },
) {
  const age = now - Date.parse(proof.capturedAt);
  if (!Number.isFinite(age) || age < 0 || age > policy.maxProofAgeMs)
    return 'STALE_OR_FUTURE_PROOF';
  if (!proof.foreground) return 'FOREGROUND_REQUIRED';
  if (proof.mocked) return 'MOCKED_LOCATION';
  if (
    !Number.isFinite(proof.accuracyM) ||
    proof.accuracyM <= 0 ||
    proof.accuracyM > policy.maxAccuracyM
  )
    return 'ACCURACY_INSUFFICIENT';
  if (
    distanceMeters(proof, site.point) + proof.accuracyM >
    site.approachRadiusM
  )
    return 'OUTSIDE_SAFE_APPROACH';
  return null;
}
