import { randomBytes } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';

/** CRC-32 as ZIP needs it. */
function crc32(data: Buffer): number {
  let crc = ~0;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return ~crc >>> 0;
}

/** A small, real ZIP archive (deflated entries), enough for type detection. */
export function zipOf(entries: Record<string, string | Buffer>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const packed = deflateRawSync(raw);
    const fileName = Buffer.from(name);
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(fileName.length, 26);
    locals.push(local, fileName, packed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(fileName.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, fileName);

    offset += local.length + fileName.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries ? Object.keys(entries).length : 0, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const officeTypes = (main: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/x.xml" ContentType="application/vnd.openxmlformats-officedocument.${main}+xml"/></Types>`;

/** Each call returns different bytes, so files never collide with earlier test runs. */
export const testFiles = {
  pdf: () => Buffer.concat([Buffer.from('%PDF-1.4\n'), randomBytes(64)]),
  jpeg: () =>
    Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
      Buffer.from('JFIF\0'),
      randomBytes(64),
    ]),
  png: () =>
    Buffer.concat([
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64',
      ),
      randomBytes(16),
    ]),
  zip: () =>
    zipOf({
      'bai-lab.c': `int main() { return 0; } // ${randomBytes(8).toString('hex')}`,
    }),
  docx: () =>
    zipOf({
      '[Content_Types].xml': officeTypes('wordprocessingml.document.main'),
      'word/document.xml': `<w:document>${randomBytes(8).toString('hex')}</w:document>`,
    }),
  pptx: () =>
    zipOf({
      '[Content_Types].xml': officeTypes('presentationml.presentation.main'),
      'ppt/presentation.xml': `<p:presentation>${randomBytes(8).toString('hex')}</p:presentation>`,
    }),
  /** Some tools write the pictures before [Content_Types].xml. */
  docxPictureFirst: () =>
    zipOf({
      'word/media/image1.png': randomBytes(2 * 1024 * 1024),
      '[Content_Types].xml': officeTypes('wordprocessingml.document.main'),
      'word/document.xml': '<w:document/>',
    }),
  pptxPictureFirst: () =>
    zipOf({
      'ppt/media/image1.png': randomBytes(2 * 1024 * 1024),
      '[Content_Types].xml': officeTypes('presentationml.presentation.main'),
      'ppt/presentation.xml': '<p:presentation/>',
    }),
  androidLab: () =>
    zipOf({
      'app/src/Main.java': `class Main {} // ${randomBytes(8).toString('hex')}`,
      'app/build/classes.dex': 'dex',
    }),
  javaLab: () =>
    zipOf({
      'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0',
      'Main.java': `class Main {} // ${randomBytes(8).toString('hex')}`,
    }),
  exe: () =>
    Buffer.concat([Buffer.from('MZ'), Buffer.alloc(62), randomBytes(64)]),
};
