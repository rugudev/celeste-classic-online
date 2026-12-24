import { describe, expect, it } from 'vitest';
import { formatDay } from '../src/ui/records-sheet.ts';

describe('formatDay', () => {
  const now = new Date(2026, 0, 1, 0, 30).getTime();

  it('names today and yesterday by the calendar, not by hours', () => {
    expect(formatDay(new Date(2026, 0, 1, 0, 5).getTime(), now)).toBe('Today');
    expect(formatDay(new Date(2025, 11, 31, 23, 55).getTime(), now)).toBe('Yesterday');
  });

  it('gives the date before that, with the year if it is another', () => {
    expect(formatDay(new Date(2025, 11, 21).getTime(), now)).toBe('21 Dec 2025');
    const later = new Date(2026, 5, 20).getTime();
    expect(formatDay(new Date(2026, 5, 2).getTime(), later)).toBe('2 Jun');
  });
});
