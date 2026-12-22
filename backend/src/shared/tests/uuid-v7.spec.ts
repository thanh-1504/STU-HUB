import { uuidV7 } from '../utils/uuid-v7';

describe('uuidV7', () => {
  it('makes a version 7 UUID with the RFC 4122 variant', () => {
    expect(uuidV7()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('sorts by the time it was made', () => {
    const now = Date.now();
    const ids = [uuidV7(now + 2), uuidV7(now), uuidV7(now + 1)];
    expect([...ids].sort()).toEqual([ids[1], ids[2], ids[0]]);
  });
});
