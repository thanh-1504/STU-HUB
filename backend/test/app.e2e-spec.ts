import { Body, Controller, Get, Module, Post, Query } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { createZodDto } from 'nestjs-zod';
import request from 'supertest';
import { z } from 'zod';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { HealthRepository } from '../src/core/health/health.repository';
import { Public } from '../src/shared/decorators/public.decorator';
import { Paginated, paginationShape } from '../src/shared/utils/pagination';

class SampleDto extends createZodDto(z.strictObject({ name: z.string() })) {}
class SampleQueryDto extends createZodDto(z.strictObject(paginationShape)) {}

// Stands in for a real feature, to exercise the global pipe, filter and interceptor.
@Public()
@Controller('sample')
class SampleController {
  @Post()
  create(@Body() dto: SampleDto) {
    return dto;
  }

  @Get()
  list(@Query() query: SampleQueryDto) {
    return new Paginated(['a'], 41, query);
  }

  @Get('empty')
  empty() {}

  @Get('crash')
  crash() {
    throw new Error('secret detail');
  }
}

@Module({ imports: [AppModule], controllers: [SampleController] })
class TestAppModule {}

describe('App (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [TestAppModule],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    app.useLogger(false);
    setupApp(app);
    await app.init();
  });

  afterAll(() => app.close());
  afterEach(() => jest.restoreAllMocks());

  const http = () => request(app.getHttpServer());

  describe('GET /health', () => {
    it('is ok when the database answers', async () => {
      const res = await http().get('/api/v1/health').expect(200);
      expect(res.body).toEqual({ success: true, data: { status: 'ok' } });
    });

    it('is 503 when the database does not', async () => {
      jest
        .spyOn(app.get(HealthRepository), 'ping')
        .mockRejectedValue(new Error('secret host'));
      const res = await http().get('/api/v1/health').expect(503);
      expect(res.body).toMatchObject({
        success: false,
        error: { code: 'SERVICE_UNAVAILABLE' },
      });
      expect(res.text).not.toContain('secret');
    });
  });

  describe('envelope', () => {
    it('moves pagination into meta', async () => {
      const res = await http().get('/api/v1/sample?page=2').expect(200);
      expect(res.body).toEqual({
        success: true,
        data: ['a'],
        meta: { page: 2, pageSize: 20, total: 41, totalPages: 3 },
      });
    });

    it('returns data: null when there is nothing to return', async () => {
      const res = await http().get('/api/v1/sample/empty').expect(200);
      expect(res.body).toEqual({ success: true, data: null });
    });
  });

  describe('errors', () => {
    it('unknown route', async () => {
      const res = await http().get('/api/v1/nope').expect(404);
      expect(res.body).toEqual({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Không tìm thấy nội dung' },
      });
      expect(res.headers['x-request-id']).toBeDefined();
    });

    it('malformed JSON', async () => {
      const res = await http()
        .post('/api/v1/sample')
        .set('Content-Type', 'application/json')
        .send('{"name":')
        .expect(400);
      expect(res.body).toMatchObject({
        success: false,
        error: { code: 'VALIDATION_FAILED' },
      });
    });

    it('names invalid and unknown fields', async () => {
      const res = await http()
        .post('/api/v1/sample')
        .send({ name: 1, role: 'ADMIN' })
        .expect(400);
      expect(res.body).toMatchObject({
        error: {
          code: 'VALIDATION_FAILED',
          details: [
            { field: 'name', issue: 'invalid_type' },
            { field: 'role', issue: 'unrecognized_keys' },
          ],
        },
      });
    });

    it('refuses a page size over the maximum', () =>
      http().get('/api/v1/sample?pageSize=51').expect(400));

    it('hides the cause of an unexpected error', async () => {
      const res = await http().get('/api/v1/sample/crash').expect(500);
      expect(res.body).toMatchObject({ error: { code: 'INTERNAL_ERROR' } });
      expect(res.text).not.toContain('secret');
    });
  });

  describe('X-Request-Id', () => {
    it('echoes a safe id and replaces an unsafe one', async () => {
      const safe = await http()
        .get('/api/v1/health')
        .set('X-Request-Id', 'abc-1');
      expect(safe.headers['x-request-id']).toBe('abc-1');

      const unsafe = await http()
        .get('/api/v1/health')
        .set('X-Request-Id', 'a b');
      expect(unsafe.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });
  });
});
