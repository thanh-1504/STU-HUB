import { ERROR_DEFINITIONS, ErrorCode } from './error-code';

export interface FieldIssue {
  field: string;
  issue: string;
}

export type ErrorDetails = FieldIssue[] | Record<string, unknown>;

/** The only exception services throw. The global filter turns it into the error envelope. */
export class AppException extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    readonly details?: ErrorDetails,
  ) {
    super(ERROR_DEFINITIONS[code].message);
    this.name = 'AppException';
    this.status = ERROR_DEFINITIONS[code].status;
  }
}
