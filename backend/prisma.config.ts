import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Prisma commands run outside NestJS and don't read .env by themselves.
config({ quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'ts-node prisma/seed.ts',
  },
  // Not env('DATABASE_URL'): `prisma generate` must also work without a database.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
