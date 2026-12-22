import { toExcerpt } from '../moderation.helpers';

describe('toExcerpt', () => {
  it('puts a short text on one line', () => {
    expect(toExcerpt('**Câu 1.**\n\n  Đáp án')).toBe('**Câu 1.** Đáp án');
  });

  it('cuts a long text without breaking an emoji', () => {
    expect(toExcerpt('😀'.repeat(201))).toBe(`${'😀'.repeat(200)}…`);
    expect(toExcerpt('a'.repeat(200))).toBe('a'.repeat(200));
  });
});
