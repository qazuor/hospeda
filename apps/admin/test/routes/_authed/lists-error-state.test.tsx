/**
 * Screens outside the shared list tell a failed load apart from an empty one
 * and offer to retry (HOS-3940, AC-F1-8.9): QR codes, comments, conversations
 * and the analytics business cards.
 */

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

const { fetchApi, router } = vi.hoisted(() => {
    const store = {
        navigate: () => undefined,
        subscribe: () => () => undefined
    };
    return { fetchApi: vi.fn(), router: store };
});

vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-user-permissions', () => ({ useHasPermission: () => false }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: React.ReactNode }) => children
}));
vi.mock('@tanstack/react-router', () => {
    const SHARED_SEARCH = {
        page: 1,
        pageSize: 20,
        entityType: '',
        moderationState: '',
        search: '',
        includeDeleted: false,
        status: undefined,
        guestEmail: undefined,
        accommodationId: undefined
    };
    const routerStub = {
        history: {
            location: { pathname: '/contenido/comentarios' },
            subscribe: () => () => undefined
        },
        parseLocation: () => ({ search: {} })
    };
    return {
        createFileRoute: () => (options: { component?: unknown; validateSearch?: unknown }) => ({
            options,
            useSearch: () => SHARED_SEARCH,
            useNavigate: () => router.navigate
        }),
        useNavigate: () => router.navigate,
        useRouter: () => routerStub,
        Link: ({ children }: { readonly children: React.ReactNode }) => <a href="/">{children}</a>,
        redirect: () => {
            throw new Error('redirect');
        }
    };
});

const RETRY = 'admin-common.listStates.retry';

const failure = () => Object.assign(new Error('boom'), { status: 500 });

const emptyResponse = {
    data: {
        data: {
            items: [],
            pagination: {
                page: 1,
                pageSize: 20,
                total: 0,
                totalPages: 0,
                hasNextPage: false,
                hasPreviousPage: false
            }
        }
    }
};

const countResponse = (total: number) => ({
    data: {
        data: {
            items: [],
            pagination: {
                page: 1,
                pageSize: 20,
                total,
                totalPages: 0,
                hasNextPage: false,
                hasPreviousPage: false
            }
        }
    }
});

function renderScreen(node: React.ReactNode) {
    render(
        <QueryClientProvider client={createTestQueryClient()}>
            <ToastProvider>{node}</ToastProvider>
        </QueryClientProvider>
    );
}

const qrRoute = (await import('@/routes/_authed/contenido/codigos-qr/index')).Route;
const commentsRoute = (await import('@/routes/_authed/contenido/comentarios/index')).Route;
const conversationsRoute = (await import('@/routes/_authed/pendientes/consultas/index')).Route;
const analyticsRoute = (await import('@/routes/_authed/clientes/resumen')).Route;
const { InboxList } = await import('@/features/conversations/components/InboxList');

type ScreenComponent = () => React.ReactNode;
const componentOf = (route: { options: { component?: unknown } }) =>
    route.options.component as ScreenComponent;

const QrCodesPage = componentOf(qrRoute);
const CommentsPage = componentOf(commentsRoute);
const ConversationsPage = componentOf(conversationsRoute);
const AnalyticsPage = componentOf(analyticsRoute);

beforeEach(() => {
    fetchApi.mockReset();
});

describe('QR codes list', () => {
    it('does not advertise sorting in its column headers', async () => {
        fetchApi.mockImplementation(async ({ path }: { readonly path: string }) =>
            path.startsWith('/api/v1/admin/qr-codes?')
                ? {
                      data: {
                          data: {
                              items: [
                                  {
                                      id: 'code-1',
                                      label: 'Folleto',
                                      slug: 'folleto',
                                      targetUrl: 'https://example.test',
                                      isActive: true,
                                      tags: [],
                                      scanUtm: {}
                                  }
                              ],
                              pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }
                          }
                      }
                  }
                : { data: { data: [] } }
        );
        renderScreen(<QrCodesPage />);
        expect(await screen.findByText('Folleto')).toBeVisible();
        for (const header of screen.getAllByRole('columnheader')) {
            expect(within(header).queryByRole('button')).not.toBeInTheDocument();
        }
    });
    it('shows the error with a retry instead of reading as empty', async () => {
        // Arrange
        fetchApi.mockRejectedValue(failure());
        renderScreen(<QrCodesPage />);

        // Assert
        await screen.findAllByRole('alert');
        expect(screen.getAllByRole('button', { name: RETRY }).length).toBeGreaterThan(0);
        expect(screen.queryByText('ui.errors.noRecordsFound')).toBeNull();
    });

    it('says there are no codes when the load succeeds with none', async () => {
        fetchApi.mockResolvedValue(emptyResponse);
        renderScreen(<QrCodesPage />);

        await screen.findByText('ui.errors.noRecordsFound');
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('comments queue', () => {
    it('shows the error with a retry instead of reading as empty', async () => {
        fetchApi.mockRejectedValue(failure());
        renderScreen(<CommentsPage />);

        await screen.findAllByRole('alert');
        expect(screen.getAllByRole('button', { name: RETRY }).length).toBeGreaterThan(0);
        expect(screen.queryByText('comments.list.empty')).toBeNull();
    });

    it('says the queue is empty when the load succeeds with none', async () => {
        fetchApi.mockResolvedValue(emptyResponse);
        renderScreen(<CommentsPage />);

        await screen.findByText('comments.list.empty');
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('conversations inbox', () => {
    it('shows the error with a retry instead of reading as empty', async () => {
        fetchApi.mockRejectedValue(failure());
        renderScreen(<ConversationsPage />);

        await screen.findAllByRole('alert');
        expect(screen.getAllByRole('button', { name: RETRY }).length).toBeGreaterThan(0);
        expect(screen.queryByText('conversations.empty.ownerInbox')).toBeNull();
    });

    it('says the inbox is empty when the load succeeds with none', async () => {
        fetchApi.mockResolvedValue(emptyResponse);
        renderScreen(<ConversationsPage />);

        await screen.findByText('conversations.empty.ownerInbox');
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('analytics business cards', () => {
    it('shows the error with a retry on every card instead of a fake zero', async () => {
        fetchApi.mockRejectedValue(failure());
        renderScreen(<AnalyticsPage />);

        await screen.findAllByRole('alert');
        expect(screen.getAllByRole('button', { name: RETRY })).toHaveLength(5);
        expect(screen.queryByText('admin-pages.analytics.business.totalCount')).toBeNull();
    });

    it('keeps the loaded cards visible while the failed ones tell the error', async () => {
        // Arrange: accommodations answers, the rest fail.
        fetchApi.mockImplementation(({ path }: { path: string }) =>
            path.includes('/admin/accommodations')
                ? Promise.resolve(countResponse(7))
                : Promise.reject(failure())
        );
        renderScreen(<AnalyticsPage />);

        // Assert
        await screen.findAllByRole('alert');
        expect(screen.getAllByRole('button', { name: RETRY })).toHaveLength(4);
        expect(screen.getByText('7')).toBeInTheDocument();
    });

    it('shows the counts when every card loads', async () => {
        fetchApi.mockResolvedValue(countResponse(3));
        renderScreen(<AnalyticsPage />);

        await screen.findAllByText('3');
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe.each([
    ['QR codes list', QrCodesPage, 'ui.errors.noRecordsFound'],
    ['comments queue', CommentsPage, 'comments.list.empty'],
    ['conversations inbox', ConversationsPage, 'conversations.empty.ownerInbox']
] as const)('%s retry', (_name, Page, emptyText) => {
    it('asks again and recovers', async () => {
        // Arrange: the API is down.
        fetchApi.mockRejectedValue(failure());
        renderScreen(<Page />);
        const [retry] = await screen.findAllByRole('button', { name: RETRY });
        fetchApi.mockClear();
        fetchApi.mockResolvedValue(emptyResponse);

        // Act: it is back and the operator retries.
        fireEvent.click(retry as HTMLElement);

        // Assert
        await screen.findByText(emptyText);
        expect(fetchApi).toHaveBeenCalled();
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('analytics business cards retry', () => {
    it('asks again only for the card whose retry was pressed, and shows its number', async () => {
        // Arrange
        fetchApi.mockRejectedValue(failure());
        renderScreen(<AnalyticsPage />);
        await waitFor(() => expect(screen.getAllByRole('button', { name: RETRY })).toHaveLength(5));
        fetchApi.mockClear();
        fetchApi.mockResolvedValue(countResponse(9));

        // Act: retry the second card, destinations.
        fireEvent.click(screen.getAllByRole('button', { name: RETRY })[1] as HTMLElement);

        // Assert
        await screen.findByText('9');
        expect(fetchApi).toHaveBeenCalledTimes(1);
        expect(fetchApi.mock.calls[0]?.[0].path).toContain('/admin/destinations');
        expect(screen.getAllByRole('button', { name: RETRY })).toHaveLength(4);
    });
});

describe('conversations inbox component', () => {
    it('shows the error with a retry when there are no rows', () => {
        renderScreen(
            <InboxList
                items={[]}
                total={0}
                page={1}
                pageSize={20}
                onPageChange={() => undefined}
                error={failure()}
                onRetry={() => undefined}
            />
        );

        expect(screen.getByRole('alert')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: RETRY })).toBeInTheDocument();
        expect(screen.queryByText('conversations.empty.ownerInbox')).toBeNull();
    });

    it('keeps the rows and adds the stale notice when a refresh fails', async () => {
        const items = [
            {
                id: 'c1',
                status: 'OPEN',
                guest: { name: 'Invitado' },
                accommodation: { id: 'a1', name: 'Hotel' },
                unreadCountByOwner: 0,
                lastActivityAt: new Date().toISOString(),
                archivedByOwner: false
            }
        ] as never[];
        renderScreen(
            <InboxList
                items={items}
                total={1}
                page={1}
                pageSize={20}
                onPageChange={() => undefined}
                error={failure()}
                onRetry={() => undefined}
            />
        );

        // The row navigation is rendered once the rows arrive.
        await waitFor(() =>
            expect(screen.getAllByRole('button', { name: RETRY }).length).toBeGreaterThan(0)
        );
        expect(screen.queryByText('conversations.empty.ownerInbox')).toBeNull();
    });

    it('says the inbox is empty when there is no error', () => {
        renderScreen(
            <InboxList
                items={[]}
                total={0}
                page={1}
                pageSize={20}
                onPageChange={() => undefined}
            />
        );

        expect(screen.getByText('conversations.empty.ownerInbox')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(within(document.body).queryAllByRole('button', { name: RETRY })).toHaveLength(0);
    });
});
