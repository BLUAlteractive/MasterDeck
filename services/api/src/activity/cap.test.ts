import { it, expect } from 'vitest';
import { sharedTrailCreditCap } from './cap';
it('shows the sole reviewed path cap and rejects conflicting or invalid earning configuration', () => {
  expect(sharedTrailCreditCap(null, null)).toBeNull();
  expect(sharedTrailCreditCap(null, 150)).toBe(150);
  expect(sharedTrailCreditCap(150, null)).toBe(150);
  expect(sharedTrailCreditCap(150, 150)).toBe(150);
  expect(() => sharedTrailCreditCap(150, 300)).toThrow('MISMATCH');
  for (const cap of [0, -1, 1.5, Infinity, 1000001])
    expect(() => sharedTrailCreditCap(cap, null)).toThrow('INVALID');
});
