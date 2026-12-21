import { emailSchema, passwordSchema } from '../dto/fields';

describe('passwordSchema (BUSINESS_RULES.md §2)', () => {
  it.each([
    ['letters, digit, special', 'matkhau1!'],
    ['Vietnamese letters', 'Mậtkhẩu1@'],
    ['space is allowed but is not the special character', 'mat khau1#'],
    ['exactly 72 bytes', `a1!${'x'.repeat(69)}`],
  ])('accepts %s', (_case, value) => {
    expect(passwordSchema.safeParse(value).success).toBe(true);
  });

  it.each([
    ['7 characters', 'abcd1!x'],
    ['no digit', 'matkhau!!'],
    ['no letter', '12345678!'],
    ['no special character', 'matkhau12'],
    ['a space is not a special character', 'mat khau1'],
    ['73 bytes', `a1!${'x'.repeat(70)}`],
    ['under 72 characters but over 72 bytes', `a1!${'ệ'.repeat(24)}`],
  ])('refuses %s', (_case, value) => {
    expect(passwordSchema.safeParse(value).success).toBe(false);
  });
});

describe('emailSchema', () => {
  it('trims and lowercases', () => {
    expect(emailSchema.parse('  An@Example.COM ')).toBe('an@example.com');
  });

  it('refuses a value that is not an email', () => {
    expect(emailSchema.safeParse('an@').success).toBe(false);
  });
});
