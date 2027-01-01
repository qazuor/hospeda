import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors/api-error';
import { mailPage, mountMail, queuedMail } from './outgoing-mail-fixtures';

const permission = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/hooks/use-user-permissions', () => ({ useHasPermission: permission }));
vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/features/outgoing-mail/components/MailStatusSummary', () => ({
    MailStatusSummary: () => null
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: React.PropsWithChildren) => children
}));

const newId = 'outbox:be7aa24c-8e7b-4c08-93c9-748b552bd002';
const original = {
    ...queuedMail,
    status: 'failed' as const,
    resendable: true,
    resendBlockedReason: null
};

function mount({ resend = vi.fn(), mail = original as typeof queuedMail } = {}) {
    vi.mocked(fetchApi).mockImplementation(async ({ path, method, body }) => {
        if (method === 'POST') return resend(body);
        if (path.includes('?')) return mailPage({ rows: [mail] });
        return { status: 200, data: { ...mail, timeline: [] } };
    });
    mountMail({ search: `?mail=${encodeURIComponent(mail.id)}` });
}

async function open() {
    fireEvent.click(await screen.findByRole('button', { name: 'Reenviar' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/ana@example\.test/)).toBeVisible();
    return within(dialog).getByRole('button', { name: 'Confirmar reenvío' });
}

beforeEach(() => {
    vi.clearAllMocks();
    permission.mockReturnValue(true);
});

it('queues a copy, refreshes the list and links to the new message', async () => {
    const resend = vi.fn().mockResolvedValue({ data: { id: newId, alreadyQueued: false } });
    mount({ resend });
    fireEvent.click(await open());
    expect(await screen.findByText('Reenvío en cola')).toBeVisible();
    const link = screen.getByRole('link', { name: 'Ver el mail nuevo' });
    expect(new URL(link.getAttribute('href') ?? '', 'http://test').searchParams.get('mail')).toBe(
        newId
    );
    await waitFor(() =>
        expect(
            vi.mocked(fetchApi).mock.calls.filter(([args]) => args.path.includes('?'))
        ).toHaveLength(2)
    );
});

it('retries an ambiguous network failure with the same requestId', async () => {
    const resend = vi
        .fn()
        .mockRejectedValueOnce(new Error('Network failure'))
        .mockResolvedValueOnce({ data: { id: newId, alreadyQueued: true } });
    mount({ resend });
    const submit = await open();
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo reenviar');
    expect(resend).toHaveBeenCalledTimes(1);
    fireEvent.click(submit);
    expect(await screen.findByText('Reenvío en cola')).toBeVisible();
    expect(resend.mock.calls[0]?.[0]).toEqual({ requestId: expect.any(String) });
    expect(resend.mock.calls[1]?.[0]).toEqual(resend.mock.calls[0]?.[0]);
});

it.each([
    ['MAIL_ADDRESS_BOUNCED', 'La dirección rebotó de forma definitiva'],
    ['MAIL_ACCOUNT_CLOSED', 'La cuenta de la persona está cerrada'],
    ['MAIL_STILL_QUEUED', 'Este mail sigue en la cola']
])('shows the translated refusal for %s', async (reason, label) => {
    mount({
        resend: vi.fn().mockRejectedValue(
            new ApiError('Raw response', {
                status: 409,
                body: { success: false, error: { code: 'ALREADY_EXISTS', reason } }
            })
        )
    });
    fireEvent.click(await open());
    expect(await screen.findByRole('alert')).toHaveTextContent(label);
    expect(screen.queryByText('Raw response')).not.toBeInTheDocument();
});

it('replaces the action with next steps if the content was not stored', async () => {
    mount({ mail: { ...queuedMail, source: 'app', resendBlockedReason: 'not_in_queue' } });
    expect(await screen.findByText(/debe volver a solicitarlo/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Reenviar' })).not.toBeInTheDocument();
});

it('hides the action without send permission', async () => {
    permission.mockReturnValue(false);
    mount();
    const detail = within(await screen.findByRole('dialog', { name: 'Detalle del mail' }));
    await detail.findByRole('heading', { name: 'Bienvenida' });
    expect(detail.queryByRole('button', { name: 'Reenviar' })).not.toBeInTheDocument();
});
