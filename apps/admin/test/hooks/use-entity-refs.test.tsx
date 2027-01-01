import type { EntityRef as Ref } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { EntityRef } from '@/components/entity-ref/EntityRef';
import { useEntityRefs } from '@/hooks/use-entity-refs';
import { adminFetch } from '@/lib/api/admin-fetch';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: vi.fn() }));
vi.mock('@/components/shared/CopyValueButton', () => ({ CopyValueButton: () => null }));
vi.mock('@tanstack/react-router', () => ({
    Link: ({ children }: { children: React.ReactNode }) => <a href="/">{children}</a>
}));

const refs: Ref[] = [
    {
        type: 'post',
        id: 'ab000000-0000-4000-8000-000000000001',
        status: 'ok',
        name: 'Paseos del litoral',
        context: []
    },
    {
        type: 'post',
        id: 'ab000000-0000-4000-8000-000000000002',
        status: 'ok',
        name: null,
        context: []
    },
    {
        type: 'post',
        id: 'ab000000-0000-4000-8000-000000000003',
        status: 'deleted',
        name: 'Bitácora',
        context: []
    },
    {
        type: 'post',
        id: 'ab000000-0000-4000-8000-000000000004',
        status: 'missing',
        name: null,
        context: []
    },
    {
        type: 'post',
        id: 'ab000000-0000-4000-8000-000000000005',
        status: 'forbidden',
        name: null,
        context: []
    }
];

function Screen() {
    const batch = useEntityRefs({ refs: [...refs, ...refs] });
    if (batch.loadError) return <EntityRef loadError={batch.loadError} />;
    return refs.map((ref) => {
        const entity = batch.refFor(ref);
        return entity ? (
            <EntityRef
                key={ref.id}
                entity={entity}
            />
        ) : null;
    });
}

function open() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <Screen />
        </QueryClientProvider>
    );
}

const answer = () => new Response(JSON.stringify({ success: true, data: { refs } }));
const network = vi.mocked(adminFetch);
beforeEach(() => network.mockReset());

it('makes one request and displays each distinct reference state without showing IDs', async () => {
    network.mockImplementation(async () => answer());
    const { container } = open();
    await screen.findByRole('link', { name: 'Paseos del litoral' });
    expect(screen.getByRole('link', { name: /sin nombre/i })).toBeTruthy();
    expect(screen.getByText(/Bitácora.*borrada/)).toBeTruthy();
    expect(screen.getByText(/ya no existe/)).toBeTruthy();
    expect(screen.getByText(/sin permiso para verl/)).toBeTruthy();
    expect(container.textContent).not.toMatch(/ab000000/);
    expect(network).toHaveBeenCalledOnce();
    expect(network.mock.calls[0]?.[0].init?.body).toBe(
        JSON.stringify({ refs: refs.map(({ type, id }) => ({ type, id })) })
    );
});

it('shows a load error rather than a deletion and retries the same batch', async () => {
    network
        .mockRejectedValueOnce(new Error('Network unavailable'))
        .mockImplementation(async () => answer());
    const { container } = open();
    const retry = await screen.findByRole('button', { name: 'Reintentar' });
    expect(container.textContent).not.toMatch(/borrad|ya no existe|ab000000/i);
    fireEvent.click(retry);
    await screen.findByRole('link', { name: 'Paseos del litoral' });
    expect(network).toHaveBeenCalledTimes(2);
});
