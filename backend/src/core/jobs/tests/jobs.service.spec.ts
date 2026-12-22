import type { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Env } from '../../../config/env';
import { JobsService } from '../jobs.service';

type Worker = (jobs: { id: string; data: unknown }[]) => Promise<void>;

const mockDb = { close: jest.fn() };
const mockOptions: unknown[] = [];
const mockBoss = {
  on: jest.fn(),
  removeAllListeners: jest.fn(),
  getDb: () => mockDb,
  start: jest.fn(),
  stop: jest.fn(),
  send: jest.fn(),
  createQueue: jest.fn(),
  updateQueue: jest.fn(),
  schedule: jest.fn(),
  work: jest.fn<Promise<string>, [string, Worker]>(),
};
jest.mock(
  'pg-boss',
  () =>
    function PgBoss(options: unknown) {
      mockOptions.push(options);
      return mockBoss;
    },
);

const serviceIn = (nodeEnv: string) =>
  new JobsService({
    get: (name: keyof Env) => (name === 'NODE_ENV' ? nodeEnv : 'postgres://x'),
  } as unknown as ConfigService<Env, true>);

function setup() {
  const handle = jest.fn().mockResolvedValue(undefined);
  const service = serviceIn('development');
  service.register({
    name: 'demo',
    schema: z.object({ id: z.string() }),
    handle,
  });
  return { service, handle };
}

describe('JobsService', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    for (const method of ['start', 'stop', 'send', 'createQueue'] as const) {
      mockBoss[method].mockResolvedValue(undefined);
    }
    mockDb.close.mockResolvedValue(undefined);
    mockOptions.length = 0;
  });

  // pg-boss refuses undefined settings, and then no job runs at all.
  it('gives pg-boss a value for every queue setting', async () => {
    const { service } = setup();
    await service.onApplicationBootstrap();
    const settings = {
      retryLimit: 0,
      retryDelay: 0,
      retryBackoff: false,
      expireInSeconds: 900,
    };
    expect(mockBoss.createQueue.mock.calls).toStrictEqual([
      ['demo', { policy: 'standard', ...settings }],
    ]);
    expect(mockBoss.updateQueue.mock.calls).toStrictEqual([['demo', settings]]);
  });

  it('limits the wait for a connection', async () => {
    await setup().service.onApplicationBootstrap();
    expect(mockOptions).toEqual([
      expect.objectContaining({ connectionTimeoutMillis: 5_000 }),
    ]);
  });

  it('lets a job that is waiting at the start send another job', async () => {
    const { service } = setup();
    mockBoss.work.mockImplementation(async () => {
      await service.send('demo', { id: 'next' });
      return 'worker';
    });
    await service.onApplicationBootstrap();
    expect(mockBoss.send).toHaveBeenCalledTimes(1);
    await expect(service.send('demo', {})).resolves.toBeUndefined();
  });

  it('checks the job data, and lets a failure reach pg-boss for a retry', async () => {
    const { service, handle } = setup();
    await service.onApplicationBootstrap();
    const worker = mockBoss.work.mock.calls[0][1];

    await worker([{ id: '1', data: { id: 5 } }]);
    expect(handle).not.toHaveBeenCalled();

    handle.mockRejectedValue(new Error('clamd down'));
    await expect(worker([{ id: '2', data: { id: 'a' } }])).rejects.toThrow(
      'clamd down',
    );
  });

  it('refuses jobs before the start and after the stop', async () => {
    const { service } = setup();
    await expect(service.send('demo', {})).rejects.toThrow('not running');
    await service.onApplicationBootstrap();
    await service.send('demo', { id: 'a' }, { singletonKey: 'a' });
    expect(mockBoss.send).toHaveBeenCalledWith(
      'demo',
      { id: 'a' },
      { singletonKey: 'a' },
    );
    await expect(service.send('other', {})).rejects.toThrow('unknown job');
    await service.onModuleDestroy();
    await expect(service.send('demo', {})).rejects.toThrow('not running');
  });

  it('tries again later when the database is down', async () => {
    jest.useFakeTimers();
    try {
      const { service } = setup();
      mockBoss.start.mockRejectedValueOnce(new Error('ECONNREFUSED'));
      await service.onApplicationBootstrap();
      await expect(service.send('demo', {})).rejects.toThrow('not running');
      expect(mockDb.close).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(30_000);
      await expect(service.send('demo', {})).resolves.toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });

  it('never starts in tests', async () => {
    await serviceIn('test').onApplicationBootstrap();
    expect(mockBoss.start).not.toHaveBeenCalled();
  });
});
