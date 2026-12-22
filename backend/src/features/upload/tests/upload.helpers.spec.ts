import { UPLOAD_RULES } from '../upload.constants';
import {
  extensionOf,
  findDeclaredType,
  findDetectedType,
  runWithLimit,
} from '../upload.helpers';

describe('upload helpers', () => {
  const { types } = UPLOAD_RULES.RESOURCE;

  it('reads the extension in lower case', () => {
    expect(extensionOf('De Thi.PDF')).toBe('pdf');
    expect(extensionOf('archive.tar.zip')).toBe('zip');
    expect(extensionOf('.pdf')).toBe('');
    expect(extensionOf('no-extension')).toBe('');
  });

  it.each([
    ['application/pdf', 'de-thi.pdf', 'PDF'],
    ['image/jpeg', 'anh.jpeg', 'IMAGE'],
    ['application/x-zip-compressed', 'bai-lab.zip', 'ZIP'],
    ['APPLICATION/ZIP', 'bai-lab.zip', 'ZIP'],
  ])('accepts the declared type %s for %s', (mime, name, kind) => {
    expect(findDeclaredType(types, mime, name)?.kind).toBe(kind);
  });

  it.each([
    ['application/pdf', 'de-thi.docx'],
    ['application/x-msdownload', 'virus.exe'],
    ['', 'de-thi.pdf'],
    ['text/plain', 'ghi-chu.txt'],
  ])('refuses the declared type %s for %s', (mime, name) => {
    expect(findDeclaredType(types, mime, name)).toBeUndefined();
  });

  it('matches the detected type with the extension', () => {
    expect(findDetectedType(types, 'image/jpeg', 'anh.jpg')?.mimeType).toBe(
      'image/jpeg',
    );
    // A renamed program is detected for what it is.
    expect(
      findDetectedType(types, 'application/x-msdownload', 'de-thi.pdf'),
    ).toBeUndefined();
    expect(findDetectedType(types, 'image/png', 'anh.jpg')).toBeUndefined();
    expect(findDetectedType(types, undefined, 'de-thi.pdf')).toBeUndefined();
  });

  it.each([
    'application/java-archive',
    'application/vnd.android.package-archive',
  ])('takes a .zip detected as %s for a plain ZIP', (mime) => {
    expect(findDetectedType(types, mime, 'bai-lab.zip')).toMatchObject({
      kind: 'ZIP',
      mimeType: 'application/zip',
    });
    expect(findDetectedType(types, mime, 'ghi-chu.docx')).toBeUndefined();
    expect(findDetectedType(types, mime, 'app.jar')).toBeUndefined();
    expect(findDetectedType(types, mime, 'app.apk')).toBeUndefined();
  });

  it('lets the content alone decide for solution images', () => {
    const images = UPLOAD_RULES.SOLUTION_IMAGE.types;
    expect(findDetectedType(images, 'image/webp')?.mimeType).toBe('image/webp');
    expect(findDetectedType(images, 'application/pdf')).toBeUndefined();
    expect(findDetectedType(images, 'image/svg+xml')).toBeUndefined();
    expect(findDeclaredType(images, 'image/png', 'bai.png')).toBeDefined();
    expect(
      findDeclaredType(images, 'application/pdf', 'bai.pdf'),
    ).toBeUndefined();
  });

  it('runs at most `limit` jobs at a time and keeps the results in order', async () => {
    let running = 0;
    let peak = 0;
    const results = await runWithLimit([1, 2, 3, 4, 5], 2, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 10 - n));
      running--;
      return n * 10;
    });

    expect(peak).toBe(2);
    expect(results).toEqual([10, 20, 30, 40, 50]);
  });

  it('starts nothing after a failure, waits for running jobs, then throws', async () => {
    const started: number[] = [];
    const finished: number[] = [];
    const run = runWithLimit([1, 2, 3, 4, 5], 2, async (n) => {
      started.push(n);
      if (n === 1) throw new Error('one');
      await new Promise((resolve) => setTimeout(resolve, 5));
      finished.push(n);
      return n;
    });

    await expect(run).rejects.toThrow('one');
    expect(started).toEqual([1, 2]);
    // The caller cleans up after the throw, so running work must be over by then.
    expect(finished).toEqual([2]);
  });
});
