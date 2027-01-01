/**
 * The error screen of a record whose address holds a name does not send it (HOS-3921).
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import { createErrorComponent } from '@/lib/factories';
import { SENTRY_ENV, sentEvents, startSentry } from '../../helpers/sent-sentry-events';

vi.mock('@/env', () => ({ env: SENTRY_ENV }));
vi.mock('@sentry/react', async (importOriginal) => {
    const { keepSentEvents } = await import('../../helpers/sent-sentry-events');
    return keepSentEvents(importOriginal);
});

beforeEach(async () => {
    window.history.replaceState(null, '', '/clientes/usuarios/ana-perez?q=ana@example.com#ana');
    await startSentry();
});

it.each([
    [
        'a failure of the API',
        new ApiError('No existe Ana Perez', {
            status: 500,
            method: 'GET',
            url: 'https://api.example.test/api/v1/admin/users/ana-perez?q=ana',
            body: { error: { message: 'Ana Perez' } }
        }),
        'API 500 GET /api/v1/admin/users/:x'
    ],
    [
        'a bug of the page',
        new Error('Broken at https://admin.example.test/clientes/usuarios/ana-perez'),
        'Broken at [dirección]'
    ]
])('should not send the name after %s', async (_name, error, message) => {
    const Screen = createErrorComponent('User');
    render(
        <QueryClientProvider client={new QueryClient()}>
            <Screen
                error={error}
                reset={() => undefined}
            />
        </QueryClientProvider>
    );
    await waitFor(() => expect(sentEvents).toHaveLength(1));

    const [event] = sentEvents;
    expect(event?.exception?.values?.[0]?.value).toBe(message);
    expect(event?.request?.url).toBe('/clientes/usuarios/:x');
    const text = JSON.stringify(event).toLowerCase();
    for (const personal of ['ana-perez', 'ana perez', 'ana@', 'q=ana', '#ana'])
        expect(text).not.toContain(personal);
});
