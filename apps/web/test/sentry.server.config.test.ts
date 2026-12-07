/**
 * @file sentry.server.config.test.ts
 * @description HOS-2765: the server Sentry config installs the shared scrub on errors AND
 * transactions, so a receipt link's `?t=` token never leaves the process.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sentryInitMock = vi.fn();
vi.mock('@sentry/astro', () => ({ init: (...args: unknown[]) => sentryInitMock(...args) }));

describe('web sentry.server.config', () => {
    beforeEach(() => {
        vi.resetModules();
        sentryInitMock.mockClear();
        vi.stubEnv('PUBLIC_SENTRY_DSN', 'https://key@o123.ingest.sentry.io/123');
    });

    it('installs and applies the scrub on beforeSend and beforeSendTransaction', async () => {
        const { scrubSentryEvent } = await import('../src/lib/observability/sentry-privacy');
        await import('../sentry.server.config');

        const options = sentryInitMock.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(options.beforeSend).toBe(scrubSentryEvent);
        expect(options.beforeSendTransaction).toBe(scrubSentryEvent);
        const event = {
            request: {
                url: 'https://hospeda.test/es/mi-cuenta/recibos/x/?t=SECRET',
                query_string: 't=SECRET'
            }
        };
        const scrubbed = (options.beforeSendTransaction as typeof scrubSentryEvent)(event);
        expect(JSON.stringify(scrubbed)).not.toContain('SECRET');
    });
});
