import type { PrismaService } from '../prisma.service';
import type { Tx } from '../prisma.types';
import { TransactionService } from '../transaction.service';

function setup() {
  const steps: string[] = [];
  const prisma = {
    $transaction: async (work: (tx: Tx) => Promise<unknown>) => {
      const result = await work({} as Tx);
      steps.push('commit');
      return result;
    },
  };
  const service = new TransactionService(prisma as unknown as PrismaService);
  return { service, steps };
}

describe('TransactionService.afterCommit', () => {
  it('runs the callback after the commit', async () => {
    const { service, steps } = setup();
    const result = await service.run((tx) => {
      service.afterCommit(tx, () => steps.push('signal'));
      steps.push('work');
      return Promise.resolve('saved');
    });
    expect(result).toBe('saved');
    expect(steps).toEqual(['work', 'commit', 'signal']);
  });

  it('forgets the callback after a rollback', async () => {
    const { service, steps } = setup();
    const failing = service.run((tx) => {
      service.afterCommit(tx, () => steps.push('signal'));
      return Promise.reject(new Error('rollback'));
    });
    await expect(failing).rejects.toThrow('rollback');
    expect(steps).toEqual([]);
  });

  it('still succeeds, and runs the others, when a callback fails', async () => {
    const { service, steps } = setup();
    const saved = service.run((tx) => {
      service.afterCommit(tx, () => {
        throw new Error('socket');
      });
      service.afterCommit(tx, () => steps.push('second'));
      return Promise.resolve('saved');
    });
    await expect(saved).resolves.toBe('saved');
    expect(steps).toEqual(['commit', 'second']);
  });

  it('refuses a client that is not one of its transactions', () => {
    const { service } = setup();
    expect(() => service.afterCommit({} as Tx, () => undefined)).toThrow();
  });
});
