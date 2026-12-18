import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

/**
 * Stable error codes returned to clients. The Flutter app localizes messages
 * from these codes, so the codes must not change without a client change.
 */
export const ERROR_CODES: Record<number, string> = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
  503: 'SERVICE_UNAVAILABLE',
};

export interface ApiErrorBody {
  statusCode: number;
  code: string;
  message: string;
  details?: string[];
  path: string;
  requestId?: string;
  timestamp: string;
}

/**
 * Converts every error to one JSON shape:
 * { statusCode, code, message, details?, path, requestId?, timestamp }.
 * Unexpected errors log the stack on the server and return a generic message
 * without internal details.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();
    const requestId =
      typeof request.headers['x-request-id'] === 'string'
        ? request.headers['x-request-id']
        : undefined;
    const path = request.originalUrl ?? request.url;

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      const record =
        typeof payload === 'object' && payload !== null
          ? (payload as Record<string, unknown>)
          : undefined;

      let message = exception.message;
      let details: string[] | undefined;
      let code = typeof record?.code === 'string' ? record.code : undefined;

      if (typeof payload === 'string') {
        message = payload;
      } else if (record) {
        const bodyMessage = record.message;
        if (Array.isArray(bodyMessage)) {
          details = bodyMessage.map((item) => String(item));
          message = 'Validation failed';
          code ??= 'VALIDATION_ERROR';
        } else if (typeof bodyMessage === 'string') {
          message = bodyMessage;
        }
      }

      code ??= ERROR_CODES[status] ?? 'ERROR';

      const body: ApiErrorBody = {
        statusCode: status,
        code,
        message,
        ...(details ? { details } : {}),
        path,
        ...(requestId ? { requestId } : {}),
        timestamp: new Date().toISOString(),
      };

      response.status(status).json(body);
      return;
    }

    this.logger.error(
      `Unhandled error on ${request.method} ${path}: ${
        exception instanceof Error
          ? (exception.stack ?? exception.message)
          : String(exception)
      }`,
    );

    const body: ApiErrorBody = {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
      path,
      ...(requestId ? { requestId } : {}),
      timestamp: new Date().toISOString(),
    };

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json(body);
  }
}
