/**
 * Sentry Configuration Tests
 *
 * Tests for:
 * - Sentry initialization and error tracking functionality.
 * - `applyBeforeSend` filter (SPEC-180 T-007) — extracted as a pure function
 *   so it can be unit-tested without mocking the full Sentry.init() lifecycle.
 *
 * @module test/lib/sentry
 */

import type { ErrorEvent } from '@sentry/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as envModule from '../../src/utils/env';

// Hoist mock functions so vi.mock factory can reference them
const {
    mockInit,
    mockIsEnabled,
    mockFlush,
    mockClose,
    mockCaptureException,
    mockCaptureMessage,
    mockSetContext,
    mockSetTag,
    mockSetUser,
    mockStartSpan
} = vi.hoisted(() => ({
    mockInit: vi.fn(),
    mockIsEnabled: vi.fn().mockReturnValue(false),
    mockFlush: vi.fn().mockResolvedValue(true),
    mockClose: vi.fn().mockResolvedValue(true),
    mockCaptureException: vi.fn().mockReturnValue('event-id-123'),
    mockCaptureMessage: vi.fn().mockReturnValue('event-id-456'),
    mockSetContext: vi.fn(),
    mockSetTag: vi.fn(),
    mockSetUser: vi.fn(),
    mockStartSpan: vi.fn()
}));

// Mock @sentry/node to avoid global state leaks between tests
vi.mock('@sentry/node', async (importOriginal) => ({
    defaultStackParser: (await importOriginal<typeof import('@sentry/node')>()).defaultStackParser,
    init: mockInit,
    isEnabled: mockIsEnabled,
    flush: mockFlush,
    close: mockClose,
    captureException: mockCaptureException,
    captureMessage: mockCaptureMessage,
    setContext: mockSetContext,
    setTag: mockSetTag,
    setUser: mockSetUser,
    startSpan: mockStartSpan
}));

vi.mock('@sentry/profiling-node', () => ({
    nodeProfilingIntegration: vi.fn(() => ({}))
}));

import * as SentryModule from '../../src/lib/sentry';
import { applyBeforeSend, BEFORE_SEND_NOISE_PATTERNS } from '../../src/lib/sentry';

describe('Sentry Configuration', () => {
    let originalSentryDsn: string | undefined;

    beforeEach(() => {
        // Save and clear Sentry DSN from the validated env object
        originalSentryDsn = envModule.env.HOSPEDA_SENTRY_DSN;
        (envModule.env as unknown as Record<string, unknown>).HOSPEDA_SENTRY_DSN = undefined;
        // Reset all mocks
        vi.clearAllMocks();
        mockIsEnabled.mockReturnValue(false);
        mockFlush.mockResolvedValue(true);
        mockClose.mockResolvedValue(true);
        // Mock console methods to avoid noise in tests
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        // Restore original Sentry DSN in validated env object
        (envModule.env as unknown as Record<string, unknown>).HOSPEDA_SENTRY_DSN =
            originalSentryDsn;
        vi.restoreAllMocks();
    });

    describe('initializeSentry', () => {
        it('should return false when no DSN is provided', () => {
            const result = SentryModule.initializeSentry();

            expect(result).toBe(false);
            expect(mockInit).not.toHaveBeenCalled();
        });

        it('should initialize with DSN from environment', () => {
            (envModule.env as unknown as Record<string, unknown>).HOSPEDA_SENTRY_DSN =
                'https://test@sentry.io/123';

            const result = SentryModule.initializeSentry();

            expect(result).toBe(true);
            expect(mockInit).toHaveBeenCalledWith(
                expect.objectContaining({
                    dsn: 'https://test@sentry.io/123'
                })
            );
        });

        it('should use config override for DSN', () => {
            const result = SentryModule.initializeSentry({
                dsn: 'https://override@sentry.io/456'
            });

            expect(result).toBe(true);
            expect(mockInit).toHaveBeenCalledWith(
                expect.objectContaining({
                    dsn: 'https://override@sentry.io/456'
                })
            );
        });

        it('should respect environment configuration', () => {
            process.env.NODE_ENV = 'production';
            (envModule.env as unknown as Record<string, unknown>).HOSPEDA_SENTRY_DSN =
                'https://test@sentry.io/123';

            const result = SentryModule.initializeSentry();

            expect(result).toBe(true);
        });

        describe('v11 init options (HOS-1892)', () => {
            const envRecord = () => envModule.env as unknown as Record<string, unknown>;
            let originalNodeEnv: unknown;

            beforeEach(() => {
                originalNodeEnv = envRecord().NODE_ENV;
                envRecord().HOSPEDA_SENTRY_DSN = 'https://test@sentry.io/123';
            });

            afterEach(() => {
                envRecord().NODE_ENV = originalNodeEnv;
            });

            const initOptions = (): Record<string, unknown> => {
                SentryModule.initializeSentry();
                return mockInit.mock.calls[0]?.[0] as Record<string, unknown>;
            };

            it('should configure session-based profiling at 0.1 with trace lifecycle in production', () => {
                envRecord().NODE_ENV = 'production';

                const options = initOptions();

                expect(options.profileSessionSampleRate).toBe(0.1);
                expect(options.profileLifecycle).toBe('trace');
                expect(options.tracesSampleRate).toBe(0.1);
                expect(options.integrations).toHaveLength(1);
            });

            it('should scrub secret path segments from spans and breadcrumbs (HOS-2754)', () => {
                envRecord().NODE_ENV = 'production';
                const options = initOptions();
                const secretPath =
                    '/api/v1/public/webhooks/brevo/brevo-path-secret-never-log-me-42';
                const beforeSendSpan = options.beforeSendSpan as (
                    span: Record<string, unknown>
                ) => Record<string, unknown>;
                const beforeBreadcrumb = options.beforeBreadcrumb as (
                    breadcrumb: Record<string, unknown>
                ) => Record<string, unknown> | null;

                const span = beforeSendSpan({ name: `POST ${secretPath}` });
                const breadcrumb = beforeBreadcrumb({
                    category: 'http',
                    data: { url: secretPath }
                });

                expect(span.name).toBe('POST /api/v1/public/webhooks/brevo/[redacted]');
                expect(JSON.stringify(breadcrumb)).not.toContain('never-log-me');
            });

            it('should scrub streamed spans before they leave the process', () => {
                envRecord().NODE_ENV = 'production';
                const options = initOptions();
                const privateQuery = 'ana%40hotel.com';
                const beforeSendSpan = options.beforeSendSpan as (
                    span: Record<string, unknown>
                ) => Record<string, unknown>;

                const span = beforeSendSpan({
                    name: `GET /api/v1/admin/commercial-proposals/?q=${privateQuery}`,
                    attributes: { 'url.query': `q=${privateQuery}` }
                });

                expect(JSON.stringify(span)).not.toContain(privateQuery);
            });

            it('should never use the removed profilesSampleRate option', () => {
                envRecord().NODE_ENV = 'production';

                expect(initOptions()).not.toHaveProperty('profilesSampleRate');
            });

            it('should disable profiling and skip the profiler integration outside production', () => {
                envRecord().NODE_ENV = 'development';

                const options = initOptions();

                expect(options.profileSessionSampleRate).toBe(0);
                expect(options).not.toHaveProperty('integrations');
            });

            it('should not collect cookies, bodies or user info', () => {
                envRecord().NODE_ENV = 'production';

                const dataCollection = initOptions().dataCollection as Record<string, unknown>;

                expect(dataCollection).toBe(SentryModule.SENTRY_DATA_COLLECTION);
                expect(dataCollection.cookies).toBe(false);
                expect(dataCollection.httpBodies).toEqual([]);
                expect(dataCollection.userInfo).toBe(false);
                expect(dataCollection.databaseQueryData).toBe(false);
                expect(dataCollection.queues).toBe(false);
                expect(dataCollection.genAI).toEqual({ inputs: false, outputs: false });
                expect(dataCollection.graphQL).toEqual({ document: false, variables: false });
            });

            it('should deny auth and cookie headers in both directions', () => {
                const { httpHeaders } = SentryModule.SENTRY_DATA_COLLECTION;
                const headers = httpHeaders as {
                    request: { deny: string[] };
                    response: { deny: string[] };
                };

                for (const name of ['authorization', 'cookie', 'token', 'api-key']) {
                    expect(headers.request.deny).toContain(name);
                    expect(headers.response.deny).toContain(name);
                }
                expect(headers.response.deny).toContain('set-cookie');
            });

            it('should collect no URL query params at all', () => {
                expect(SentryModule.SENTRY_DATA_COLLECTION.urlQueryParams).toEqual({ allow: [] });
            });

            it('should strip query_string and the url query part in beforeSend', () => {
                const event = {
                    type: undefined,
                    request: {
                        url: 'https://api.example.com/cb?code=abc&state=xyz#frag',
                        query_string: 'code=abc&state=xyz&token=t'
                    }
                } as unknown as ErrorEvent;

                const result = applyBeforeSend(event);

                expect(result?.request).toEqual({ url: 'https://api.example.com/cb' });
                expect(result?.request).not.toHaveProperty('query_string');
            });

            it('should keep the beforeSend scrubber wired', () => {
                envRecord().NODE_ENV = 'production';

                expect(initOptions().beforeSend).toBe(applyBeforeSend);
            });
        });

        it('should return false when init throws', () => {
            (envModule.env as unknown as Record<string, unknown>).HOSPEDA_SENTRY_DSN =
                'https://test@sentry.io/123';
            mockInit.mockImplementationOnce(function () {
                throw new Error('Init failed');
            });

            const result = SentryModule.initializeSentry();

            expect(result).toBe(false);
        });
    });

    describe('isSentryEnabled', () => {
        it('should return false when not initialized', () => {
            mockIsEnabled.mockReturnValue(false);

            const result = SentryModule.isSentryEnabled();

            expect(result).toBe(false);
        });

        it('should return true when initialized', () => {
            mockIsEnabled.mockReturnValue(true);

            const result = SentryModule.isSentryEnabled();

            expect(result).toBe(true);
        });
    });

    describe('captureBillingError', () => {
        it('should not throw when Sentry is not enabled', () => {
            const error = new Error('Test billing error');
            const context = {
                subscriptionId: 'sub_123',
                planId: 'plan_pro',
                customerEmail: 'test@example.com'
            };

            expect(() => {
                SentryModule.captureBillingError(error, context);
            }).not.toThrow();
        });

        it('should handle error capturing with full context', () => {
            mockIsEnabled.mockReturnValue(true);
            mockCaptureException.mockReturnValue('event-id-123');
            (envModule.env as unknown as Record<string, unknown>).HOSPEDA_SENTRY_DSN =
                'https://test@sentry.io/123';
            SentryModule.initializeSentry();

            const error = new Error('Test billing error');
            const context = {
                subscriptionId: 'sub_123',
                planId: 'plan_pro',
                customerEmail: 'test@example.com',
                billingCycle: 'monthly',
                amount: 9900,
                currency: 'ARS'
            };

            const eventId = SentryModule.captureBillingError(error, context);

            expect(mockCaptureException).toHaveBeenCalledWith(
                error,
                expect.objectContaining({
                    level: 'error',
                    tags: expect.objectContaining({
                        module: 'billing',
                        planId: 'plan_pro'
                    })
                })
            );
            expect(eventId).toBe('event-id-123');
        });

        it('should anonymize email in context', () => {
            const error = new Error('Test error');
            const context = {
                subscriptionId: 'sub_123',
                customerEmail: 'user@example.com'
            };

            SentryModule.captureBillingError(error, context);

            expect(mockCaptureException).toHaveBeenCalledWith(
                error,
                expect.objectContaining({
                    contexts: expect.objectContaining({
                        billing: expect.objectContaining({
                            customerEmail: '***@example.com'
                        })
                    })
                })
            );
        });

        it('should handle missing email gracefully', () => {
            const error = new Error('Test error');
            const context = {
                subscriptionId: 'sub_123'
            };

            expect(() => {
                SentryModule.captureBillingError(error, context);
            }).not.toThrow();
        });
    });

    describe('capturePaymentFailure', () => {
        it('should not throw when Sentry is not enabled', () => {
            const error = new Error('Payment declined');
            const paymentData = {
                subscriptionId: 'sub_123',
                amount: 9900,
                currency: 'ARS',
                failureReason: 'card_declined'
            };

            expect(() => {
                SentryModule.capturePaymentFailure(error, paymentData);
            }).not.toThrow();
        });
    });

    describe('captureWebhookError', () => {
        it('should not throw when Sentry is not enabled', () => {
            const error = new Error('Webhook signature invalid');
            const webhookData = {
                provider: 'mercadopago',
                eventType: 'payment.updated',
                eventId: 'evt_123',
                retryCount: 2
            };

            expect(() => {
                SentryModule.captureWebhookError(error, webhookData);
            }).not.toThrow();
        });
    });

    describe('captureTrialExpiration', () => {
        it('should not throw when Sentry is not enabled', () => {
            const data = {
                subscriptionId: 'sub_123',
                customerEmail: 'test@example.com',
                planId: 'plan_pro',
                daysInTrial: 14,
                converted: false
            };

            expect(() => {
                SentryModule.captureTrialExpiration(data);
            }).not.toThrow();
        });
    });

    describe('setBillingContext', () => {
        it('should not throw when Sentry is not enabled', () => {
            const context = {
                subscriptionId: 'sub_123',
                planId: 'plan_pro',
                customerEmail: 'test@example.com'
            };

            expect(() => {
                SentryModule.setBillingContext(context);
            }).not.toThrow();

            expect(mockSetContext).toHaveBeenCalledWith(
                'billing',
                expect.objectContaining({
                    subscriptionId: 'sub_123',
                    planId: 'plan_pro',
                    customerEmail: '***@example.com'
                })
            );
        });
    });

    describe('clearUserContext', () => {
        it('should not throw when Sentry is not enabled', () => {
            expect(() => {
                SentryModule.clearUserContext();
            }).not.toThrow();

            expect(mockSetUser).toHaveBeenCalledWith(null);
        });
    });

    describe('flushSentry', () => {
        it('should resolve when Sentry is not enabled', async () => {
            const result = await SentryModule.flushSentry(100);

            expect(result).toBe(true);
        });
    });

    describe('closeSentry', () => {
        it('should resolve when Sentry is not enabled', async () => {
            const result = await SentryModule.closeSentry(100);

            expect(result).toBe(true);
        });
    });
});

describe('Billing Error Handler', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe('Error Severity', () => {
        it('should accept different severity levels', () => {
            mockIsEnabled.mockReturnValue(true);
            (envModule.env as unknown as Record<string, unknown>).HOSPEDA_SENTRY_DSN =
                'https://test@sentry.io/123';
            SentryModule.initializeSentry();

            const error = new Error('Test error');
            const context = {
                subscriptionId: 'sub_123'
            };

            // Should not throw with different severities
            expect(() => {
                SentryModule.captureBillingError(error, context, 'error');
                SentryModule.captureBillingError(error, context, 'warning');
                SentryModule.captureBillingError(error, context, 'info');
            }).not.toThrow();

            expect(mockCaptureException).toHaveBeenCalledTimes(3);
        });
    });
});

// ---------------------------------------------------------------------------
// applyBeforeSend — pure filter function unit tests (SPEC-180 T-007)
//
// These tests verify the extracted `applyBeforeSend` function without
// initializing Sentry. They are a regression guard for the denylist logic
// and a correctness check for breadcrumb scrubbing.
// ---------------------------------------------------------------------------

/**
 * Helper to build a minimal ErrorEvent with optional overrides.
 *
 * In the Sentry SDK, `ErrorEvent` is a `BaseEvent` with `type` omitted (undefined),
 * distinguishing it from `Transaction` and `Profile` events. We cast through unknown
 * because test-constructed literals won't satisfy all optional SDK fields.
 */
function makeEvent(overrides: Partial<ErrorEvent> = {}): ErrorEvent {
    return {
        event_id: 'test-event-id',
        ...overrides
    } as unknown as ErrorEvent;
}

describe('applyBeforeSend', () => {
    it('should scrub a webhook secret from the request URL and transaction (HOS-2754)', () => {
        // Arrange
        const secretPath = '/api/v1/public/webhooks/brevo/brevo-path-secret-never-log-me-42';
        const event = makeEvent({
            transaction: `POST ${secretPath}`,
            request: { url: `https://api.hospeda.com.ar${secretPath}` }
        });

        // Act
        const result = applyBeforeSend(event);

        // Assert
        expect(result?.request?.url).toBe(
            'https://api.hospeda.com.ar/api/v1/public/webhooks/brevo/[redacted]'
        );
        expect(JSON.stringify(result)).not.toContain('never-log-me');
    });

    it('should remove database values and keep the error type, stack and tags (HOS-3615)', () => {
        // Arrange: the wording matches no known shape, so only the hint identifies it.
        const frames = [
            { filename: '/app/src/routes/user.ts', function: 'createUser', lineno: 7, colno: 3 }
        ];
        const driverError = Object.assign(new Error('odd wording ana@example.com'), {
            code: '23505',
            severity: 'ERROR',
            table: 'users',
            stack: 'Error: odd wording ana@example.com\n    at createUser (/app/src/routes/user.ts:7:3)'
        });
        const event = makeEvent({
            tags: { http_status: '500' },
            exception: {
                values: [{ type: 'error', value: driverError.message, stacktrace: { frames } }]
            }
        });

        // Act
        const result = applyBeforeSend(event, { originalException: driverError });

        // Assert
        expect(JSON.stringify(result)).not.toContain('ana@example.com');
        expect(result?.exception?.values?.[0]).toEqual({
            type: 'error',
            value: 'Database error: [redacted] (SQLSTATE 23505, table users)',
            stacktrace: { frames }
        });
        expect(result?.tags).toEqual({
            http_status: '500',
            db_sqlstate: '23505',
            db_table: 'users'
        });
    });

    it('should drop query values from the request context, query_string and url (HOS-3617)', () => {
        // Arrange
        const event = makeEvent({
            request: { url: 'https://api.test/x?state=secret', query_string: 'state=secret' },
            contexts: { request: { method: 'GET', url: '/x', query: { state: 'secret' } } }
        });

        // Act
        const result = applyBeforeSend(event);

        // Assert
        expect(JSON.stringify(result)).not.toContain('secret');
        expect(result?.contexts?.request).toEqual({ method: 'GET', url: '/x' });
        expect(result?.request).toEqual({ url: 'https://api.test/x' });
    });

    describe('expected_error:true tag — drop', () => {
        it('should drop events tagged expected_error=true', () => {
            // Arrange
            const event = makeEvent({ tags: { expected_error: 'true' } });

            // Act
            const result = applyBeforeSend(event);

            // Assert — regression guard for SPEC-143 T-143-47 convention
            expect(result).toBeNull();
        });

        it('should pass through events tagged expected_error=false', () => {
            // Arrange
            const event = makeEvent({ tags: { expected_error: 'false' } });

            // Act
            const result = applyBeforeSend(event);

            // Assert
            expect(result).not.toBeNull();
        });
    });

    describe('middleware noise message — drop', () => {
        it('should drop events whose message matches the Sentry middleware noise string', () => {
            // Arrange
            const event = makeEvent({ message: 'Request error caught by Sentry middleware' });

            // Act
            const result = applyBeforeSend(event);

            // Assert
            expect(result).toBeNull();
        });

        it('should drop events whose exception value contains the middleware noise string', () => {
            // Arrange
            const event = makeEvent({
                exception: {
                    values: [
                        {
                            value: 'Request error caught by Sentry middleware at handleRequest:42'
                        }
                    ]
                }
            });

            // Act
            const result = applyBeforeSend(event);

            // Assert
            expect(result).toBeNull();
        });
    });

    describe('BEFORE_SEND_NOISE_PATTERNS denylist — drop', () => {
        it('should export BEFORE_SEND_NOISE_PATTERNS as a readonly array', () => {
            expect(Array.isArray(BEFORE_SEND_NOISE_PATTERNS)).toBe(true);
            expect(BEFORE_SEND_NOISE_PATTERNS.length).toBeGreaterThan(0);
        });

        it('should drop messages matching the 5xx HTTP logger pattern', () => {
            // Arrange
            const event = makeEvent({ message: '[http] GET /api/v1/test responded with 500' });

            // Act
            const result = applyBeforeSend(event);

            // Assert
            expect(result).toBeNull();
        });

        it('should drop messages matching the transform-pipeline body dump pattern', () => {
            // Arrange
            const event = makeEvent({ message: '[transform] response body: {"foo":"bar"}' });

            // Act
            const result = applyBeforeSend(event);

            // Assert
            expect(result).toBeNull();
        });
    });

    describe('responseBody in extra — strip (not drop)', () => {
        it('should strip responseBody from event.extra while keeping the event', () => {
            // Arrange
            const event = makeEvent({
                extra: { responseBody: '{"sensitive":"data"}', requestId: 'req-abc' }
            });

            // Act
            const result = applyBeforeSend(event);

            // Assert — event is kept but responseBody is removed
            expect(result).not.toBeNull();
            expect((result?.extra as Record<string, unknown>).responseBody).toBeUndefined();
            expect((result?.extra as Record<string, unknown>).requestId).toBe('req-abc');
        });

        it('should pass through events whose extra has no responseBody', () => {
            // Arrange
            const event = makeEvent({ extra: { requestId: 'req-xyz' } });

            // Act
            const result = applyBeforeSend(event);

            // Assert
            expect(result).not.toBeNull();
            expect((result?.extra as Record<string, unknown>).requestId).toBe('req-xyz');
        });
    });

    describe('breadcrumb scrubbing', () => {
        it('should redact breadcrumb data keys that contain token/key/secret/password', () => {
            // Arrange
            const event = makeEvent({
                breadcrumbs: [
                    {
                        category: 'auth',
                        data: {
                            accessToken: 'abc123',
                            apiKey: 'sk-secret',
                            password: 'hunter2',
                            username: 'alice'
                        }
                    }
                ]
            });

            // Act
            const result = applyBeforeSend(event);

            // Assert
            expect(result).not.toBeNull();
            const crumb = result?.breadcrumbs?.[0];
            expect(crumb?.data?.accessToken).toBe('[REDACTED]');
            expect(crumb?.data?.apiKey).toBe('[REDACTED]');
            expect(crumb?.data?.password).toBe('[REDACTED]');
            // Non-sensitive key preserved
            expect(crumb?.data?.username).toBe('alice');
        });

        it('should leave breadcrumbs without data untouched', () => {
            // Arrange
            const event = makeEvent({
                breadcrumbs: [{ category: 'navigation', message: 'page transition' }]
            });

            // Act
            const result = applyBeforeSend(event);

            // Assert
            expect(result).not.toBeNull();
            expect(result?.breadcrumbs?.[0]?.message).toBe('page transition');
        });
    });

    describe('actionable events — pass through', () => {
        it('should pass through actionable error events with no matching patterns', () => {
            // Arrange
            const event = makeEvent({
                message: 'cron bootstrap failure: DB_CONNECTION_REFUSED',
                tags: { module: 'cron' },
                exception: {
                    values: [{ type: 'Error', value: 'ECONNREFUSED' }]
                }
            });

            // Act
            const result = applyBeforeSend(event);

            // Assert
            expect(result).not.toBeNull();
            expect(result?.message).toBe('cron bootstrap failure: DB_CONNECTION_REFUSED');
        });

        it('should pass through events with no message and no matching tags', () => {
            // Arrange — minimal event with only an exception and no noise markers
            const event = makeEvent({
                exception: {
                    values: [{ type: 'TypeError', value: 'Cannot read property x of undefined' }]
                }
            });

            // Act
            const result = applyBeforeSend(event);

            // Assert
            expect(result).not.toBeNull();
        });
    });
});
