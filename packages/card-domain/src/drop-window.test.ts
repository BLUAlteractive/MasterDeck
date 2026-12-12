import { it, expect } from 'vitest';
import { dropWindowOpen } from './drop-window';
it('never activates before opening, at closing or after safety expiry, including all boundaries', () => {
  const start = Date.parse('2030-01-01T10:00:00Z'),
    end = start + 3600000,
    d = {
      windows: [
        {
          opensAt: new Date(start).toISOString(),
          closesAt: new Date(end).toISOString(),
        },
      ],
      safetyReviewDueAt: new Date(end).toISOString(),
    };
  expect(dropWindowOpen(d, start - 1)).toBe(false);
  expect(dropWindowOpen(d, start)).toBe(true);
  expect(dropWindowOpen(d, end - 1)).toBe(true);
  expect(dropWindowOpen(d, end)).toBe(false);
  expect(dropWindowOpen(d, NaN)).toBe(false);
  for (let n = -100; n <= 100; n++)
    expect(dropWindowOpen(d, start + n)).toBe(n >= 0);
});
