/**
 * Response Middleware Tests
 * Tests the response formatting functionality
 */
import { DbError } from '@repo/db/utils';
import { ServiceErrorCode } from '@repo/schemas';
import { extractPostgresErrorCause, ServiceError } from '@repo/service-core';
import * as Sentry from '@sentry/node';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    createErrorHandler,
    createErrorResponse,
    createSuccessResponse,
    responseFormattingMiddleware,
    sendFormattedResponse
} from '../../src/middlewares/response';
import { env } from '../../src/utils/env';

// Mock environment
vi.mock('../../src/utils/env', () => {
    const mockEnv = {
        API_RESPONSE_FORMAT_ENABLED: true,
        API_RESPONSE_INCLUDE_METADATA: true,
        API_RESPONSE_INCLUDE_REQUEST_ID: true,
        API_RESPONSE_API_VERSION: '1.0.0',
        API_RESPONSE_ERROR_MESSAGE: 'Internal server error'
    };

    const mockModule = {
        env: mockEnv,
        validateApiEnv: vi.fn(),
        getResponseConfig: () => ({
            formatEnabled: mockModule.env.API_RESPONSE_FORMAT_ENABLED ?? true,
            includeMetadata: mockModule.env.API_RESPONSE_INCLUDE_METADATA ?? true,
            // Version inclusion is derived: empty string disables, any non-empty string enables.
            includeVersion: (mockModule.env.API_RESPONSE_API_VERSION ?? '').length > 0,
            includeRequestId: mockModule.env.API_RESPONSE_INCLUDE_REQUEST_ID ?? true,
            apiVersion: mockModule.env.API_RESPONSE_API_VERSION ?? '1.0.0',
            errorMessage: mockModule.env.API_RESPONSE_ERROR_MESSAGE ?? 'Internal server error',
            includeTimestamp: mockModule.env.API_RESPONSE_INCLUDE_METADATA ?? true,
            successMessage: 'Success'
        })
    };

    return mockModule;
});

// Mock @repo/service-core to include ServiceError
vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual
    };
});

/** The generic text the mocked response config serves for a masked 5xx (HOS-2296). */
const GENERIC_5XX_MESSAGE = 'Internal server error';

describe('Response Middleware', () => {
    let app: Hono;

    beforeEach(() => {
        app = new Hono();
        app.use(responseFormattingMiddleware);
        app.onError(createErrorHandler());
        vi.clearAllMocks();
    });

    describe('responseFormattingMiddleware', () => {
        it('should format successful responses with metadata', async () => {
            app.get('/test', (c) => {
                return sendFormattedResponse(c, { message: 'success' });
            });

            const res = await app.request('/test');

            expect(res.status).toBe(200);
            const data = await res.json();
            expect(data.success).toBe(true);
            expect(data.data).toEqual({ message: 'success' });
            expect(data.metadata).toBeDefined();
            expect(data.metadata.timestamp).toBeDefined();
            expect(data.metadata.version).toBe('1.0.0');
        });

        it('should handle successful responses without metadata when disabled', async () => {
            // Mock env to disable metadata
            const originalIncludeMetadata = env.API_RESPONSE_INCLUDE_METADATA;
            const originalApiVersion = env.API_RESPONSE_API_VERSION;
            const originalIncludeRequestId = env.API_RESPONSE_INCLUDE_REQUEST_ID;

            // Temporarily disable metadata. API_RESPONSE_API_VERSION='' disables version inclusion.
            (env as any).API_RESPONSE_INCLUDE_METADATA = false;
            (env as any).API_RESPONSE_API_VERSION = '';
            (env as any).API_RESPONSE_INCLUDE_REQUEST_ID = false;

            try {
                app.get('/test-no-metadata', (c) => {
                    // Use a simple response to test the middleware formatting
                    return c.json({ message: 'success' });
                });

                const res = await app.request('/test-no-metadata');

                expect(res.status).toBe(200);
                const data = await res.json();
                expect(data.success).toBe(true);
                expect(data.data).toEqual({ message: 'success' });
                expect(data.metadata).toBeUndefined();
            } finally {
                // Restore original values
                (env as any).API_RESPONSE_INCLUDE_METADATA = originalIncludeMetadata;
                (env as any).API_RESPONSE_API_VERSION = originalApiVersion;
                (env as any).API_RESPONSE_INCLUDE_REQUEST_ID = originalIncludeRequestId;
            }
        });

        it('should format validation errors correctly', async () => {
            app.get('/validation-error', () => {
                const error = new Error('Validation failed');
                error.name = 'ValidationError';
                throw error;
            });

            const res = await app.request('/validation-error');

            expect(res.status).toBe(400);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('VALIDATION_ERROR');
            expect(data.error.message).toBe('Validation failed');
            expect(data.metadata).toBeDefined();
        });

        it('should format unauthorized errors correctly', async () => {
            app.get('/unauthorized', () => {
                const error = new Error('Access denied');
                error.name = 'UnauthorizedError';
                throw error;
            });

            const res = await app.request('/unauthorized');

            expect(res.status).toBe(401);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('UNAUTHORIZED');
            expect(data.error.message).toBe('Access denied');
        });

        it('should format forbidden errors correctly', async () => {
            app.get('/forbidden', () => {
                const error = new Error('Forbidden');
                error.name = 'ForbiddenError';
                throw error;
            });

            const res = await app.request('/forbidden');

            expect(res.status).toBe(403);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('FORBIDDEN');
            expect(data.error.message).toBe('Forbidden');
        });

        it('should format not found errors correctly', async () => {
            app.get('/not-found', () => {
                const error = new Error('Resource not found');
                error.name = 'NotFoundError';
                throw error;
            });

            const res = await app.request('/not-found');

            expect(res.status).toBe(404);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('NOT_FOUND');
            expect(data.error.message).toBe('Resource not found');
        });

        it('should format conflict errors correctly using ServiceError', async () => {
            // Import ServiceError for this test
            const { ServiceError } = await import('@repo/service-core');
            const { ServiceErrorCode } = await import('@repo/schemas');

            app.get('/conflict', () => {
                throw new ServiceError(ServiceErrorCode.ALREADY_EXISTS, 'Already exists');
            });

            const res = await app.request('/conflict');

            expect(res.status).toBe(409);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('ALREADY_EXISTS');
            expect(data.error.message).toBe('Already exists');
        });

        it('should format not implemented errors correctly using ServiceError', async () => {
            // Import ServiceError for this test
            const { ServiceError } = await import('@repo/service-core');
            const { ServiceErrorCode } = await import('@repo/schemas');

            app.get('/not-implemented', () => {
                throw new ServiceError(ServiceErrorCode.NOT_IMPLEMENTED, 'Not implemented');
            });

            const res = await app.request('/not-implemented');

            expect(res.status).toBe(501);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('NOT_IMPLEMENTED');
            // HOS-2296: a 5xx never echoes the real message (the mocked response config's generic text).
            expect(data.error.message).toBe(GENERIC_5XX_MESSAGE);
        });

        it('should format LIMIT_REACHED ServiceError with details preserved (regression: SPEC-143 Finding #10)', async () => {
            const { ServiceError } = await import('@repo/service-core');
            const { ServiceErrorCode } = await import('@repo/schemas');

            app.get('/at-limit', () => {
                throw new ServiceError(
                    ServiceErrorCode.LIMIT_REACHED,
                    'Has alcanzado el límite de 1 alojamientos. Actualiza tu plan para obtener más.',
                    {
                        limitKey: 'max_accommodations',
                        currentCount: 1,
                        maxAllowed: 1,
                        usagePercent: 100,
                        upgradeAudience: 'host'
                    }
                );
            });

            const res = await app.request('/at-limit');

            expect(res.status).toBe(403);
            const data = await res.json();
            expect(data.success).toBe(false);
            // Code MUST be the structured LIMIT_REACHED, not a generic FORBIDDEN
            expect(data.error.code).toBe('LIMIT_REACHED');
            expect(data.error.message).toBe(
                'Has alcanzado el límite de 1 alojamientos. Actualiza tu plan para obtener más.'
            );
            // details MUST be a structured object at the top of the error envelope,
            // NOT a JSON-stringified payload nested inside `error.message`
            expect(data.error.details).toMatchObject({
                limitKey: 'max_accommodations',
                currentCount: 1,
                maxAllowed: 1,
                usagePercent: 100,
                upgradeAudience: 'host'
            });
        });

        it('should format ENTITLEMENT_REQUIRED ServiceError with details preserved', async () => {
            const { ServiceError } = await import('@repo/service-core');
            const { ServiceErrorCode } = await import('@repo/schemas');

            app.get('/no-entitlement', () => {
                throw new ServiceError(
                    ServiceErrorCode.ENTITLEMENT_REQUIRED,
                    'Tu plan no incluye esta funcionalidad.',
                    {
                        entitlement: 'can_use_rich_description',
                        upgradeUrl: '/billing/plans'
                    }
                );
            });

            const res = await app.request('/no-entitlement');

            expect(res.status).toBe(403);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('ENTITLEMENT_REQUIRED');
            expect(data.error.details).toMatchObject({
                entitlement: 'can_use_rich_description',
                upgradeUrl: '/billing/plans'
            });
        });

        it('should map PROVIDER_ERROR to HTTP 502 with correct code', async () => {
            const { ServiceError } = await import('@repo/service-core');
            const { ServiceErrorCode } = await import('@repo/schemas');

            app.get('/provider-error', () => {
                throw new ServiceError(
                    ServiceErrorCode.PROVIDER_ERROR,
                    'Payment provider returned an unexpected error',
                    { retryAfter: 30 }
                );
            });

            const res = await app.request('/provider-error');

            expect(res.status).toBe(502);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('PROVIDER_ERROR');
            // HOS-2296: a 5xx never echoes the real message (the mocked response config's generic text).
            expect(data.error.message).toBe(GENERIC_5XX_MESSAGE);
        });

        it('should map PROVIDER_RATE_LIMITED to HTTP 503 with correct code', async () => {
            const { ServiceError } = await import('@repo/service-core');
            const { ServiceErrorCode } = await import('@repo/schemas');

            app.get('/provider-rate-limited', () => {
                throw new ServiceError(
                    ServiceErrorCode.PROVIDER_RATE_LIMITED,
                    'Payment provider is throttling requests',
                    { retryAfter: 60 }
                );
            });

            const res = await app.request('/provider-rate-limited');

            expect(res.status).toBe(503);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('PROVIDER_RATE_LIMITED');
            // HOS-2296: a 5xx never echoes the real message (the mocked response config's generic text).
            expect(data.error.message).toBe(GENERIC_5XX_MESSAGE);
        });

        it('should emit Retry-After header for PROVIDER_RATE_LIMITED with retryAfter detail (SPEC-149)', async () => {
            const { ServiceError } = await import('@repo/service-core');
            const { ServiceErrorCode } = await import('@repo/schemas');

            app.get('/provider-rate-limited-header', () => {
                throw new ServiceError(
                    ServiceErrorCode.PROVIDER_RATE_LIMITED,
                    'Payment provider is throttling',
                    { provider: 'payment-provider', operation: 'checkout_create', retryAfter: 45 }
                );
            });

            const res = await app.request('/provider-rate-limited-header');

            expect(res.status).toBe(503);
            // Retry-After header must be present and equal the value from details
            expect(res.headers.get('Retry-After')).toBe('45');
        });

        it('should NOT emit Retry-After header for PROVIDER_RATE_LIMITED without retryAfter detail', async () => {
            const { ServiceError } = await import('@repo/service-core');
            const { ServiceErrorCode } = await import('@repo/schemas');

            app.get('/provider-rate-limited-no-retry', () => {
                throw new ServiceError(
                    ServiceErrorCode.PROVIDER_RATE_LIMITED,
                    'Payment provider is throttling (no retry hint)',
                    { provider: 'payment-provider', operation: 'checkout_create' }
                );
            });

            const res = await app.request('/provider-rate-limited-no-retry');

            expect(res.status).toBe(503);
            // No Retry-After when details.retryAfter is absent
            expect(res.headers.get('Retry-After')).toBeNull();
        });

        it('should NOT emit Retry-After header for non-rate-limited errors even with retryAfter detail', async () => {
            const { ServiceError } = await import('@repo/service-core');
            const { ServiceErrorCode } = await import('@repo/schemas');

            app.get('/provider-timeout-no-retry-header', () => {
                throw new ServiceError(
                    ServiceErrorCode.PROVIDER_TIMEOUT,
                    'Payment provider timed out',
                    { provider: 'payment-provider', operation: 'checkout_create', retryAfter: 10 }
                );
            });

            const res = await app.request('/provider-timeout-no-retry-header');

            expect(res.status).toBe(504);
            // PROVIDER_TIMEOUT should NOT emit Retry-After — only PROVIDER_RATE_LIMITED does
            expect(res.headers.get('Retry-After')).toBeNull();
        });

        it('should map PROVIDER_TIMEOUT to HTTP 504 with correct code', async () => {
            const { ServiceError } = await import('@repo/service-core');
            const { ServiceErrorCode } = await import('@repo/schemas');

            app.get('/provider-timeout', () => {
                throw new ServiceError(
                    ServiceErrorCode.PROVIDER_TIMEOUT,
                    'Payment provider did not respond in time',
                    { retryAfter: 10 }
                );
            });

            const res = await app.request('/provider-timeout');

            expect(res.status).toBe(504);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('PROVIDER_TIMEOUT');
            // HOS-2296: a 5xx never echoes the real message (the mocked response config's generic text).
            expect(data.error.message).toBe(GENERIC_5XX_MESSAGE);
        });

        it('should map PLAN_DISABLED to HTTP 410 with correct code (SPEC-148 T-003)', async () => {
            const { ServiceError } = await import('@repo/service-core');
            const { ServiceErrorCode } = await import('@repo/schemas');

            app.get('/plan-disabled', () => {
                throw new ServiceError(
                    ServiceErrorCode.PLAN_DISABLED,
                    'The selected plan is no longer available'
                );
            });

            const res = await app.request('/plan-disabled');

            expect(res.status).toBe(410);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('PLAN_DISABLED');
            expect(data.error.message).toBe('The selected plan is no longer available');
        });

        it('should format generic errors as internal server error', async () => {
            app.get('/generic-error', () => {
                throw new Error('Something went wrong');
            });

            const res = await app.request('/generic-error');

            // Generic errors are hidden behind a generic message for security
            expect(res.status).toBe(500);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('INTERNAL_ERROR');
            expect(data.error.message).toBe('Internal server error');
        });

        it('should include request ID in headers and metadata', async () => {
            app.get('/test', (c) => {
                c.set('requestId', 'test-request-123');
                return sendFormattedResponse(c, { message: 'success' });
            });

            const res = await app.request('/test');

            expect(res.headers.get('X-Request-ID')).toBe('test-request-123');
            const data = await res.json();
            expect(data.metadata.requestId).toBe('test-request-123');
        });

        it('should include API version in headers', async () => {
            app.get('/test', (c) => {
                return sendFormattedResponse(c, { message: 'success' });
            });

            const res = await app.request('/test');

            expect(res.headers.get('X-API-Version')).toBe('1.0.0');
        });

        it('should skip formatting when disabled', async () => {
            // Mock env to disable formatting
            const originalEnabled = env.API_RESPONSE_FORMAT_ENABLED;

            // Temporarily disable formatting
            (env as any).API_RESPONSE_FORMAT_ENABLED = false;

            try {
                app.get('/test-disabled', (c) => {
                    return c.json({ message: 'success' });
                });

                const res = await app.request('/test-disabled');

                expect(res.status).toBe(200);
                const data = await res.json();
                expect(data).toEqual({ message: 'success' });
                expect(data.success).toBeUndefined();
            } finally {
                // Restore original value
                (env as any).API_RESPONSE_FORMAT_ENABLED = originalEnabled;
            }
        });
    });

    describe('createErrorResponse', () => {
        it('should create formatted error response', () => {
            const response = createErrorResponse('CUSTOM_ERROR', 'Custom error message', 400, {
                field: 'test'
            });

            expect(response.success).toBe(false);
            expect(response.error?.code).toBe('CUSTOM_ERROR');
            expect(response.error?.message).toBe('Custom error message');
            expect(response.error?.details).toEqual({ field: 'test' });
            expect(response.metadata).toBeDefined();
            expect(response.metadata?.timestamp).toBeDefined();
        });

        it('should create error response without details', () => {
            const response = createErrorResponse('SIMPLE_ERROR', 'Simple error');

            expect(response.success).toBe(false);
            expect(response.error?.code).toBe('SIMPLE_ERROR');
            expect(response.error?.message).toBe('Simple error');
            expect(response.error?.details).toBeUndefined();
        });

        it('should use default status code', () => {
            const response = createErrorResponse('DEFAULT_ERROR', 'Default error');

            expect(response.success).toBe(false);
            expect(response.error?.code).toBe('DEFAULT_ERROR');
        });
    });

    describe('createSuccessResponse', () => {
        it('should create formatted success response', () => {
            const data = { id: 1, name: 'Test' };
            const response = createSuccessResponse(data);

            expect(response.success).toBe(true);
            expect(response.data).toEqual(data);
            expect(response.metadata).toBeDefined();
            expect(response.metadata?.timestamp).toBeDefined();
        });

        it('should create success response with pagination', () => {
            const data = [{ id: 1 }, { id: 2 }];
            const pagination = {
                page: 1,
                pageSize: 10,
                total: 100,
                totalPages: 10,
                hasNextPage: true,
                hasPreviousPage: false
            };
            const response = createSuccessResponse(data, 200, pagination);

            expect(response.success).toBe(true);
            expect(response.data).toEqual(data);
            expect(response.metadata?.pagination).toEqual(pagination);
        });

        it('should handle different data types', () => {
            const stringData = 'test string';
            const numberData = 42;
            const arrayData = [1, 2, 3];

            const stringResponse = createSuccessResponse(stringData);
            const numberResponse = createSuccessResponse(numberData);
            const arrayResponse = createSuccessResponse(arrayData);

            expect(stringResponse.data).toBe(stringData);
            expect(numberResponse.data).toBe(numberData);
            expect(arrayResponse.data).toEqual(arrayData);
        });
    });

    describe('Edge Cases', () => {
        it('should handle generic Error objects', async () => {
            app.get('/generic-error', () => {
                throw new Error('Generic error without specific name');
            });

            const res = await app.request('/generic-error');

            // Generic errors are hidden for security - actual message is masked
            expect(res.status).toBe(500);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('INTERNAL_ERROR');
            expect(data.error.message).toBe('Internal server error');
        });

        it('should handle null and undefined data', () => {
            const nullResponse = createSuccessResponse(null);
            const undefinedResponse = createSuccessResponse(undefined);

            expect(nullResponse.data).toBeNull();
            expect(undefinedResponse.data).toBeUndefined();
        });

        it('should handle complex pagination data', () => {
            const pagination = {
                page: 5,
                pageSize: 25,
                total: 1000,
                totalPages: 40,
                hasNextPage: true,
                hasPreviousPage: true
            };
            const response = createSuccessResponse([], 200, pagination);

            expect(response.metadata?.pagination).toEqual(pagination);
        });
    });

    describe('DB pool exhaustion → 503 (isDbPoolExhausted)', () => {
        it('should map pg pool-timeout message to HTTP 503 with SERVICE_UNAVAILABLE code', async () => {
            // Arrange
            app.get('/db-pool-timeout', () => {
                throw new Error(
                    'timeout exceeded when trying to connect (node-postgres pool exhausted)'
                );
            });

            // Act
            const res = await app.request('/db-pool-timeout');

            // Assert
            expect(res.status).toBe(503);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('SERVICE_UNAVAILABLE');
            // HOS-2296: a 5xx never echoes the real message (the mocked response config's generic text).
            expect(data.error.message).toBe(GENERIC_5XX_MESSAGE);
        });

        it('should map postgres max_connections message to HTTP 503 with SERVICE_UNAVAILABLE code', async () => {
            // Arrange
            app.get('/db-too-many-clients', () => {
                throw new Error('sorry, too many clients already');
            });

            // Act
            const res = await app.request('/db-too-many-clients');

            // Assert
            expect(res.status).toBe(503);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('SERVICE_UNAVAILABLE');
            // HOS-2296: a 5xx never echoes the real message (the mocked response config's generic text).
            expect(data.error.message).toBe(GENERIC_5XX_MESSAGE);
        });

        it('should map "connection timeout" message to HTTP 503', async () => {
            // Arrange
            app.get('/db-conn-timeout', () => {
                throw new Error('connection timeout after 5000ms');
            });

            // Act
            const res = await app.request('/db-conn-timeout');

            // Assert
            expect(res.status).toBe(503);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('SERVICE_UNAVAILABLE');
        });

        it('should map "pool is draining" message to HTTP 503', async () => {
            // Arrange
            app.get('/db-pool-draining', () => {
                throw new Error('pool is draining and cannot accept work');
            });

            // Act
            const res = await app.request('/db-pool-draining');

            // Assert
            expect(res.status).toBe(503);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('SERVICE_UNAVAILABLE');
        });

        it('should match pool-exhaustion messages case-insensitively (uppercase variant)', async () => {
            // isDbPoolExhausted lowercases before matching — ensure uppercase input is caught
            app.get('/db-upper-case', () => {
                throw new Error('TIMEOUT EXCEEDED WHEN TRYING TO CONNECT');
            });

            const res = await app.request('/db-upper-case');

            expect(res.status).toBe(503);
            const data = await res.json();
            expect(data.error.code).toBe('SERVICE_UNAVAILABLE');
        });

        it('should NOT map an unrelated error message to 503 (regression guard)', async () => {
            // A plain Error that has nothing to do with pool exhaustion must still hit the 500 catch-all
            app.get('/unrelated-error', () => {
                throw new Error('something completely unrelated went wrong');
            });

            const res = await app.request('/unrelated-error');

            expect(res.status).toBe(500);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('INTERNAL_ERROR');
            // The catch-all masks the real message with the generic error message from config
            expect(data.error.message).toBe('Internal server error');
        });
    });

    // HOS-109 / OQ-1: expected client outcomes (401/403/404) must not be logged
    // as ERROR + stack. The handler downgrades them via resolveErrorLogLevel.
    describe('error log level for expected outcomes (HOS-109)', () => {
        it('logs an expected 404 ServiceError at info without a stack', async () => {
            const { ServiceError } = await import('@repo/service-core');
            const { ServiceErrorCode } = await import('@repo/schemas');
            const { apiLogger } = await import('../../src/utils/logger');
            const infoSpy = vi.spyOn(apiLogger, 'info').mockImplementation(() => undefined);
            const errorSpy = vi.spyOn(apiLogger, 'error').mockImplementation(() => undefined);

            app.get('/expected-404', () => {
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
            });

            const res = await app.request('/expected-404');

            expect(res.status).toBe(404);
            expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('Caught error'));
            expect(errorSpy).not.toHaveBeenCalled();

            infoSpy.mockRestore();
            errorSpy.mockRestore();
        });

        it('logs an expected 401 ServiceError at info without a stack', async () => {
            const { ServiceError } = await import('@repo/service-core');
            const { ServiceErrorCode } = await import('@repo/schemas');
            const { apiLogger } = await import('../../src/utils/logger');
            const infoSpy = vi.spyOn(apiLogger, 'info').mockImplementation(() => undefined);
            const errorSpy = vi.spyOn(apiLogger, 'error').mockImplementation(() => undefined);

            app.get('/expected-401', () => {
                throw new ServiceError(ServiceErrorCode.UNAUTHORIZED, 'Authentication required');
            });

            const res = await app.request('/expected-401');

            expect(res.status).toBe(401);
            expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('Caught error'));
            expect(errorSpy).not.toHaveBeenCalled();

            infoSpy.mockRestore();
            errorSpy.mockRestore();
        });

        it('logs an expected 403 ServiceError at warn without a stack', async () => {
            const { ServiceError } = await import('@repo/service-core');
            const { ServiceErrorCode } = await import('@repo/schemas');
            const { apiLogger } = await import('../../src/utils/logger');
            const warnSpy = vi.spyOn(apiLogger, 'warn').mockImplementation(() => undefined);
            const errorSpy = vi.spyOn(apiLogger, 'error').mockImplementation(() => undefined);

            app.get('/expected-403', () => {
                throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Only self or USER_READ_ALL');
            });

            const res = await app.request('/expected-403');

            expect(res.status).toBe(403);
            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Caught error'));
            expect(errorSpy).not.toHaveBeenCalled();

            warnSpy.mockRestore();
            errorSpy.mockRestore();
        });

        it('keeps a real 500 error at error level with a stack', async () => {
            const { apiLogger } = await import('../../src/utils/logger');
            const errorSpy = vi.spyOn(apiLogger, 'error').mockImplementation(() => undefined);

            app.get('/real-500', () => {
                throw new Error('unexpected boom');
            });

            const res = await app.request('/real-500');

            expect(res.status).toBe(500);
            expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Caught error'));
            expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('📋 Stack:'));

            errorSpy.mockRestore();
        });

        // HOS-129: a raw Hono HTTPException (e.g. the auth guard's guest-on-
        // protected-route 401) never carries a ServiceErrorCode, so it must be
        // leveled from its HTTP status instead of falling through to `error`.
        it('logs a raw HTTPException(401) at info without a stack, response unchanged', async () => {
            const { HTTPException } = await import('hono/http-exception');
            const { apiLogger } = await import('../../src/utils/logger');
            const infoSpy = vi.spyOn(apiLogger, 'info').mockImplementation(() => undefined);
            const errorSpy = vi.spyOn(apiLogger, 'error').mockImplementation(() => undefined);

            app.get('/guest-denied', () => {
                throw new HTTPException(401, { message: 'Authentication required' });
            });

            const res = await app.request('/guest-denied');

            // Client-facing response is unchanged: same status, same code, same message
            expect(res.status).toBe(401);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('UNAUTHORIZED');
            expect(data.error.message).toBe('Authentication required');

            // Only the log level/verbosity changed
            expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('Caught error'));
            expect(errorSpy).not.toHaveBeenCalled();

            infoSpy.mockRestore();
            errorSpy.mockRestore();
        });

        it('logs a raw HTTPException(403) at warn without a stack, response unchanged', async () => {
            const { HTTPException } = await import('hono/http-exception');
            const { apiLogger } = await import('../../src/utils/logger');
            const warnSpy = vi.spyOn(apiLogger, 'warn').mockImplementation(() => undefined);
            const errorSpy = vi.spyOn(apiLogger, 'error').mockImplementation(() => undefined);

            app.get('/permission-denied', () => {
                throw new HTTPException(403, { message: 'Insufficient permissions' });
            });

            const res = await app.request('/permission-denied');

            expect(res.status).toBe(403);
            const data = await res.json();
            expect(data.success).toBe(false);
            expect(data.error.code).toBe('FORBIDDEN');
            expect(data.error.message).toBe('Insufficient permissions');

            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Caught error'));
            expect(errorSpy).not.toHaveBeenCalled();

            warnSpy.mockRestore();
            errorSpy.mockRestore();
        });
    });
    // HOS-283: a 402 from the trial/entitlement middleware used to fall into the
    // `else` branch of the HTTPException mapping and surface as INTERNAL_ERROR
    // ("Algo salió mal del lado nuestro"), blaming the platform for what is a
    // business gate. The status stayed 402 but the code — which is what
    // `translateApiError` resolves the user-facing copy from — was wrong.
    describe('HTTPException(402) → entitlement gate (HOS-283)', () => {
        it('maps a 402 to ENTITLEMENT_REQUIRED, not INTERNAL_ERROR', async () => {
            // Arrange
            const { HTTPException } = await import('hono/http-exception');
            app.get('/trial-expired', () => {
                throw new HTTPException(402, {
                    message: 'Your trial has expired.',
                    cause: { code: 'TRIAL_EXPIRED', upgradeAudience: 'host' }
                });
            });

            // Act
            const res = await app.request('/trial-expired');

            // Assert
            expect(res.status).toBe(402);
            const data = await res.json();
            expect(data.error.code).toBe('ENTITLEMENT_REQUIRED');
            expect(data.error.code).not.toBe('INTERNAL_ERROR');
        });

        it('forwards the cause code as `reason` so the UI can pick specific copy', async () => {
            // Arrange
            const { HTTPException } = await import('hono/http-exception');
            app.get('/trial-expired', () => {
                throw new HTTPException(402, {
                    message: 'Your trial has expired.',
                    cause: { code: 'TRIAL_EXPIRED', upgradeAudience: 'host' }
                });
            });

            // Act
            const res = await app.request('/trial-expired');

            // Assert
            const data = await res.json();
            expect(data.error.reason).toBe('TRIAL_EXPIRED');
        });

        it('forwards upgradeAudience in details so the CTA can target the right plans page', async () => {
            // Arrange
            const { HTTPException } = await import('hono/http-exception');
            app.get('/no-sub', () => {
                throw new HTTPException(402, {
                    message: 'No active subscription found.',
                    cause: { code: 'NO_ACTIVE_SUBSCRIPTION', upgradeAudience: 'host' }
                });
            });

            // Act
            const res = await app.request('/no-sub');

            // Assert
            const data = await res.json();
            expect(data.error.reason).toBe('NO_ACTIVE_SUBSCRIPTION');
            expect(data.error.details).toEqual({ upgradeAudience: 'host' });
        });

        it('does NOT leak unknown cause fields into the response', async () => {
            // Arrange — the middleware also puts a whole `trialStatus` object on
            // the cause; only a known whitelist may reach the client.
            const { HTTPException } = await import('hono/http-exception');
            app.get('/leaky', () => {
                throw new HTTPException(402, {
                    message: 'Your trial has expired.',
                    cause: {
                        code: 'TRIAL_EXPIRED',
                        upgradeAudience: 'host',
                        trialStatus: { customerId: 'cus_secret', internalNote: 'do not ship' }
                    }
                });
            });

            // Act
            const res = await app.request('/leaky');

            // Assert
            const data = await res.json();
            expect(JSON.stringify(data)).not.toContain('cus_secret');
            expect(JSON.stringify(data)).not.toContain('internalNote');
        });

        it('maps the past-due gate to its own reason and forwards daysOverdue', async () => {
            // Arrange — the SECOND 402 producer mounted on /protected/*. Its
            // remedy differs from an expired trial (update the card, do not buy
            // a plan), so the UI needs to tell them apart.
            const { HTTPException } = await import('hono/http-exception');
            app.get('/past-due', () => {
                throw new HTTPException(402, {
                    message: 'Your grace period has expired.',
                    cause: { code: 'GRACE_PERIOD_EXPIRED', daysOverdue: 3 }
                });
            });

            // Act
            const res = await app.request('/past-due');

            // Assert
            expect(res.status).toBe(402);
            const data = await res.json();
            expect(data.error.code).toBe('ENTITLEMENT_REQUIRED');
            expect(data.error.reason).toBe('GRACE_PERIOD_EXPIRED');
            expect(data.error.details).toEqual({ daysOverdue: 3 });
        });

        it('drops a non-numeric daysOverdue', async () => {
            // Arrange
            const { HTTPException } = await import('hono/http-exception');
            app.get('/bad-days', () => {
                throw new HTTPException(402, {
                    message: 'Your grace period has expired.',
                    cause: { code: 'GRACE_PERIOD_EXPIRED', daysOverdue: 'three' }
                });
            });

            // Act
            const res = await app.request('/bad-days');

            // Assert
            const data = await res.json();
            expect(data.error.reason).toBe('GRACE_PERIOD_EXPIRED');
            expect(data.error.details).toBeUndefined();
        });

        it('logs a 402 at warn, not at error — it is a gate, not a fault', async () => {
            // Arrange — without this the ERROR stream fills with a stack trace
            // for every blocked write of every lapsed host, and the middleware
            // already emits its own warn for the same event.
            const { HTTPException } = await import('hono/http-exception');
            const { apiLogger } = await import('../../src/utils/logger');
            const warnSpy = vi.spyOn(apiLogger, 'warn').mockImplementation(() => undefined);
            const errorSpy = vi.spyOn(apiLogger, 'error').mockImplementation(() => undefined);

            app.get('/gate', () => {
                throw new HTTPException(402, {
                    message: 'Your trial has expired.',
                    cause: { code: 'TRIAL_EXPIRED', upgradeAudience: 'host' }
                });
            });

            // Act
            const res = await app.request('/gate');

            // Assert
            expect(res.status).toBe(402);
            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Caught error'));
            expect(errorSpy).not.toHaveBeenCalled();

            warnSpy.mockRestore();
            errorSpy.mockRestore();
        });

        it('masks `reason` on a 5xx in production, like message and details', async () => {
            // Arrange — `reason` names an internal failure mode
            // (BULLMQ_NOT_CONFIGURED, ...), so leaking it past the 5xx redaction
            // would hand back exactly what that redaction hides.
            const { ServiceError } = await import('@repo/service-core');
            const { ServiceErrorCode } = await import('@repo/schemas');
            const originalNodeEnv = env.NODE_ENV;
            const originalDebug = env.HOSPEDA_API_DEBUG_ERRORS;
            (env as { NODE_ENV: string }).NODE_ENV = 'production';
            (env as { HOSPEDA_API_DEBUG_ERRORS?: boolean }).HOSPEDA_API_DEBUG_ERRORS = false;

            app.get('/boom', () => {
                throw new ServiceError(
                    ServiceErrorCode.INTERNAL_ERROR,
                    'pg pool timeout',
                    undefined,
                    'BULLMQ_NOT_CONFIGURED'
                );
            });

            try {
                // Act
                const res = await app.request('/boom');

                // Assert
                expect(res.status).toBe(500);
                const data = await res.json();
                expect(data.error.reason).toBeUndefined();
                expect(JSON.stringify(data)).not.toContain('BULLMQ_NOT_CONFIGURED');
            } finally {
                (env as { NODE_ENV: string }).NODE_ENV = originalNodeEnv;
                (env as { HOSPEDA_API_DEBUG_ERRORS?: boolean }).HOSPEDA_API_DEBUG_ERRORS =
                    originalDebug;
            }
        });

        it('drops a cause code that is NOT in the whitelist', async () => {
            // Arrange — the whitelist is the security control: without a
            // rejected-input case, dropping it entirely keeps every other test
            // green. Only the three vocabularies the middlewares emit may reach
            // the browser.
            const { HTTPException } = await import('hono/http-exception');
            app.get('/unknown-cause', () => {
                throw new HTTPException(402, {
                    message: 'Payment required.',
                    cause: { code: 'SOME_INTERNAL_STATE', upgradeAudience: 'host' }
                });
            });

            // Act
            const res = await app.request('/unknown-cause');

            // Assert
            const data = await res.json();
            expect(data.error.code).toBe('ENTITLEMENT_REQUIRED');
            expect(data.error.reason).toBeUndefined();
            // A cause we do not recognise is not one of our gates, so nothing it
            // carries is forwarded — not even an otherwise well-formed audience.
            expect(data.error.details).toBeUndefined();
            expect(JSON.stringify(data)).not.toContain('SOME_INTERNAL_STATE');
        });

        it('drops an upgradeAudience outside the known vocabulary', async () => {
            // Arrange
            const { HTTPException } = await import('hono/http-exception');
            app.get('/odd-audience', () => {
                throw new HTTPException(402, {
                    message: 'Payment required.',
                    cause: { code: 'TRIAL_EXPIRED', upgradeAudience: 'admin' }
                });
            });

            // Act
            const res = await app.request('/odd-audience');

            // Assert — the reason survives, the unknown audience does not
            const data = await res.json();
            expect(data.error.reason).toBe('TRIAL_EXPIRED');
            expect(data.error.details).toBeUndefined();
        });

        it('still answers a 402 with no cause at all', async () => {
            // Arrange
            const { HTTPException } = await import('hono/http-exception');
            app.get('/bare', () => {
                throw new HTTPException(402, { message: 'Payment required.' });
            });

            // Act
            const res = await app.request('/bare');

            // Assert
            expect(res.status).toBe(402);
            const data = await res.json();
            expect(data.error.code).toBe('ENTITLEMENT_REQUIRED');
            expect(data.error.reason).toBeUndefined();
        });

        it('does not emit `reason` on error shapes that have none', async () => {
            // Arrange
            const { HTTPException } = await import('hono/http-exception');
            app.get('/plain-403', () => {
                throw new HTTPException(403, { message: 'Insufficient permissions' });
            });

            // Act
            const res = await app.request('/plain-403');

            // Assert
            const data = await res.json();
            expect(data.error.code).toBe('FORBIDDEN');
            expect('reason' in data.error).toBe(false);
        });
    });
});

/**
 * HOS-1174 / error-contract R4: `createErrorHandler` and `handleRouteError` are
 * twin formatters — the same error must produce the same body whichever one
 * sees it. `createErrorHandler` had no DbError branch, so a `DbError` carrying
 * SQLSTATE 23505 reaching `app.onError` (a hand-rolled route, a middleware
 * write — anything not going through one of the 13 route factories) fell
 * through its priority chain to the 500 INTERNAL_ERROR default, while the same
 * error answered 409 on the route-factory path. That drift has already cost
 * two incidents (HOS-283, H-105).
 */
describe('createErrorHandler maps a Postgres constraint violation (HOS-1174)', () => {
    let app: Hono;

    /** The exact wrapping `BaseModelImpl` produces for a driver failure. */
    const buildDbErrorWithDriverCause = (
        code: string,
        constraint: string,
        table: string
    ): DbError => {
        const driverError = Object.assign(new Error('duplicate key value'), {
            code,
            constraint,
            table,
            detail: 'Key (slug)=(taken) already exists.'
        });
        const drizzleError = Object.assign(
            new Error('Failed query: insert into "partners" ...\nparams: taken'),
            { cause: driverError }
        );
        return new DbError('partner', 'create', {}, drizzleError.message, drizzleError);
    };

    beforeEach(() => {
        app = new Hono();
        app.use(responseFormattingMiddleware);
        app.onError(createErrorHandler());
        vi.clearAllMocks();
    });

    it('answers 409 ALREADY_EXISTS for a 23505, not the 500 default', async () => {
        // Arrange
        app.get('/boom', () => {
            throw buildDbErrorWithDriverCause('23505', 'partners_slug_unique', 'partners');
        });

        // Act
        const res = await app.request('/boom');

        // Assert
        expect(res.status).toBe(409);
        const data = await res.json();
        expect(data.error.code).toBe('ALREADY_EXISTS');
        expect(data.error.message).toBe('A partner with this slug already exists');
    });

    it('answers 400 VALIDATION_ERROR for a 23503', async () => {
        // Arrange
        app.get('/boom', () => {
            throw buildDbErrorWithDriverCause('23503', 'partners_owner_id_fkey', 'partners');
        });

        // Act
        const res = await app.request('/boom');

        // Assert
        expect(res.status).toBe(400);
        const data = await res.json();
        expect(data.error.code).toBe('VALIDATION_ERROR');
    });

    it('never leaks the driver `detail` into the body', async () => {
        // Arrange
        app.get('/boom', () => {
            throw buildDbErrorWithDriverCause('23505', 'partners_slug_unique', 'partners');
        });

        // Act
        const res = await app.request('/boom');

        // Assert — 409 proves the branch ran; the absence is the property.
        expect(res.status).toBe(409);
        expect(JSON.stringify(await res.json())).not.toContain('already exists.');
    });

    it('leaves a DB failure that is not a constraint violation as a 500', async () => {
        // Arrange
        app.get('/boom', () => {
            throw buildDbErrorWithDriverCause('08006', 'n/a', 'partners');
        });

        // Act
        const res = await app.request('/boom');

        // Assert
        expect(res.status).toBe(500);
    });
});

/**
 * HOS-1174 precedence: the constraint-violation branch must NOT outrank an
 * explicit `ServiceError` or `HTTPException`.
 *
 * This is the property a refactor breaks silently. `extractPostgresErrorCause`
 * follows `ServiceError.details` — which is exactly where `BaseService` stores
 * the original caught value (`new ServiceError(INTERNAL_ERROR, msg, error)`) —
 * so a `ServiceError` deliberately raised as `FORBIDDEN` while carrying a
 * driver 23505 underneath WOULD produce a constraint violation here if the
 * order were inverted, and the caller would get a 409 instead of the 403 the
 * service chose. Mutating `createErrorHandler` to let the new branch win
 * survived 201 tests across 5 files before this block existed.
 *
 * ## Why the errors below carry the driver error on BOTH `details` and `cause`
 *
 * Under vitest, `ServiceError` imported from `@repo/service-core` and from
 * `@repo/service-core/types` are two DIFFERENT classes (measured: `===` is
 * false, and an instance of one fails `instanceof` against the other). In
 * production they resolve to the same module, so this split exists only in the
 * test environment — but it is a trap in both directions:
 *
 * - `createErrorHandler` checks `instanceof ServiceError` against the ROOT
 *   import, so an error built from `/types` would skip Priority 1 entirely and
 *   the test would pin nothing;
 * - `extractPostgresErrorCause` checks `instanceof ServiceError` against the
 *   `/types` import to decide to follow `.details`, so an error built from the
 *   root import yields `undefined` and the test would pass VACUOUSLY — green
 *   with the precedence inverted.
 *
 * Building from the root import and ALSO hanging the driver error off `cause`
 * satisfies both: Priority 1 genuinely fires, and the walker genuinely reaches
 * the 23505 through its generic `cause` link. Verified below by asserting that
 * `extractPostgresErrorCause` really does find it.
 */
describe('createErrorHandler keeps ServiceError/HTTPException above the constraint branch (HOS-1174)', () => {
    let app: Hono;

    const buildDriverError = () =>
        Object.assign(new Error('duplicate key value'), {
            code: '23505',
            constraint: 'users_email_unique',
            table: 'users'
        });

    beforeEach(() => {
        app = new Hono();
        app.use(responseFormattingMiddleware);
        app.onError(createErrorHandler());
        vi.clearAllMocks();
    });

    it('the fixture really does expose a 23505 to the walker (anti-vacuity check)', () => {
        // Arrange
        const wrapped = Object.assign(
            new ServiceError(ServiceErrorCode.FORBIDDEN, 'nope', buildDriverError()),
            { cause: buildDriverError() }
        );

        // Act
        const found = extractPostgresErrorCause(wrapped);

        // Assert — without this, every assertion below would hold trivially.
        expect(found?.code).toBe('23505');
    });

    it('answers the ServiceError status, not 409, when a 23505 is underneath', async () => {
        // Arrange
        app.get('/boom', () => {
            throw Object.assign(
                new ServiceError(ServiceErrorCode.FORBIDDEN, 'not allowed', buildDriverError()),
                { cause: buildDriverError() }
            );
        });

        // Act
        const res = await app.request('/boom');

        // Assert
        expect(res.status).toBe(403);
        const data = await res.json();
        expect(data.error.code).toBe('FORBIDDEN');
    });

    it('answers the HTTPException status, not 409, when a 23505 is underneath', async () => {
        // Arrange
        app.get('/boom', () => {
            throw Object.assign(new HTTPException(401, { message: 'unauthenticated' }), {
                cause: buildDriverError()
            });
        });

        // Act
        const res = await app.request('/boom');

        // Assert
        expect(res.status).toBe(401);
        const data = await res.json();
        expect(data.error.code).toBe('UNAUTHORIZED');
    });

    it('does not downgrade the log level of a 5xx answered by Priority 1', async () => {
        // Arrange — a ServiceError wrapping a driver 23505 answers 500
        // INTERNAL_ERROR. Leveling it by the constraint branch would log that
        // 500 at `warn`, and the stack is emitted only at `error` level, so the
        // fault would leave the ERROR stream with no stack — while
        // `handleRouteError` still logged it at `error`. Twin divergence.
        const { apiLogger } = await import('../../src/utils/logger');
        const warnSpy = vi.spyOn(apiLogger, 'warn').mockImplementation(() => undefined);
        const errorSpy = vi.spyOn(apiLogger, 'error').mockImplementation(() => undefined);

        app.get('/boom', () => {
            throw Object.assign(
                new ServiceError(
                    ServiceErrorCode.INTERNAL_ERROR,
                    'An unexpected error occurred',
                    buildDriverError()
                ),
                { cause: buildDriverError() }
            );
        });

        // Act
        const res = await app.request('/boom');

        // Assert
        expect(res.status).toBe(500);
        const data = await res.json();
        expect(data.error.code).toBe('INTERNAL_ERROR');
        expect(warnSpy).not.toHaveBeenCalled();
        expect(errorSpy).toHaveBeenCalled();

        warnSpy.mockRestore();
        errorSpy.mockRestore();
    });
});

describe('createErrorHandler: commercial proposal refusals (HOS-3273)', () => {
    const answer = async (code: ServiceErrorCode, reason: string, details: unknown) => {
        const app = new Hono();
        app.onError(createErrorHandler());
        app.get('/', () => {
            throw new ServiceError(code, 'refused', details, reason);
        });
        const response = await app.request('/');
        const body = (await response.json()) as {
            error: { code: string; reason?: string; details?: unknown };
        };
        return { status: response.status, error: body.error };
    };

    it.each([
        ['PROPOSAL_NOT_FOUND', ServiceErrorCode.NOT_FOUND, 404, 'NOT_FOUND', false],
        [
            'PROPOSAL_DUPLICATE_VERTICAL',
            ServiceErrorCode.VALIDATION_ERROR,
            400,
            'VALIDATION_ERROR',
            true
        ],
        [
            'PROPOSAL_COMPLEMENT_NOT_ALLOWED',
            ServiceErrorCode.VALIDATION_ERROR,
            422,
            'VALIDATION_ERROR',
            true
        ],
        [
            'PROPOSAL_PDF_TOO_LARGE',
            ServiceErrorCode.VALIDATION_ERROR,
            422,
            'VALIDATION_ERROR',
            false
        ],
        ['PROPOSAL_ERASED', ServiceErrorCode.ALREADY_EXISTS, 409, 'ALREADY_EXISTS', false]
    ])('%s answers like handleRouteError', async (reason, code, status, wire, publishesPath) => {
        const result = await answer(code, reason, {
            path: 'lines.0',
            text: 'typed by staff'
        });

        expect(result.status).toBe(status);
        expect(result.error.code).toBe(wire);
        expect(result.error.reason).toBe(reason);
        expect(result.error.details).toStrictEqual(publishesPath ? { path: 'lines.0' } : undefined);
    });
});

describe('createErrorHandler Sentry capture (HOS-3617)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    const respond = async (error: Error): Promise<Response> => {
        const app = new Hono();
        app.onError(createErrorHandler());
        app.get('/boom', () => {
            throw error;
        });
        return app.request('/boom');
    };

    it.each([
        ['an unexpected Error', new Error('boom'), 500, 'error'],
        [
            'an INTERNAL_ERROR ServiceError',
            new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'boom'),
            500,
            'error'
        ],
        [
            'a PROVIDER_ERROR ServiceError',
            new ServiceError(ServiceErrorCode.PROVIDER_ERROR, 'boom'),
            502,
            'error'
        ],
        [
            'an exhausted database pool',
            new Error('timeout exceeded when trying to connect'),
            503,
            'warning'
        ],
        ['an HTTPException(504)', new HTTPException(504, { message: 'boom' }), 504, 'warning']
    ])('captures %s once, as the original object', async (_label, error, status, level) => {
        const response = await respond(error);

        expect(response.status).toBe(status);
        expect(Sentry.captureException).toHaveBeenCalledTimes(1);
        const [captured, hint] = vi.mocked(Sentry.captureException).mock.calls[0] ?? [];
        expect(captured).toBe(error);
        expect(hint).toMatchObject({ level, tags: { http_status: String(status) } });
    });

    it.each([
        [new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'x'), 400],
        [new ServiceError(ServiceErrorCode.UNAUTHORIZED, 'x'), 401],
        [new ServiceError(ServiceErrorCode.FORBIDDEN, 'x'), 403],
        [new ServiceError(ServiceErrorCode.NOT_FOUND, 'x'), 404],
        [new ServiceError(ServiceErrorCode.ALREADY_EXISTS, 'x'), 409],
        [new ServiceError(ServiceErrorCode.PROVIDER_REVOKED, 'x'), 422],
        [new ServiceError(ServiceErrorCode.QUOTA_EXCEEDED, 'x'), 429],
        [new ServiceError(ServiceErrorCode.NOT_IMPLEMENTED, 'x'), 501]
    ])('never captures %s (%i)', async (error, status) => {
        const response = await respond(error);

        expect(response.status).toBe(status);
        expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('answers the same status and body when the capture fails (AC-F0-4.6)', async () => {
        const readAnswer = async () => {
            const response = await respond(new Error('boom'));
            const body = (await response.json()) as { success: boolean; error: unknown };
            return { status: response.status, success: body.success, error: body.error };
        };
        const expected = await readAnswer();
        vi.mocked(Sentry.captureException).mockImplementationOnce(() => {
            throw new Error('sentry is down');
        });

        const actual = await readAnswer();

        expect(Sentry.captureException).toHaveBeenCalledTimes(2);
        expect(actual).toEqual(expected);
        expect(actual.status).toBe(500);
    });
});
