import type * as SentryModule from '@sentry/react';
import type { ErrorEvent } from '@sentry/react';
import { vi } from 'vitest';

/** The events that left for Sentry, after `beforeSend`. */
export const sentEvents: ErrorEvent[] = [];

/**
 * The real SDK with a transport that keeps the events. Without `Dedupe`, which would hide an
 * error reported twice. Use it as `vi.mock('@sentry/react', keepSentEvents)`.
 */
export async function keepSentEvents(
    importOriginal: () => Promise<unknown>
): Promise<typeof SentryModule> {
    const sentry = (await importOriginal()) as typeof SentryModule;
    return {
        ...sentry,
        init: (options) =>
            sentry.init({
                ...options,
                defaultIntegrations: sentry
                    .getDefaultIntegrations({})
                    .filter(({ name }) => name !== 'Dedupe'),
                transport: () => ({
                    send: async (envelope) => {
                        for (const [header, payload] of envelope[1]) {
                            if (header.type === 'event') sentEvents.push(payload as ErrorEvent);
                        }
                        return {};
                    },
                    flush: async () => true
                })
            })
    };
}

/** Starts Sentry as a deploy does. The file must mock `@/env` with a DSN. */
export async function startSentry(): Promise<void> {
    vi.stubEnv('DEV', false);
    vi.stubEnv('PROD', true);
    const { initSentry, isSentryInitialized } = await import('@/lib/sentry');
    initSentry();
    if (!isSentryInitialized()) throw new Error('Sentry did not start');
    sentEvents.length = 0;
}

/** The values of `@/env` a deploy with Sentry has. */
export const SENTRY_ENV = {
    VITE_API_URL: 'https://api.example.test',
    VITE_SENTRY_DSN: 'https://key@o1.ingest.sentry.io/1',
    VITE_SENTRY_ENVIRONMENT: 'test',
    VITE_SENTRY_RELEASE: 'test',
    VITE_SENTRY_PROJECT: 'hospeda-admin'
};
