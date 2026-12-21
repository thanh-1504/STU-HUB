import { LoginAttemptsService } from '../login-attempts.service';

describe('LoginAttemptsService', () => {
  const service = new LoginAttemptsService();
  afterAll(() => service.onModuleDestroy());

  it('allows 10 attempts, then blocks the email for the rest of 15 minutes', () => {
    const start = 1_000_000;
    for (let i = 0; i < 10; i++) {
      expect(service.reserve('a@b.vn', start)).toBe(0);
    }
    expect(service.reserve('a@b.vn', start + 60_000)).toBe(14 * 60);
    expect(service.reserve('other@b.vn', start)).toBe(0);
    expect(service.reserve('a@b.vn', start + 15 * 60_000)).toBe(0);
  });

  it('forgets the attempts after a successful sign-in', () => {
    for (let i = 0; i < 10; i++) service.reserve('c@b.vn');
    service.clear('c@b.vn');
    expect(service.reserve('c@b.vn')).toBe(0);
  });
});
