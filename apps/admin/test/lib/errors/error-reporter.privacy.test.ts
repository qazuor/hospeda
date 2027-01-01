/**
 * What the reporter sends of a failed request holds nothing of a person (HOS-3919,
 * AC-F1-6.6). Reads the event that leaves the SDK, after `applyBeforeSend`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, reportApiError, reportError, reportNetworkError } from '@/lib/errors';
import { SENTRY_ENV, sentEvents, startSentry } from '../../helpers/sent-sentry-events';

vi.mock('@/env', () => ({ env: SENTRY_ENV }));
vi.mock('@sentry/react', async (importOriginal) => {
    const { keepSentEvents } = await import('../../helpers/sent-sentry-events');
    return keepSentEvents(importOriginal);
});

const EMAIL = 'ana.perez@example.com';
const REQUEST_ID = '0b1e7f0c-9e3a-4d0c-8f5e-1a2b3c4d5e6f';

/** Everything the server and the address can carry, with the person in all of it. */
const personalError = (requestId: string = REQUEST_ID) =>
    new ApiError(`No existe ${EMAIL}`, {
        status: 500,
        method: 'PATCH',
        code: EMAIL as never,
        url: `https://api.example.test/api/v1/admin/users/${EMAIL}?q=${EMAIL}`,
        details: { email: EMAIL, nombre: 'Ana Perez' },
        body: {
            error: { message: `No existe ${EMAIL}`, code: EMAIL },
            data: { nombre: 'Ana Perez' },
            metadata: { requestId }
        }
    });

const lastEvent = async () => {
    await vi.waitFor(() => expect(sentEvents).toHaveLength(1));
    return sentEvents[0];
};

const expectClean = (event: unknown) => {
    const text = decodeURIComponent(JSON.stringify(event)).toLowerCase();
    for (const personal of ['ana', 'perez', 'example.com']) expect(text).not.toContain(personal);
};

beforeEach(async () => {
    window.history.replaceState(null, '', `/clientes/usuarios/${EMAIL}?q=${EMAIL}`);
    await startSentry();
});

describe('the event of a failed request', () => {
    it('should name the request and drop everything else', async () => {
        reportApiError(personalError());
        const event = await lastEvent();

        expectClean(event);
        expect(event?.exception?.values).toHaveLength(1);
        expect(event?.exception?.values?.[0]).toMatchObject({
            type: 'ApiError',
            value: 'API 500 PATCH /api/v1/admin/users/:x'
        });
        expect(event?.exception?.values?.[0]?.stacktrace).toBeUndefined();
        expect(event?.tags).toMatchObject({
            statusCode: '500',
            errorCode: 'UNKNOWN',
            requestId: REQUEST_ID
        });
        expect(event?.extra?.apiDetails).toEqual({ status: 500, code: 'UNKNOWN', method: 'PATCH' });
    });

    it('should drop a request id that is not one', async () => {
        reportApiError(personalError(EMAIL));
        const event = await lastEvent();
        expectClean(event);
        expect(event?.tags).not.toHaveProperty('requestId');
    });

    it('should drop the context of whoever reports it', async () => {
        reportError({ error: personalError(), context: { nombre: 'Ana Perez', action: 'save' } });
        expectClean(await lastEvent());
    });

    it('should drop the text of a request with no answer', async () => {
        reportNetworkError(new TypeError(`Failed to fetch /usuarios/${EMAIL} Ana Perez`));
        const event = await lastEvent();
        expectClean(event);
        expect(event?.exception?.values?.[0]?.value).toMatch(/^Red/);
    });
});
