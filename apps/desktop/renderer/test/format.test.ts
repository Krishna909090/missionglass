import { expect, it } from 'vitest';
import { median } from '../src/format';

it('finds the median of any number of values, in any order', () => {
  expect(median([])).toBeUndefined();
  expect(median([7])).toBe(7);
  expect(median([3600, 1300])).toBe(2450);
  expect(median([10, 9, 100])).toBe(10);
  expect(median([4, 1, 3, 2])).toBe(2.5);
});
