import { it, expect } from 'vitest';
import { DropAdmission } from './admission';
it('bounds verifier pressure per owner and memory capacity, then frees expired windows', () => {
  const gate = new DropAdmission(2);
  gate.take('owner', 2, 0);
  gate.take('owner', 2, 1);
  expect(() => gate.take('owner', 2, 2)).toThrow();
  gate.take('other', 2, 3);
  expect(() => gate.take('third', 2, 4)).toThrow();
  expect(() => gate.take('third', 2, 60004)).not.toThrow();
});
