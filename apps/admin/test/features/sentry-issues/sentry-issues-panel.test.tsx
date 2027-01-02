import { fireEvent, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { Route } from '@/routes/_authed/plataforma/errores';
import { mountInsight } from '../billing-insights/insight-test-helpers';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: React.ReactNode }) => children
}));

const api = {
    id: '1',
    title: 'API failed',
    count: 17,
    userCount: 8,
    lastSeen: '2026-12-31T17:32:00Z',
    permalink: 'https://hospeda.sentry.io/issues/1/',
    project: { slug: 'hospeda-api' }
};
const web = {
    ...api,
    id: '2',
    title: 'Web failed',
    lastSeen: '2026-12-31T17:33:00Z',
    project: { slug: 'hospeda-web' }
};
const admin = {
    ...api,
    id: '3',
    title: 'Panel failed',
    lastSeen: '2026-12-31T17:31:00Z',
    project: { slug: 'hospeda-admin' }
};
const totals = [api, web, admin].map(({ project }) => ({ project: project.slug, open: 1 }));
const address = '/plataforma/errores';

it('shows recent issues first, with counts, app, time, a safe link and a URL filter', async () => {
    vi.mocked(fetchApi).mockResolvedValue({
        status: 200,
        data: { state: 'ok', issues: [api, admin, web], totals, hasMore: true, lastGood: null }
    });
    const history = mountInsight(Route, address);
    const table = await screen.findByRole('table');
    expect(
        within(table)
            .getAllByRole('row')
            .slice(1)
            .map((row) => row.textContent)
    ).toEqual([
        expect.stringContaining('Web failed'),
        expect.stringContaining('API failed'),
        expect.stringContaining('Panel failed')
    ]);
    const row = within(table).getByRole('row', { name: /API failed/ });
    expect(within(row).getByText('API')).toBeVisible();
    expect(within(row).getByText('17')).toBeVisible();
    expect(within(row).getByText('8')).toBeVisible();
    expect(within(row).getByText(/14:32/)).toBeVisible();
    const link = within(row).getByRole('link', { name: 'Abrir en Sentry' });
    expect(link).toHaveAttribute('href', api.permalink);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    fireEvent.click(screen.getByRole('button', { name: /API.*1\+/ }));
    await vi.waitFor(() => expect(history.location.search).toBe('?app=api'));
    await vi.waitFor(() => expect(screen.queryByText('Web failed')).not.toBeInTheDocument());
    expect(screen.getByText('API failed')).toBeVisible();
});

it('shows the healthy empty state only for successful reads', async () => {
    vi.mocked(fetchApi).mockResolvedValue({
        status: 200,
        data: {
            state: 'ok',
            issues: [],
            totals: [{ project: 'hospeda-api', open: 0 }],
            hasMore: false,
            lastGood: null
        }
    });
    mountInsight(Route, address);
    expect(await screen.findByText('No hay problemas abiertos')).toBeVisible();
    expect(screen.getByRole('button', { name: /API.*0/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /Web.*Sin datos/ })).toBeVisible();
});

it.each([
    ['not_configured', 'Sentry no está configurado en este entorno'],
    ['unauthorized', 'Sentry rechazó el acceso'],
    ['rate_limited', 'Sentry limitó las consultas'],
    ['timeout', 'Sentry no respondió a tiempo'],
    ['invalid_response', 'Sentry devolvió una respuesta inesperada'],
    ['error', 'No se pudieron leer los problemas de Sentry']
])('shows a Spanish unavailable reason for %s', async (reason, message) => {
    vi.mocked(fetchApi).mockResolvedValue({
        status: 200,
        data: {
            state: 'unavailable',
            reason,
            issues: [],
            totals: [],
            hasMore: false,
            lastGood: null
        }
    });
    mountInsight(Route, address);
    expect(await screen.findByText(`Sin datos: ${message}`)).toBeVisible();
    expect(screen.queryByText('No hay problemas abiertos')).not.toBeInTheDocument();
});

it('keeps the timestamped last good list, filtered by the address', async () => {
    vi.mocked(fetchApi).mockResolvedValue({
        status: 200,
        data: {
            state: 'unavailable',
            reason: 'timeout',
            issues: [],
            totals: [],
            hasMore: false,
            lastGood: { issues: [api, web], fetchedAt: '2026-12-31T17:32:00Z' }
        }
    });
    mountInsight(Route, `${address}?app=web`);
    expect(await screen.findByText(/Datos de las 14:32/)).toBeVisible();
    expect(screen.getByText('Web failed')).toBeVisible();
    expect(screen.queryByText('API failed')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Web.*Sin datos/ })).toHaveAttribute(
        'aria-pressed',
        'true'
    );
});
