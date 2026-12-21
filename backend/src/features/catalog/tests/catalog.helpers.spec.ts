import { toPlainText, toSlug } from '../catalog.helpers';

describe('toPlainText', () => {
  it.each([
    ['Toán cao cấp', 'toan cao cap'],
    ['Điện tử số', 'dien tu so'],
    ['Đồ án'.normalize('NFD'), 'do an'],
    ['TOAN_CAO_CAP', 'toan_cao_cap'],
  ])('%s → %s', (text, expected) => {
    expect(toPlainText(text)).toBe(expected);
  });
});

describe('toSlug', () => {
  it.each([
    ['Lập trình Web', 'lap-trinh-web'],
    ['  Điện - Điện tử (phần 2) ', 'dien-dien-tu-phan-2'],
    ['Lập trình C', 'lap-trinh-c'],
    ['Lập trình C++', 'lap-trinh-c-plus-plus'],
    ['Lập trình C#', 'lap-trinh-c-sharp'],
    ['???', ''],
  ])('%s → %s', (name, expected) => {
    expect(toSlug(name)).toBe(expected);
  });
});
