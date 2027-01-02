import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';
import { Route } from '@/routes/_authed/plataforma/corridas';
import { mountInsight } from '../billing-insights/insight-test-helpers';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: React.ReactNode }) => children
}));

const id = '8bddaf3b-a558-4deb-9acf-9dd1cfdd98a1';
const html = '<b>Provider rejected the item</b>';
const run = {
    id,
    status: 'failed',
    jobName: 'cleanup',
    executionMode: 'manual',
    dryRun: false,
    startedAt: null,
    finishedAt: '2026-04-01T12:01:00Z',
    createdAt: '2026-04-01T12:01:00Z',
    durationMs: 123,
    processed: 7,
    errors: 2,
    errorMessage: 'Connection refused'
};

function mockDetail({
    detail,
    missing
}: {
    readonly detail?: unknown;
    readonly missing?: boolean;
}) {
    vi.mocked(fetchApi).mockImplementation(
        async ({
            path,
            schema
        }: {
            readonly path: string;
            readonly schema?: { readonly parse: (value: unknown) => unknown };
        }) => {
            if (path === '/api/v1/admin/cron') return { status: 200, data: { data: { jobs: [] } } };
            if (path === `/api/v1/admin/cron/runs/${id}`) {
                if (missing) throw new ApiError(`Not found: ${id}`, { status: 404 });
                return { status: 200, data: schema?.parse(detail) };
            }
            return { status: 200, data: { items: [run], total: 55, page: 2, pageSize: 50 } };
        }
    );
}

it('opens a failed run from the list, keeps its URL filters and renders nested data as text', async () => {
    mockDetail({ detail: { ...run, details: { provider: { message: html, runId: id } } } });
    const history = mountInsight(Route, '/plataforma/corridas?status=failed&page=2');
    fireEvent.click(await screen.findByRole('button', { name: 'Ver detalle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Detalle de la corrida' });
    const content = within(dialog);
    expect(await content.findByText('Connection refused')).toBeVisible();
    expect(content.getByText('Fallida')).toHaveClass('text-destructive');
    for (const value of ['123 ms', '7', '2', 'provider'])
        expect(content.getByText(value)).toBeVisible();
    expect(content.getByText(/<b>Provider rejected the item<\/b>/)).toBeVisible();
    expect(dialog.querySelector('b')).toBeNull();
    expect(dialog).not.toHaveTextContent(id);
    expect(history.location.search).toContain(`run=${id}`);
    expect(history.location.search).toContain('page=2');
    fireEvent.click(content.getByRole('button', { name: 'Cerrar' }));
    await waitFor(() => expect(history.location.search).not.toContain('run='));
    expect(history.location.search).toContain('status=failed');
    expect(history.location.search).toContain('page=2');
});

it('deep-links to a partial run and folds large details while retaining unknown values', async () => {
    mockDetail({
        detail: {
            ...run,
            status: 'partial',
            durationMs: null,
            processed: null,
            errors: null,
            errorMessage: null,
            details: { payload: 'x'.repeat(300) }
        }
    });
    mountInsight(Route, `/plataforma/corridas?run=${id}`);
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByText('Parcial')).toHaveClass('text-warning');
    expect(dialog.queryByText('Correcta')).not.toBeInTheDocument();
    expect(dialog.getAllByText('Sin datos')).toHaveLength(4);
    expect(dialog.getByText('Datos de la corrida').closest('details')).not.toHaveAttribute('open');
});

it('shows an absent run without leaking its id', async () => {
    mockDetail({ missing: true });
    mountInsight(Route, `/plataforma/corridas?run=${id}`);
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('No se encontró esta corrida.')).toBeVisible();
    expect(dialog).not.toHaveTextContent(id);
});
