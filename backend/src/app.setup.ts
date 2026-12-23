import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import type { Env } from './config/env';
import { SocketIoAdapter } from './core/realtime/socket-io.adapter';
import {
  REQUEST_ID_HEADER,
  requestId,
} from './shared/middleware/request-id.middleware';

export function setupApp(app: NestExpressApplication) {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  app.set('trust proxy', config.get('TRUST_PROXY', { infer: true }));
  app.disable('x-powered-by');
  app.use(requestId);
  app.use(cookieParser());
  app.setGlobalPrefix('api/v1');
  app.enableCors({
    origin: config.get('FRONTEND_ORIGIN', { infer: true }),
    credentials: true,
    exposedHeaders: [REQUEST_ID_HEADER, 'Retry-After'],
  });
  app.useWebSocketAdapter(
    new SocketIoAdapter(app, config.get('FRONTEND_ORIGIN', { infer: true })),
  );
  app.enableShutdownHooks();

  if (config.get('NODE_ENV', { infer: true }) === 'development') {
    const options = new DocumentBuilder()
      .setTitle('STU HUB API')
      .setVersion('1')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('api/docs', app, () =>
      cleanupOpenApiDoc(SwaggerModule.createDocument(app, options)),
    );
  }
}
