import { redactSearchParams } from '@repo/utils';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { cleanUmamiAddress } from '@/lib/analytics/umami-address';
import { fetchApi } from '@/lib/api/client';
import { toRouteTemplate } from '@/lib/sentry/sanitize-event';
import { mailPage, mountMail, queuedMail } from './outgoing-mail-fixtures';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/features/outgoing-mail/components/MailStatusSummary', () => ({
    MailStatusSummary: () => null
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: React.ReactNode }) => children
}));

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

it.each([
    'ANA',
    'ana'
])('finds the same queue and app mail in server order for %s', async (local) => {
    vi.mocked(fetchApi).mockResolvedValue(
        mailPage({
            rows: [
                queuedMail,
                {
                    ...queuedMail,
                    id: queuedMail.id.replace('outbox:', 'log:'),
                    source: 'app',
                    templateName: 'Verificación',
                    subject: 'Confirmá tu correo',
                    status: 'sent',
                    createdAt: '2026-03-31T12:00:00Z'
                }
            ]
        })
    );
    mountMail({ search: `?recipient=${local}%40example.test` });
    expect(await screen.findByText('Confirmá tu correo')).toBeVisible();
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('Bienvenida')).toBeVisible();
    expect(within(rows[0]).getByText('Cola')).toBeVisible();
    expect(within(rows[0]).getByText('Sin datos')).toBeVisible();
    expect(within(rows[1]).getByText('Envío de la aplicación')).toBeVisible();
    expect(within(rows[1]).getByText(/31\/03\/2026/)).toBeVisible();
    expect(within(rows[1]).getByText('Brevo lo aceptó, todavía no avisó que llegó')).toBeVisible();
    expect(fetchApi).toHaveBeenCalledWith(
        expect.objectContaining({
            path: '/api/v1/admin/outgoing-mail?recipient=ana%40example.test&page=1&pageSize=25'
        })
    );
});

it('shows waiting and retry attempts without another log row', async () => {
    vi.mocked(fetchApi).mockResolvedValue(
        mailPage({
            rows: [
                queuedMail,
                {
                    ...queuedMail,
                    id: queuedMail.id.replace(/1$/, '2'),
                    status: 'retrying',
                    attempts: 1
                }
            ]
        })
    );
    expect(mountMail().container).not.toHaveTextContent(queuedMail.id);
    const table = within(await screen.findByRole('table'));
    expect(table.getByText('En espera')).toBeVisible();
    expect(screen.getByText('0 intentos')).toBeVisible();
    expect(table.getByText('Reintentando')).toBeVisible();
    expect(screen.getByText('1 intento')).toBeVisible();
});

it('distinguishes loading, failure, empty and filtered empty and clears the URL', async () => {
    let rejectPage: (error: Error) => void = () => {};
    const failure = new Promise<never>((_resolve, reject) => {
        rejectPage = reject;
    });
    vi.mocked(fetchApi).mockReturnValueOnce(failure).mockResolvedValue(mailPage());
    const { history } = mountMail();
    expect(await screen.findByText('Cargando…')).toBeVisible();
    rejectPage(new Error('Offline'));
    expect(await screen.findByText('No pudimos cargar estos datos.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('No hay mails registrados')).toBeVisible();
    const input = screen.getByRole('searchbox', { name: 'Dirección de correo' });
    fireEvent.change(input, { target: { value: 'ana@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }));
    expect(await screen.findByText('No tenemos registro de mails a esta dirección')).toBeVisible();
    expect(new URLSearchParams(history.location.search).get('recipient')).toBe('ana@example.test');
    fireEvent.change(screen.getByRole('combobox', { name: 'Estado' }), {
        target: { value: 'waiting' }
    });
    expect(await screen.findByText('No hay mails con esos filtros')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    await waitFor(() => expect(history.location.search).toBe(''));
    expect(input).toHaveValue('');
});

it('keeps prior rows until the next page arrives', async () => {
    let resolvePage: (page: ReturnType<typeof mailPage>) => void = () => {};
    const next = new Promise<ReturnType<typeof mailPage>>((resolve) => {
        resolvePage = resolve;
    });
    vi.mocked(fetchApi)
        .mockResolvedValueOnce(mailPage({ rows: [queuedMail], total: 26 }))
        .mockReturnValue(next);
    const { history } = mountMail();
    expect(await screen.findByText('Bienvenida')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(new URLSearchParams(history.location.search).get('page')).toBe('2'));
    expect(screen.getByText('Bienvenida')).toBeVisible();
    resolvePage(
        mailPage({ rows: [{ ...queuedMail, templateName: 'Otra plantilla' }], page: 2, total: 26 })
    );
    expect(await screen.findByText('Otra plantilla')).toBeVisible();
});

it('redacts searched addresses and identifiers before telemetry', () => {
    const url =
        '/comunicacion/correo-saliente?recipient=ana%40example.test&recipientUserId=private-id&templateId=private-template';
    expect(redactSearchParams({ value: url })).not.toMatch(/ana|private-/);
    expect(cleanUmamiAddress({ value: url })).not.toMatch(/ana|private-/);
    expect(toRouteTemplate(url)).toBe('/comunicacion/correo-saliente');
});
