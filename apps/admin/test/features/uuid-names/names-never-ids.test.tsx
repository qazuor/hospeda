/**
 * @file names-never-ids.test.tsx
 * @description Cards, fields and drawers say a name or why there is none, never an id
 * (HOS-4598: F9, F11, I18).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { EntitySummarySheet, peekTitle } from '@/components/entity-list/EntitySummarySheet';
import { PromotionTargetField } from '@/features/owner-promotions/components/PromotionTargetField';
import { userDisplayName } from '@/features/users/utils/user-display-name';
import { fetchApi } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
    Link: ({ children }: { readonly children: ReactNode }) => <a href="/">{children}</a>
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

const ID = '22222222-2222-4222-8222-222222222222';

function renderWithClient(node: ReactNode) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

function answer(ref: Record<string, unknown>) {
    vi.mocked(fetchApi).mockResolvedValue({ data: { refs: [ref] }, status: 200 } as never);
}

describe('PromotionTargetField (F9)', () => {
    it.each([
        ['accommodation', 'ok', 'Cabaña Pepe', 'Cabaña Pepe'],
        ['venue', 'ok', 'La Costa', 'La Costa'],
        ['experience', 'deleted', 'Kayak', 'admin-common.entityRef.types.experience.deleted'],
        ['accommodation', 'missing', null, 'admin-common.entityRef.types.accommodation.missing']
    ] as const)('names a %s target in state %s', async (type, status, name, shown) => {
        answer({ type, id: ID, status, name, context: [] });
        renderWithClient(
            <PromotionTargetField
                entityType={type}
                entityId={ID}
            />
        );
        expect(await screen.findByDisplayValue(shown)).toBeInTheDocument();
        expect(screen.queryByDisplayValue(ID)).not.toBeInTheDocument();
    });

    it('offers a retry when the name cannot be read', async () => {
        vi.mocked(fetchApi).mockRejectedValue(new Error('boom'));
        renderWithClient(
            <PromotionTargetField
                entityType="venue"
                entityId={ID}
            />
        );
        expect(await screen.findByText('admin-common.entityRef.loadError')).toBeInTheDocument();
        expect(
            screen.getByRole('button', { name: 'admin-common.listStates.retry' })
        ).toBeInTheDocument();
        expect(screen.queryByText(/borrad/i)).not.toBeInTheDocument();
    });
});

describe('userDisplayName (F11)', () => {
    const t = (key: string) => key;

    it('prefers the name, then the email, then says there is none', () => {
        expect(userDisplayName({ user: { displayName: 'Ana' }, t })).toBe('Ana');
        expect(userDisplayName({ user: { firstName: 'Ana', lastName: 'Paz' }, t })).toBe('Ana Paz');
        expect(userDisplayName({ user: { displayName: '', email: 'a@x.test' }, t })).toBe(
            'a@x.test'
        );
        expect(userDisplayName({ user: {}, t })).toBe('admin-common.entityRef.types.user.unnamed');
    });
});

describe('Row drawer (I18)', () => {
    it('never shows the id: it is only copied', () => {
        render(
            <EntitySummarySheet
                open
                onOpenChange={vi.fn()}
                row={{ id: ID, name: 'Colón' }}
                columns={[
                    { id: 'id', header: 'ID', accessorKey: 'id' },
                    { id: 'name', header: 'Nombre', accessorKey: 'name' }
                ]}
                title="Colón"
                onViewFull={vi.fn()}
                onEdit={vi.fn()}
            />
        );
        expect(screen.queryByText(ID)).not.toBeInTheDocument();
        expect(
            screen.getByRole('button', { name: 'admin-common.entityRef.copyId' })
        ).toBeInTheDocument();
    });

    it('titles a row by what it is called, never by its id', () => {
        expect(peekTitle({ row: { id: ID, term: 'spam' } })).toBe('spam');
        expect(peekTitle({ row: { id: ID, displayName: '', email: 'a@x.test' } })).toBe('a@x.test');
        expect(peekTitle({ row: { id: ID } })).toBe('');
    });
});
