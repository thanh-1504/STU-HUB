import { PrismaPg } from '@prisma/adapter-pg';
import { hash } from 'bcryptjs';
import { z } from 'zod';
import { BCRYPT_COST } from '../src/features/auth/auth.constants';
import { PG_SESSION_OPTIONS } from '../src/core/prisma/prisma.constants';
import { PrismaClient } from '../src/generated/prisma/client';

const FACULTIES = [
  { code: 'CNTT', name: 'Công nghệ thông tin', slug: 'cong-nghe-thong-tin' },
  { code: 'DDT', name: 'Điện - Điện tử', slug: 'dien-dien-tu' },
  { code: 'CK', name: 'Cơ khí', slug: 'co-khi' },
  { code: 'CNTP', name: 'Công nghệ thực phẩm', slug: 'cong-nghe-thuc-pham' },
  { code: 'XD', name: 'Xây dựng', slug: 'xay-dung' },
  { code: 'KTQT', name: 'Kinh tế - Quản trị', slug: 'kinh-te-quan-tri' },
  { code: 'DESIGN', name: 'Design', slug: 'design' },
  { code: 'DL', name: 'Du lịch', slug: 'du-lich' },
];

const SHARED_FACULTY = { code: 'CHUNG', name: 'Môn chung', slug: 'mon-chung' };

const SHARED_SUBJECTS = [
  { code: 'TOAN_CAO_CAP', name: 'Toán cao cấp', slug: 'toan-cao-cap' },
  { code: 'TRIET_HOC', name: 'Triết học', slug: 'triet-hoc' },
];

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL,
    options: PG_SESSION_OPTIONS,
  }),
});

async function main() {
  for (const { code, name, slug } of FACULTIES) {
    await prisma.faculty.upsert({
      where: { code },
      create: { code, name, slug },
      update: { name },
    });
  }

  const shared = await prisma.faculty.upsert({
    where: { code: SHARED_FACULTY.code },
    create: { ...SHARED_FACULTY, isGeneral: true },
    update: { name: SHARED_FACULTY.name },
  });

  for (const subject of SHARED_SUBJECTS) {
    await prisma.subject.upsert({
      where: { code: subject.code },
      create: { ...subject, kind: 'THEORY', facultyId: shared.id },
      update: {},
    });
  }

  if (process.env.SEED_ADMIN_EMAIL) {
    const email = z
      .email({ error: 'SEED_ADMIN_EMAIL is not a valid email' })
      .parse(process.env.SEED_ADMIN_EMAIL.trim().toLowerCase());
    const password = z
      .string({
        error: 'SEED_ADMIN_PASSWORD is required with SEED_ADMIN_EMAIL',
      })
      .min(1, {
        error: 'SEED_ADMIN_PASSWORD is required with SEED_ADMIN_EMAIL',
      })
      .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, {
        error: 'SEED_ADMIN_PASSWORD must be at most 72 bytes',
      })
      .parse(process.env.SEED_ADMIN_PASSWORD);
    const passwordHash = await hash(password, BCRYPT_COST);
    const now = new Date();
    await prisma.user.upsert({
      where: { email },
      create: {
        email,
        passwordHash,
        displayName: 'Admin',
        role: 'ADMIN',
        emailVerifiedAt: now,
      },
      // ACTIVE too: the way back in when this account was banned.
      update: {
        role: 'ADMIN',
        status: 'ACTIVE',
        passwordHash,
        emailVerifiedAt: now,
      },
    });
    console.log('Admin account ready');
  } else {
    console.log('SEED_ADMIN_EMAIL is empty: no admin created');
  }

  const [faculties, subjects] = await Promise.all([
    prisma.faculty.count(),
    prisma.subject.count(),
  ]);
  console.log(`Seed done: ${faculties} faculties, ${subjects} subjects`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
