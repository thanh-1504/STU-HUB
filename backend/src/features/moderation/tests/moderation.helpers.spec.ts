import { overallScanStatus } from '../moderation.helpers';

describe('overallScanStatus', () => {
  it.each([
    [['CLEAN', 'CLEAN'], 'CLEAN'],
    [['CLEAN', 'PENDING'], 'PENDING'],
    [['PENDING', 'INFECTED', 'CLEAN'], 'INFECTED'],
  ] as const)('%j → %s', (statuses, expected) => {
    expect(overallScanStatus([...statuses])).toBe(expected);
  });
});
