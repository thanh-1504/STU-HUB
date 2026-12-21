import { startOfVietnamDay } from '../utils/vietnam-day';

describe('startOfVietnamDay', () => {
  it.each([
    // 23:59:59 on 16 Dec in Vietnam
    ['2026-12-16T16:59:59.999Z', '2026-12-15T17:00:00.000Z'],
    // 00:00 on 17 Dec in Vietnam, still 16 Dec in UTC
    ['2026-12-16T17:00:00.000Z', '2026-12-16T17:00:00.000Z'],
  ])('%s belongs to the day starting at %s', (now, start) => {
    expect(startOfVietnamDay(new Date(now)).toISOString()).toBe(start);
  });
});
