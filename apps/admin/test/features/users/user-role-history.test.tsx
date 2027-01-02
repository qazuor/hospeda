import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { UserRoleHistory } from '@/features/users/components/roles/UserRoleHistory';
import { adminFetch } from '@/lib/api/admin-fetch';

vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: vi.fn() }));
vi.unmock('@/hooks/use-translations');

const userId = '411e6e5a-4bd5-4a71-85d0-53b23ac9a450';
const at = '2026-12-15T18:00:00.000Z';
const granted = {
    id: 'd0b17410-b00a-4a42-a8f7-30c54813ab76',
    role: 'HOST',
    action: 'grant',
    at,
    by: { id: '77cd2427-38de-40e3-a3a9-e694b509665d', name: 'Ana' },
    reason: 'accommodation_activated'
};
const revoked = {
    ...granted,
    id: 'f94e617b-2774-44e1-abcb-ba001053c327',
    action: 'revoke',
    by: null,
    reason: 'Manual review completed'
};

function reply(items: readonly unknown[], page = 1, totalPages = 1) {
    return Response.json({
        success: true,
        data: { items, pagination: { page, pageSize: 20, total: items.length, totalPages } }
    });
}

function showHistory() {
    vi.stubEnv('VITE_API_URL', 'http://localhost:3001');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <UserRoleHistory userId={userId} />
        </QueryClientProvider>
    );
}

afterEach(() => {
    cleanup();
    vi.resetAllMocks();
    vi.unstubAllEnvs();
});

it('reads the API and shows a dated grant with its translated reason and a system revocation with raw reason', async () => {
    vi.mocked(adminFetch)
        .mockResolvedValueOnce(reply([granted], 1, 2))
        .mockResolvedValueOnce(reply([revoked], 2, 2));
    showHistory();
    expect(await screen.findByText(/Ana le dio el rol Anfitrión\./)).toBeVisible();
    const [entry] = screen.getAllByRole('listitem');
    if (!entry) throw new Error('Expected a history entry');
    expect(entry.querySelector('time')).toHaveAttribute('datetime', at);
    expect(within(entry).getByText(/15\/12\/2026/)).toBeVisible();
    expect(within(entry).getByText('Motivo: Activó su alojamiento')).toBeVisible();
    expect(adminFetch).toHaveBeenCalledWith(
        expect.objectContaining({
            url: `http://localhost:3001/api/v1/admin/users/${userId}/role-history?page=1`
        })
    );

    await userEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(await screen.findByText(/Sistema le quitó el rol Anfitrión\./)).toBeVisible();
    expect(screen.getByText('Motivo: Manual review completed')).toBeVisible();
    expect(adminFetch).toHaveBeenLastCalledWith(
        expect.objectContaining({
            url: `http://localhost:3001/api/v1/admin/users/${userId}/role-history?page=2`
        })
    );
});

it('shows an explicit empty state', async () => {
    vi.mocked(adminFetch).mockResolvedValueOnce(reply([]));
    showHistory();
    expect(await screen.findByText('No hay cambios de rol registrados')).toBeVisible();
});

it.each([
    ['request failure', () => new Response(null, { status: 500 })],
    ['invalid response', () => reply([{ ...granted, at: 'not a date' }])]
])('isolates a %s in the history block', async (_case, response) => {
    vi.mocked(adminFetch).mockResolvedValueOnce(response());
    showHistory();
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'No se pudo cargar el historial de roles.'
    );
    expect(screen.getByText('Historial de roles')).toBeVisible();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
});

it.each([
    ['ok', 'Bruno', true],
    ['missing', null, false]
])('links an unnamed actor only when the person could be read (%s)', async (status, name, linked) => {
    const actorId = granted.by.id;
    vi.mocked(adminFetch).mockImplementation(async (request) =>
        String(request?.url).includes('role-history')
            ? reply([{ ...granted, by: { id: actorId, name: null } }])
            : Response.json({
                  success: true,
                  data: { refs: [{ type: 'user', id: actorId, status, name, context: [] }] }
              })
    );
    showHistory();

    expect(
        await screen.findByText(
            name ? /Bruno le dio el rol/ : /Persona que ya no existe le dio el rol/
        )
    ).toBeVisible();
    expect(screen.queryByText('Ver la cuenta de quien lo hizo') !== null).toBe(linked);
});
