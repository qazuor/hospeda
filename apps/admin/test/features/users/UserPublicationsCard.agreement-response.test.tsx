/**
 * HOS-4560 (AC-19.4/19.9): the user file shows the team why the customer cannot publish, as the
 * server decides it, and offers no way to answer the proposal or publish for the customer.
 */
import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Event } from '@/features/events/schemas/events.schemas';
import type { Post } from '@/features/posts/schemas/posts.schemas';
import { UserPublicationsCard } from '@/features/users/components/UserPublicationsCard';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

const userId = 'be7aa24c-8e7b-4c08-93c9-748b552bd002';
const eligibility = {
    accountLocale: 'es',
    claimed: true,
    hasPartnerProfile: false,
    warnings: [],
    blocking: [],
    currentAgreement: null
};
const emptyList = { data: { success: true, data: { items: [], pagination: { total: 0 } } } };

function createWrapper() {
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: {
                retry: false
            }
        }
    });

    return function Wrapper({ children }: { readonly children: ReactNode }) {
        return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    };
}

function createPost(overrides: Partial<Post> = {}): Post {
    return {
        id: 'post-1',
        title: 'Guía del río',
        summary: 'Una guía corta',
        visibility: 'PUBLIC',
        lifecycleState: 'ACTIVE',
        authorName: 'Editor Uno',
        ...overrides
    } as unknown as Post;
}

function createEvent(overrides: Partial<Event> = {}): Event {
    return {
        id: 'event-1',
        name: 'Festival del río',
        visibility: 'PUBLIC',
        lifecycleState: 'ACTIVE',
        organizerName: 'Secretaría de Cultura',
        locationName: 'Predio Multieventos',
        ...overrides
    } as unknown as Event;
}

function serve(read: () => Promise<unknown>) {
    vi.mocked(fetchApi).mockImplementation((({ path }: { path: string }) =>
        path.includes('/eligibility') ? read() : Promise.resolve(emptyList)) as never);
}

const answer = (publicationBlock: string | null) =>
    serve(async () => ({ data: { ...eligibility, publicationBlock }, status: 200 }));

function mount(permissions: readonly PermissionEnum[]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <UserPublicationsCard
                userId={userId}
                permissions={permissions}
            />
        </QueryClientProvider>
    );
}

const staff = [PermissionEnum.BILLING_MANAGE_AGREEMENTS];

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
});

describe('the publication block in the user file', () => {
    it.each([
        ['AGREEMENT_RESPONSE_REQUIRED', 'admin-billing.agreements.publicationNotice.required'],
        ['AGREEMENT_RESPONSE_CLOSING', 'admin-billing.agreements.publicationNotice.closing']
    ] as const)('explains %s, with nothing to press', async (reason, text) => {
        answer(reason);
        mount(staff);

        expect(await screen.findByRole('status')).toHaveTextContent(text);
        expect(screen.queryAllByRole('button')).toEqual([]);
        expect(screen.queryAllByRole('link')).toEqual([]);
        expect(vi.mocked(fetchApi).mock.calls[0]?.[0].path).toBe(
            `/api/v1/admin/billing/agreements/customers/${userId}/eligibility`
        );
    });

    it('shows it next to the publications of someone who can also see them', async () => {
        answer('AGREEMENT_RESPONSE_REQUIRED');
        mount([...staff, PermissionEnum.POST_VIEW_ALL]);

        expect(await screen.findByRole('status')).toHaveTextContent(
            'admin-billing.agreements.publicationNotice.required'
        );
        expect(screen.queryByRole('button', { name: /publicar/i })).toBeNull();
    });

    it('says nothing when the server reports no block', async () => {
        answer(null);
        mount(staff);

        await waitFor(() => expect(fetchApi).toHaveBeenCalled());
        await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('does not read anything without the agreements permission', () => {
        answer('AGREEMENT_RESPONSE_REQUIRED');
        mount([PermissionEnum.POST_VIEW_ALL]);

        expect(
            vi.mocked(fetchApi).mock.calls.filter(([call]) => call.path.includes('/eligibility'))
        ).toEqual([]);
    });

    it('says it could not check when the read fails', async () => {
        serve(async () => {
            throw new ApiError('boom', { status: 500 });
        });
        mount(staff);

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'admin-billing.agreements.publicationNotice.unavailable'
        );
    });

    it.each([403, 422])('stays silent when the read refuses with %i', async (status) => {
        serve(async () => {
            throw new ApiError('refused', { status });
        });
        mount(staff);

        await waitFor(() => expect(fetchApi).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('UserPublicationsCard', () => {
    it('renders events and posts associated to the user', async () => {
        vi.mocked(fetchApi).mockImplementation(async ({ path }) => {
            if (typeof path === 'string' && path.startsWith('/api/v1/admin/events?')) {
                return {
                    data: {
                        success: true,
                        data: {
                            items: [createEvent()],
                            pagination: { total: 1 }
                        }
                    }
                } as Awaited<ReturnType<typeof fetchApi>>;
            }

            if (typeof path === 'string' && path.startsWith('/api/v1/admin/posts?')) {
                return {
                    data: {
                        success: true,
                        data: {
                            items: [createPost()],
                            pagination: { total: 1 }
                        }
                    }
                } as Awaited<ReturnType<typeof fetchApi>>;
            }

            throw new Error(`Unexpected path in test: ${String(path)}`);
        });

        render(
            <UserPublicationsCard
                userId="user-1"
                permissions={[
                    PermissionEnum.EVENT_VIEW_ALL,
                    PermissionEnum.EVENT_UPDATE,
                    PermissionEnum.POST_VIEW_ALL,
                    PermissionEnum.POST_UPDATE
                ]}
            />,
            { wrapper: createWrapper() }
        );

        await waitFor(() => {
            expect(screen.getByText('Festival del río')).toBeInTheDocument();
            expect(screen.getByText('Guía del río')).toBeInTheDocument();
        });

        expect(screen.getByText('admin-pages.access.users.publications.title')).toBeInTheDocument();
        expect(vi.mocked(fetchApi)).toHaveBeenCalledWith(
            expect.objectContaining({
                path: '/api/v1/admin/events?authorId=user-1&pageSize=100&sort=createdAt%3Adesc'
            })
        );
        expect(vi.mocked(fetchApi)).toHaveBeenCalledWith(
            expect.objectContaining({
                path: '/api/v1/admin/posts?authorId=user-1&pageSize=100&sort=createdAt%3Adesc'
            })
        );
    });

    it('renders the empty state when the user has no events or posts', async () => {
        vi.mocked(fetchApi).mockResolvedValue({
            data: {
                success: true,
                data: {
                    items: [],
                    pagination: { total: 0 }
                }
            }
        } as Awaited<ReturnType<typeof fetchApi>>);

        render(
            <UserPublicationsCard
                userId="user-1"
                permissions={[PermissionEnum.EVENT_VIEW_ALL, PermissionEnum.POST_VIEW_ALL]}
            />,
            { wrapper: createWrapper() }
        );

        await waitFor(() => {
            expect(
                screen.getByText('admin-pages.access.users.publications.empty')
            ).toBeInTheDocument();
        });
    });

    it('stays hidden when the actor cannot view events or posts', () => {
        render(
            <UserPublicationsCard
                userId="user-1"
                permissions={[]}
            />,
            { wrapper: createWrapper() }
        );

        expect(
            screen.queryByText('admin-pages.access.users.publications.title')
        ).not.toBeInTheDocument();
        expect(vi.mocked(fetchApi)).not.toHaveBeenCalled();
    });
});
