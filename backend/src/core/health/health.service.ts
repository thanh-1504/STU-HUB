import { Injectable, Logger } from '@nestjs/common';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import { HealthRepository } from './health.repository';

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(private readonly repository: HealthRepository) {}

  async check() {
    try {
      await this.repository.ping();
    } catch (error) {
      this.logger.error(
        'database unreachable',
        error instanceof Error ? error.stack : String(error),
      );
      throw new AppException(ErrorCode.SERVICE_UNAVAILABLE);
    }
    return { status: 'ok' };
  }
}
