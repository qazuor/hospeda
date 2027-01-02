import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { mailPage, mountMail, queuedMail } from './outgoing-mail-fixtures';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: React.PropsWithChildren) => children
}));

const counts = {
    sent: 12,
    delivered: 9,
    bounced: 3,
    blocked: 4,
    failed: 5,
    suppressed: 0,
    withoutNotice: 0
};
const asOf = '2026-04-08T12:34:56.000Z';

function mount(state?: 'ok' | 'no_notices' | 'unknown') {
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => {
        if (!path.endsWith('/summary')) return mailPage({ rows: [queuedMail] });
        if (!state) throw new Error('Service unavailable');
        return {
            status: 200,
            data: {
                asOf,
                provider: { state, lastNoticeAt: null },
                windows: [
                    {
                        ...counts,
                        period: '24h',
                        delivered: state === 'ok' ? counts.delivered : null
                    },
                    { ...counts, period: '7d', sent: 24, delivered: state === 'ok' ? 18 : null }
                ]
            }
        };
    });
    return mountMail();
}

it('renders both periods and links each count to its exact server window and status', async () => {
    mount('ok');
    await screen.findByText('Estamos recibiendo avisos de Brevo.');
    for (const [heading, start] of [
        ['Últimas 24 horas', '2026-04-07T12:34:56.000Z'],
        ['Últimos 7 días', '2026-04-01T12:34:56.000Z']
    ] as const) {
        const section = screen.getByRole('heading', { name: heading }).parentElement;
        if (!section) throw new Error('Missing summary window');
        const links = within(section).getAllByRole('link');
        expect(
            links.map((link) =>
                new URL(link.getAttribute('href') ?? '', 'http://test').searchParams.get('status')
            )
        ).toEqual(['sent', 'delivered', 'bounced', 'blocked', 'failed']);
        for (const link of links) {
            const params = new URL(link.getAttribute('href') ?? '', 'http://test').searchParams;
            expect(params.get('fromDate')).toBe(start);
            expect(params.get('toDate')).toBe(asOf);
        }
        expect(links.map((link) => link.textContent?.split(': ')[1])).toEqual(
            heading === 'Últimas 24 horas'
                ? ['12', '9', '3', '4', '5']
                : ['24', '18', '3', '4', '5']
        );
    }
    const [failedLink] = screen.getAllByRole('link', { name: /: 5$/ });
    if (!failedLink) throw new Error('Missing failed-mail link');
    fireEvent.click(failedLink);
    await waitFor(() =>
        expect(fetchApi).toHaveBeenCalledWith(
            expect.objectContaining({
                path: expect.stringContaining(
                    'status=failed&fromDate=2026-04-07T12%3A34%3A56.000Z&toDate=2026-04-08T12%3A34%3A56.000Z'
                )
            })
        )
    );
});

it.each([
    ['no_notices', /Revisar el webhook/],
    ['unknown', /Sin datos de entrega todavía/]
] as const)('shows unavailable delivery counts when Brevo is %s', async (state, message) => {
    mount(state);
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.getAllByText(/: Sin datos$/)).toHaveLength(2);
    expect(screen.queryByText(/: 0$/)).not.toBeInTheDocument();
});

it('keeps the mail list available when the summary request fails', async () => {
    mount();
    const card = (await screen.findByText('Estado de Brevo')).parentElement?.parentElement;
    if (!(card instanceof HTMLElement)) throw new Error('Missing summary card');
    expect(await within(card).findByText('Sin datos')).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Bienvenida' })).toBeVisible();
});
