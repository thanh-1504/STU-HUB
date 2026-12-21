import { JwtService } from '@nestjs/jwt';
import type { Tx } from '../../../core/prisma/prisma.types';
import { TransactionService } from '../../../core/prisma/transaction.service';
import { ErrorCode } from '../../../shared/errors/error-code';
import { RefreshTokenRepository } from '../refresh-token.repository';
import { TokenService } from '../token.service';
import { expectAppError, hashing } from './test-helpers';

const NOW = new Date('2026-12-17T08:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const LATER = new Date('2027-01-01T00:00:00.000Z');
const tx = {} as Tx;

function setup(
  row: { revokedAt: Date | null; expiresAt?: Date } | null,
  familyActive = true,
) {
  const stored = row && {
    id: 'rt-1',
    userId: 'user-1',
    familyId: 'family-1',
    expiresAt: row.expiresAt ?? LATER,
    revokedAt: row.revokedAt,
  };
  const repository = {
    findByHash: jest.fn().mockResolvedValue(stored),
    lockFamily: jest.fn(),
    create: jest.fn().mockResolvedValue({ id: 'rt-2' }),
    hasActiveInFamily: jest.fn().mockResolvedValue(familyActive),
    revokeFamily: jest.fn(),
    revokeAllOfUser: jest.fn(),
  };
  const transactions = {
    run: jest.fn((work: (t: Tx) => Promise<unknown>) => work(tx)),
  };
  const service = new TokenService(
    new JwtService({ secret: 'test-jwt-secret-0123456789abcdefghijkl' }),
    hashing(),
    repository as unknown as RefreshTokenRepository,
    transactions as unknown as TransactionService,
  );
  return { repository, service };
}

describe('TokenService.rotate', () => {
  it('replaces an active token with a new one in the same family', async () => {
    const { repository, service } = setup({ revokedAt: null });

    const session = await service.rotate('old-token', 'ua', NOW);

    expect(session).toMatchObject({ userId: 'user-1', familyId: 'family-1' });
    expect(session.refreshToken).not.toBe('old-token');
    expect(repository.lockFamily).toHaveBeenCalledWith(tx, 'family-1');
    expect(repository.revokeFamily).toHaveBeenCalledWith('family-1', NOW, tx);
    expect(repository.create).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ familyId: 'family-1', userId: 'user-1' }),
    );
  });

  it('accepts a just-replaced token within 10 seconds while the family is signed in', async () => {
    const { repository, service } = setup({ revokedAt: ago(9_000) }, true);
    await expect(service.rotate('old-token', 'ua', NOW)).resolves.toMatchObject(
      {
        familyId: 'family-1',
      },
    );
    expect(repository.create).toHaveBeenCalled();
  });

  it('treats a replaced token after 10 seconds as stolen and revokes the family', async () => {
    const { repository, service } = setup({ revokedAt: ago(11_000) }, true);
    await expectAppError(
      service.rotate('old-token', 'ua', NOW),
      ErrorCode.REFRESH_TOKEN_INVALID,
    );
    expect(repository.revokeFamily).toHaveBeenCalledWith('family-1', NOW, tx);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('refuses a token of a signed-out family even within 10 seconds', async () => {
    const { repository, service } = setup({ revokedAt: ago(2_000) }, false);
    await expectAppError(
      service.rotate('old-token', 'ua', NOW),
      ErrorCode.REFRESH_TOKEN_INVALID,
    );
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('refuses an expired token', async () => {
    const { repository, service } = setup({
      revokedAt: null,
      expiresAt: ago(1),
    });
    await expectAppError(
      service.rotate('old-token', 'ua', NOW),
      ErrorCode.REFRESH_TOKEN_INVALID,
    );
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('still revokes the family when a replaced token comes back after it expired', async () => {
    const { repository, service } = setup({
      revokedAt: ago(60_000),
      expiresAt: ago(1),
    });
    await expectAppError(
      service.rotate('old-token', 'ua', NOW),
      ErrorCode.REFRESH_TOKEN_INVALID,
    );
    expect(repository.revokeFamily).toHaveBeenCalledWith('family-1', NOW, tx);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('refuses an unknown token', async () => {
    const { service } = setup(null);
    await expectAppError(
      service.rotate('nope', 'ua', NOW),
      ErrorCode.REFRESH_TOKEN_INVALID,
    );
  });
});

describe('TokenService.signAccessToken', () => {
  it('carries only the user id and role', () => {
    const { service } = setup(null);
    const token = service.signAccessToken({ id: 'user-1', role: 'USER' });
    const payload: unknown = new JwtService().decode(token);
    expect(Object.keys(payload as object).sort()).toEqual([
      'iat',
      'role',
      'sub',
    ]);
    expect(payload).toMatchObject({ sub: 'user-1', role: 'USER' });
  });
});
