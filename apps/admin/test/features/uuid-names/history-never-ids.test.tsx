/**
 * @file history-never-ids.test.tsx
 * @description Histories, lists and queues name the person or say why they cannot
 * (HOS-4594: F3, F4, F5, F7, F8).
 */
import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { subscriptionSubjectName } from '@/components/entity-ref/subscription-subject';
import { PhotoReviewCard } from '@/features/moderation-queue/components/PhotoReviewCard';
import { createUserModerationTagsColumns } from '@/features/tags/user-moderation/config/user-moderation-tags.columns';
import { TrackingModeCard } from '@/features/tracking-mode/components/TrackingModeCard';
import { UserRoleHistory } from '@/features/users/components/roles/UserRoleHistory';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    fetchApi: vi.fn()
}));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => [PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE]
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

const ID = '66666666-6666-4666-8666-666666666666';

function renderWithClient(node: ReactNode) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

const refs = (ref: Record<string, unknown>) =>
    ({ data: { refs: [{ type: 'user', id: ID, context: [], ...ref }] }, status: 200 }) as never;

describe('UserRoleHistory (F3)', () => {
    const entry = {
        id: ID,
        role: 'HOST',
        action: 'grant',
        at: '2026-12-15T18:00:00.000Z',
        by: { id: ID, name: null },
        reason: null
    };

    it.each([
        [{ status: 'ok', name: 'ana@x.test' }, /ana@x\.test le dio el rol/],
        [{ status: 'deleted', name: null }, /Cuenta borrada le dio el rol/],
        [{ status: 'missing', name: null }, /Persona que ya no existe le dio el rol/]
    ])('names an actor without a display name: %o', async (ref, shown) => {
        vi.mocked(fetchApi).mockImplementation((async ({ path }: { readonly path: string }) =>
            path.includes('entity-refs')
                ? refs(ref)
                : {
                      data: {
                          items: [entry],
                          pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }
                      }
                  }) as never);
        renderWithClient(<UserRoleHistory userId={ID} />);
        expect(await screen.findByText(shown)).toBeInTheDocument();
        expect(screen.queryByText(new RegExp(ID))).not.toBeInTheDocument();
    });
});

describe('User tag owner cell (F4)', () => {
    const column = createUserModerationTagsColumns((key: string) => key).find(
        (c: { readonly id: string }) => c.id === 'owner'
    );
    const cell = (row: Record<string, unknown>) =>
        render(<>{column?.widgetRenderer?.({ ownerId: ID, ...row } as never)}</>);

    it.each([
        [{ ownerDisplayName: 'Ana', ownerEmail: 'a@x.test' }, 'Ana'],
        [{ ownerDisplayName: null, ownerEmail: 'a@x.test' }, 'a@x.test'],
        [{ ownerDeleted: true, ownerDisplayName: null, ownerEmail: null }, 'Cuenta borrada'],
        [{ ownerDisplayName: null, ownerEmail: null }, 'Persona que ya no existe']
    ])('shows %o', (row, shown) => {
        cell(row);
        expect(screen.getByText(shown)).toBeInTheDocument();
        expect(screen.queryByText(ID)).not.toBeInTheDocument();
    });
});

describe('PhotoReviewCard (F5)', () => {
    it('says the uploader has no name instead of printing the id', () => {
        const person = { id: ID, displayName: null };
        renderWithClient(
            <PhotoReviewCard
                item={{
                    id: 'photo',
                    vertical: VerticalEnum.VENUE,
                    url: 'https://example.test/photo.jpg',
                    alt: null,
                    caption: null,
                    createdAt: '2026-12-20T12:00:00Z',
                    owner: person,
                    uploadedBy: person,
                    listing: { id: 'venue', name: 'Venue', slug: 'venue' }
                }}
            />
        );
        expect(screen.getByText('Persona sin nombre')).toBeInTheDocument();
        expect(screen.queryByText(new RegExp(ID))).not.toBeInTheDocument();
    });
});

describe('Subscription subject (F7)', () => {
    const t = ((key: string) => key) as never;

    it.each([
        [undefined, 'admin-common.entityRef.types.user.missing'],
        [{ id: ID }, 'admin-common.entityRef.types.user.unnamed'],
        [{ id: ID, deleted: true }, 'admin-common.entityRef.types.user.deletedUnnamed'],
        [{ id: ID, email: 'a@x.test' }, 'a@x.test'],
        [{ id: ID, displayName: 'Ana' }, 'Ana']
    ])('says who %o is', (subject, shown) => {
        expect(subscriptionSubjectName({ subject, t })).toBe(shown);
    });
});

describe('TrackingModeCard author (F8)', () => {
    const setting = {
        key: 'analytics.trackingMode',
        value: { mode: 'all' },
        updatedAt: '2026-12-24T15:00:00.000Z',
        updatedBy: ID
    };

    it.each([
        [404, 'una cuenta que ya no existe'],
        [403, 'una persona (sin permiso para verla)'],
        [500, 'una persona (no pudimos cargar el nombre)']
    ])('says why there is no name after a %i', async (status, shown) => {
        vi.mocked(fetchApi).mockImplementation((async ({ path }: { readonly path: string }) => {
            if (path.includes('/users/')) throw new ApiError('nope', { status });
            return { data: { data: setting } };
        }) as never);
        renderWithClient(<TrackingModeCard />);
        await waitFor(() =>
            expect(screen.getByTestId('tracking-mode-last-changed')).toHaveTextContent(shown)
        );
        expect(screen.getByTestId('tracking-mode-last-changed')).not.toHaveTextContent(ID);
    });
});
