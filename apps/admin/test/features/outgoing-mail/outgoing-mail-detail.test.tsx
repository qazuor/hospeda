import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { errorLabel } from '@/features/outgoing-mail/error-labels';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';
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

it.each([
    ['suppressed:opt_out', 'La persona pidió no recibir este tipo de mail'],
    ['suppressed:daily_cap', 'Ya recibió el máximo de mails por hoy'],
    [
        'suppressed:recipient_not_allowlisted',
        'En este entorno sólo se manda a direcciones permitidas'
    ],
    ['suppressed:account_deleted', 'La cuenta de esa persona fue borrada'],
    ['undeliverable:hard_bounce', 'Esa dirección rechazó el mail de forma definitiva'],
    ['undeliverable:retries_exhausted', 'Brevo lo rechazó en todos los intentos'],
    ['mailbox_full', 'La casilla está llena'],
    ['mailbox_not_found', 'Esa dirección no existe'],
    ['rejected_as_spam', 'El correo de destino lo tomó como no deseado'],
    ['domain_problem', 'El dominio de esa dirección tiene un problema'],
    ['temporary', 'Un problema pasajero del correo de destino'],
    ['unknown', 'Brevo no dio un motivo que reconozcamos'],
    ['https://example.test/private', 'Falló por un motivo que no reconocemos']
])('translates %s without falling back to provider text', (marker, label) => {
    expect(errorLabel({ marker, notice: true })).toBe(label);
});

it('opens the URL-selected mail and shows the safe timeline in sequence', async () => {
    const at = queuedMail.createdAt;
    vi.mocked(fetchApi).mockImplementation(async ({ path }) =>
        path.includes('?')
            ? mailPage()
            : {
                  status: 200,
                  data: {
                      ...queuedMail,
                      subject: 'Never shown inside the panel',
                      timeline: [
                          { at, kind: 'created', detail: null },
                          { at, kind: 'attempt', detail: 'https://example.test/private' },
                          { at, kind: 'sent', detail: null },
                          { at, kind: 'notice', detail: 'mailbox_full' }
                      ]
                  }
              }
    );
    const { history } = mountMail({
        search: `?mail=${encodeURIComponent(queuedMail.id)}&source=queue`
    });
    const panel = within(await screen.findByRole('dialog', { name: 'Detalle del mail' }));
    expect(await panel.findByText('La casilla está llena')).toBeVisible();
    expect(
        panel.getAllByRole('listitem').map((item) => item.firstElementChild?.textContent)
    ).toEqual(['Creado', 'Intento de envío', 'Enviado', 'Aviso de Brevo']);
    expect(panel.getByText('Falló por un motivo que no reconocemos')).toBeVisible();
    expect(panel.queryByText(/example\.test\/private|Never shown/)).not.toBeInTheDocument();
    expect(panel.getByRole('link', { name: /datos de ejemplo/ })).toHaveAttribute(
        'href',
        '/comunicacion/vista-previa'
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() =>
        expect(new URLSearchParams(history.location.search).has('mail')).toBe(false)
    );
    expect(new URLSearchParams(history.location.search).get('source')).toBe('queue');
});

it('opens from a row and handles a missing mail', async () => {
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => {
        if (path.includes('?')) return mailPage({ rows: [queuedMail] });
        throw new ApiError('Missing', { status: 404 });
    });
    const { history } = mountMail();
    fireEvent.click(await screen.findByRole('button', { name: 'Bienvenida' }));
    expect(await screen.findByText('No encontramos ese mail')).toBeVisible();
    expect(new URLSearchParams(history.location.search).get('mail')).toBe(queuedMail.id);
});
