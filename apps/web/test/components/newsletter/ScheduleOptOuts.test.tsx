import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NewsletterScheduleOptOuts } from '../../../src/components/newsletter/NewsletterScheduleOptOuts.client';
import { NewsletterUnsubscribeConfirm } from '../../../src/components/newsletter/NewsletterUnsubscribeConfirm.client';
import { ScheduleOptOutConfirm } from '../../../src/components/newsletter/ScheduleOptOutConfirm.client';

vi.mock('../../../src/lib/env', () => ({ getApiUrl: () => 'https://api.example.test' }));
vi.mock('../../../src/lib/i18n', async () => {
    const { tFromCatalog } = await import('../../helpers/i18n-catalog');
    return { createTranslations: () => ({ t: tFromCatalog }) };
});

afterEach(() => {
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
});

const confirmationPages = [
    [
        'baja-resumen',
        'newsletter:pending-schedule-optout',
        ScheduleOptOutConfirm,
        'Confirmar baja del resumen'
    ],
    [
        'unsubscribe',
        'newsletter:pending-unsubscribe',
        NewsletterUnsubscribeConfirm,
        'Confirmar baja'
    ]
] as const;

function runTokenScrubber({
    storageKey,
    readyState = 'loading'
}: {
    readonly storageKey: string;
    readonly readyState?: DocumentReadyState;
}) {
    const component = readFileSync(
        resolve(__dirname, '../../../src/components/newsletter/StripNewsletterToken.astro'),
        'utf8'
    );
    const script =
        component.match(/<script is:inline data-astro-rerun[^>]*>([\s\S]*?)<\/script>/)?.[1] ?? '';
    runInNewContext(script, {
        window,
        URL,
        document: { readyState, currentScript: { dataset: { storageKey } } }
    });
}

function simulateNavigation(type?: NavigationTimingType) {
    vi.stubGlobal('performance', {
        getEntriesByType: (entryType: string) =>
            entryType === 'navigation' && type ? [{ type }] : []
    });
}

it.each(
    confirmationPages
)('recovers the newest %s credential on reload and clears it only after success', async (slug, storageKey, Island, button) => {
    const path = `/es/newsletter/${slug}/`;
    window.sessionStorage.setItem(storageKey, 'previous-token');
    window.sessionStorage.setItem('newsletter:other-flow', 'other-token');
    simulateNavigation('navigate');
    window.history.replaceState(null, '', `${path}?token=fixture-token`);
    runTokenScrubber({ storageKey });
    expect(window.location.pathname + window.location.search).toBe(path);
    expect(window.sessionStorage.getItem(storageKey)).toBe('fixture-token');

    const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(
            Response.json({ data: { status: 'opted_out', publicName: 'Weekly' } })
        );
    vi.stubGlobal('fetch', fetchMock);
    simulateNavigation('reload');
    runTokenScrubber({ storageKey });
    const page = render(
        <Island
            token=""
            locale="es"
        />
    );
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: button }));
    await screen.findByText(/No pudimos|No se pudo|Ocurrió/i);
    expect(window.sessionStorage.getItem(storageKey)).toBe('fixture-token');

    page.unmount();
    render(
        <Island
            token=""
            locale="es"
        />
    );
    fireEvent.click(await screen.findByRole('button', { name: button }));
    await waitFor(() => expect(window.sessionStorage.getItem(storageKey)).toBeNull());
    expect(window.sessionStorage.getItem('newsletter:other-flow')).toBe('other-token');
    expect(fetchMock.mock.calls.map(([, init]) => init.body)).toEqual([
        '{"token":"fixture-token"}',
        '{"token":"fixture-token"}'
    ]);
});

it.each(
    confirmationPages.flatMap((page) =>
        (['navigate', 'back_forward', 'soft navigation', 'missing timing'] as const).map(
            (visit) => ({
                slug: page[0],
                storageKey: page[1],
                Island: page[2],
                button: page[3],
                visit
            })
        )
    )
)('$slug rejects a tokenless $visit and does not recover on a subsequent reload', ({
    slug,
    storageKey,
    Island,
    button,
    visit
}) => {
    const path = `/es/newsletter/${slug}/`;
    simulateNavigation('navigate');
    window.history.replaceState(null, '', `${path}?token=first-token`);
    runTokenScrubber({ storageKey });
    window.history.pushState(null, '', `${path}?token=second-token`);
    runTokenScrubber({ storageKey });
    expect(window.sessionStorage.getItem(storageKey)).toBe('second-token');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    simulateNavigation(
        visit === 'soft navigation' ? 'reload' : visit === 'missing timing' ? undefined : visit
    );
    runTokenScrubber({
        storageKey,
        readyState: visit === 'soft navigation' ? 'complete' : 'loading'
    });
    const page = render(
        <Island
            token=""
            locale="es"
        />
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
        /Enlace inválido|Este enlace no es válido/i
    );
    expect(screen.queryByRole('button', { name: button })).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem(storageKey)).toBeNull();

    page.unmount();
    simulateNavigation('reload');
    runTokenScrubber({ storageKey });
    render(
        <Island
            token=""
            locale="es"
        />
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
        /Enlace inválido|Este enlace no es válido/i
    );
    expect(fetchMock).not.toHaveBeenCalled();
});

it.each([
    'NewsletterScheduleOptOuts',
    'ScheduleOptOutConfirm'
])('keeps wire requests and schemas out of %s', (island) => {
    const source = readFileSync(
        resolve(__dirname, `../../../src/components/newsletter/${island}.client.tsx`),
        'utf8'
    );
    expect(source).not.toMatch(/\bfetch\s*\(|@repo\/schemas|\/api\/v1\//);
});

it('does not submit during render and shows the digest name after explicit confirmation', async () => {
    const fetchMock = vi
        .fn()
        .mockResolvedValue(Response.json({ data: { status: 'opted_out', publicName: 'Weekly' } }));
    vi.stubGlobal('fetch', fetchMock);
    render(
        <ScheduleOptOutConfirm
            token="fixture-token"
            locale="es"
        />
    );
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Confirmar baja del resumen' }));

    expect(await screen.findByText(/Ya no recibirás/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Gestionar mis resúmenes' })).toHaveAttribute(
        'href',
        '/es/mi-cuenta/newsletter/#schedule-opt-outs'
    );
    expect(fetchMock.mock.calls).toEqual([
        [
            'https://api.example.test/api/v1/public/newsletter/schedule-optout',
            expect.objectContaining({
                method: 'POST',
                credentials: 'omit',
                body: '{"token":"fixture-token"}'
            })
        ]
    ]);
});

it('reloads the server list when another tab has already reverted the selected preference', async () => {
    const row = {
        scheduleId: 'ca6b18f5-b23d-4b21-866c-8ec89c673bf0',
        publicName: 'Weekly',
        subscriberStatus: 'active',
        optedOutAt: '2026-12-01T11:00:00Z'
    };
    const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(Response.json({ data: [row] }))
        .mockResolvedValueOnce(new Response(null, { status: 404 }))
        .mockResolvedValueOnce(
            Response.json({
                data: [
                    {
                        ...row,
                        scheduleId: 'ca6b18f5-b23d-4b21-866c-8ec89c673bf1',
                        publicName: 'Monthly'
                    }
                ]
            })
        );
    vi.stubGlobal('fetch', fetchMock);
    render(
        <NewsletterScheduleOptOuts
            apiUrl="https://api.example.test"
            locale="es"
        />
    );
    expect(await screen.findByText('Weekly')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Volver a recibir' }));

    expect(await screen.findByText('Monthly')).toBeInTheDocument();
    expect(screen.queryByText('Weekly')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(fetchMock.mock.calls[2]).toEqual([
        'https://api.example.test/api/v1/protected/newsletter/schedule-optouts',
        expect.objectContaining({ credentials: 'include' })
    ]);
});

it.each([
    ['active', 'Eliminaste la preferencia de no recibir «Weekly».'],
    ['unsubscribed', 'Eliminaste la preferencia de «Weekly». No estás suscrito al newsletter.'],
    ['bounced', 'Eliminaste la preferencia de «Weekly». No estás suscrito al newsletter.'],
    ['complained', 'Eliminaste la preferencia de «Weekly». No estás suscrito al newsletter.']
] as const)('reverts the preference and describes the outcome for a %s subscriber', async (subscriberStatus, message) => {
    const scheduleId = 'ca6b18f5-b23d-4b21-866c-8ec89c673bf0';
    const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
            Response.json({
                data: [
                    {
                        scheduleId,
                        publicName: 'Weekly',
                        optedOutAt: '2026-12-01T11:00:00Z',
                        subscriberStatus
                    }
                ]
            })
        )
        .mockResolvedValueOnce(Response.json({ data: { status: 'reverted' } }));
    vi.stubGlobal('fetch', fetchMock);
    render(
        <NewsletterScheduleOptOuts
            apiUrl="https://api.example.test"
            locale="es"
        />
    );
    expect(await screen.findByText('Weekly')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Volver a recibir' }));

    await waitFor(() => expect(screen.queryByText('Weekly')).not.toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent(message);
    expect(fetchMock.mock.calls[1]).toEqual([
        `https://api.example.test/api/v1/protected/newsletter/schedule-optouts/${scheduleId}`,
        { method: 'DELETE', credentials: 'include' }
    ]);
});
