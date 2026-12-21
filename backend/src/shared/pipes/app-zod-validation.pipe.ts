import { createZodValidationPipe } from 'nestjs-zod';
import { ZodError } from 'zod';
import { AppException, FieldIssue } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-code';

export function toFieldIssues(error: ZodError): FieldIssue[] {
  return error.issues.flatMap((issue): FieldIssue[] => {
    // An unknown field is reported on its parent; name the field itself.
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({
        field: [...issue.path, key].join('.'),
        issue: issue.code,
      }));
    }
    return [{ field: issue.path.join('.'), issue: issue.code }];
  });
}

export const AppZodValidationPipe = createZodValidationPipe({
  createValidationException: (error: unknown) =>
    new AppException(
      ErrorCode.VALIDATION_FAILED,
      error instanceof ZodError ? toFieldIssues(error) : undefined,
    ),
});
