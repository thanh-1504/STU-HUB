import { RecentViewsService } from '../recent-views.service';
import { MAX_RECENT_VIEWS } from '../resources.constants';

const chrome = { ip: '10.0.0.1', userAgent: 'Chrome' };
const noon = new Date('2026-12-22T05:00:00Z');

describe('RecentViewsService', () => {
  it('counts a viewer once per resource', () => {
    const views = new RecentViewsService();
    expect(views.reserve('r-1', chrome, noon)).toBe(true);
    expect(views.reserve('r-1', chrome, noon)).toBe(false);
    expect(views.reserve('R-1', chrome, noon)).toBe(false);
    expect(views.reserve('r-2', chrome, noon)).toBe(true);
  });

  it('tells viewers apart by address and by browser', () => {
    const views = new RecentViewsService();
    views.reserve('r-1', chrome, noon);
    expect(
      views.reserve('r-1', { ...chrome, userAgent: 'Firefox' }, noon),
    ).toBe(true);
    expect(views.reserve('r-1', { ...chrome, ip: '10.0.0.2' }, noon)).toBe(
      true,
    );
  });

  it('starts again at midnight in Vietnam, not in UTC', () => {
    const views = new RecentViewsService();
    views.reserve('r-1', chrome, new Date('2026-12-22T16:59:59Z'));
    expect(views.reserve('r-1', chrome, new Date('2026-12-22T17:00:00Z'))).toBe(
      true,
    );
    expect(views.reserve('r-1', chrome, new Date('2026-12-23T00:00:01Z'))).toBe(
      false,
    );
  });

  it('counts again after a release', () => {
    const views = new RecentViewsService();
    views.reserve('r-1', chrome, noon);
    views.release('r-1', chrome);
    expect(views.reserve('r-1', chrome, noon)).toBe(true);
  });

  it('forgets only the oldest view when it is full', () => {
    const views = new RecentViewsService();
    for (let i = 0; i <= MAX_RECENT_VIEWS; i++) {
      views.reserve(`r-${i}`, chrome, noon);
    }
    expect(views.reserve('r-2', chrome, noon)).toBe(false);
    expect(views.reserve('r-0', chrome, noon)).toBe(true);
  });
});
