import es from '@repo/i18n/locales/es/admin-pages.json';
import publicEs from '@repo/i18n/locales/es/public-stats.json';
import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoUnhandledRejection } from '../../../../test/helpers/unhandled-rejection';
import { PublicStatsAdminPage } from '../components/PublicStatsAdminPage';

type FetchApiInput = { readonly path: string; readonly method?: string; readonly body?: unknown };
const fetchApi = vi.hoisted(() =>
    vi.fn<(input: FetchApiInput) => Promise<{ data: { data?: unknown } }>>()
);
const permissions = vi.hoisted(() => vi.fn<() => PermissionEnum[]>(() => []));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: permissions }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ locale: 'en', t: (key: string) => key })
}));

const copy = es.publicStats;
const SETTING = '/api/v1/admin/platform-settings/analytics.publicStats';

const latest = (date: string) => ({
    snapshotDate: date,
    scopes: { all: { visitors: { value: 1234, points: [] } } }
});

function serve({ snapshotDate = '2999-01-01' } = {}) {
    fetchApi.mockImplementation(async ({ path, method }) => {
        if (path.startsWith(SETTING) && method === 'PATCH') {
            return {
                data: {
                    data: {
                        key: 'analytics.publicStats',
                        value: { metrics: {}, hideBelowMinimum: true, roundValues: true },
                        updatedAt: '2026-12-24T18:00:00.000Z',
                        updatedBy: 'u1'
                    }
                }
            };
        }
        if (path.startsWith(SETTING)) return { data: { data: null } };
        if (path.includes('/public-stats/latest')) return { data: { data: latest(snapshotDate) } };
        if (path.includes('/public-stats/preview')) {
            return { data: { data: { snapshotDate, scopes: {} } } };
        }
        throw new Error(`unexpected ${path}`);
    });
}

function renderPage() {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    return render(
        <QueryClientProvider client={queryClient}>
            <PublicStatsAdminPage />
        </QueryClientProvider>
    );
}

describe('PublicStatsAdminPage (HOS-3217)', () => {
    beforeEach(() => {
        fetchApi.mockReset();
        permissions.mockReturnValue([PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE]);
    });

    it('renders nothing and reads nothing without the permission', () => {
        permissions.mockReturnValue([PermissionEnum.ANALYTICS_SESSION_RECORDING_MANAGE]);
        serve();
        const { container } = renderPage();
        expect(container).toBeEmptyDOMElement();
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('shows the exact value, every metric hidden by default, and previews the config', async () => {
        serve();
        renderPage();
        expect(await screen.findByTestId('public-stats-exact-visitors')).toHaveTextContent(
            /1.?234/
        );
        expect(screen.getByTestId('public-stats-visible-visitors')).toHaveAttribute(
            'data-state',
            'unchecked'
        );
        await waitFor(() =>
            expect(
                fetchApi.mock.calls.some(([call]) => call.path.includes('/public-stats/preview'))
            ).toBe(true)
        );
        expect(await screen.findByTestId('public-stats-preview-empty')).toBeInTheDocument();
    });

    it('names the preview rows like the public page, never by raw key (HOS-3231)', async () => {
        serve();
        const rows = (key: string) => ({ rows: [{ key, value: 100 }] });
        const base = fetchApi.getMockImplementation();
        fetchApi.mockImplementation(async (input) =>
            input.path.includes('/public-stats/preview')
                ? {
                      data: {
                          data: {
                              snapshotDate: '2999-01-01',
                              scopes: {
                                  all: {
                                      devices: rows('laptop'),
                                      regions: rows('AR-E'),
                                      channels: rows('direct'),
                                      contactClicks: rows('PHONE_CLICK'),
                                      topCategories: rows('accommodation')
                                  }
                              }
                          }
                      }
                  }
                : (base?.(input) ?? Promise.reject(new Error(`unexpected ${input.path}`)))
        );
        renderPage();
        const preview = await screen.findByTestId('public-stats-preview');
        await waitFor(() => expect(preview).toHaveTextContent(publicEs.deviceNames.laptop));
        expect(preview).toHaveTextContent('Entre Ríos');
        expect(preview).toHaveTextContent(publicEs.channelNames.direct);
        expect(preview).toHaveTextContent(publicEs.contactNames.PHONE_CLICK);
        expect(preview).toHaveTextContent(publicEs.verticals.accommodation);
        expect(preview).not.toHaveTextContent(/laptop|AR-E|PHONE_CLICK|accommodation/);
    });

    it('warns when the latest snapshot is more than 2 days old', async () => {
        serve({ snapshotDate: '2020-01-01' });
        renderPage();
        expect(await screen.findByTestId('public-stats-stale')).toHaveTextContent(copy.stale);
    });

    it('opens the confirmation on a form submit too (Enter in a field), without saving', async () => {
        serve();
        renderPage();
        fireEvent.submit(await screen.findByTestId('public-stats-form'));
        expect(await screen.findByRole('button', { name: copy.confirm })).toBeInTheDocument();
        expect(fetchApi.mock.calls.filter(([c]) => c.method === 'PATCH')).toHaveLength(0);
    });

    it('keeps the confirmation and draft when saving fails', async () => {
        serve();
        const respond = fetchApi.getMockImplementation();
        if (!respond) throw new Error('Missing API fixture');
        fetchApi.mockImplementation(async (input) => {
            if (input.method === 'PATCH') throw new Error('Raw API error');
            return respond(input);
        });
        renderPage();
        const toggle = await screen.findByTestId('public-stats-visible-visitors');
        fireEvent.click(toggle);
        fireEvent.click(screen.getByTestId('public-stats-save'));
        const confirm = await screen.findByRole('button', { name: copy.confirm });
        expect(screen.queryByText(copy.saveError)).not.toBeInTheDocument();
        await expectNoUnhandledRejection(async () => {
            fireEvent.click(confirm);
            expect(await screen.findByText(copy.saveError)).toBeVisible();
        });
        expect(screen.getByRole('alertdialog')).toContainElement(screen.getByText(copy.saveError));
        expect(screen.queryByText('Raw API error')).not.toBeInTheDocument();
        expect(toggle).toHaveAttribute('data-state', 'checked');
        expect(confirm).toBeEnabled();

        // Reopening the confirmation starts clean, with the draft still there.
        fireEvent.click(screen.getByRole('button', { name: copy.cancel }));
        await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
        fireEvent.click(screen.getByTestId('public-stats-save'));
        await screen.findByRole('alertdialog');
        expect(screen.queryByText(copy.saveError)).not.toBeInTheDocument();
        expect(toggle).toHaveAttribute('data-state', 'checked');
    });

    it('saves only after the confirmation dialog, with the toggled metric', async () => {
        serve();
        const user = userEvent.setup({ delay: null });
        renderPage();
        await user.click(await screen.findByTestId('public-stats-visible-visitors'));
        await user.click(screen.getByTestId('public-stats-save'));
        expect(fetchApi.mock.calls.filter(([c]) => c.method === 'PATCH')).toHaveLength(0);
        await user.click(await screen.findByRole('button', { name: copy.confirm }));
        await waitFor(() =>
            expect(fetchApi.mock.calls.filter(([c]) => c.method === 'PATCH')).toHaveLength(1)
        );
        const patch = fetchApi.mock.calls.find(([c]) => c.method === 'PATCH')?.[0];
        expect(patch?.body).toMatchObject({
            value: { metrics: { visitors: { visible: true, minimum: 0 } } }
        });
        expect(await screen.findByTestId('public-stats-saved')).toBeInTheDocument();
    });
});
