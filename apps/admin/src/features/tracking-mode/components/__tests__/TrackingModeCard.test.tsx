import es from '@repo/i18n/locales/es/admin-pages.json';
import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TrackingModeCard } from '../TrackingModeCard';

type FetchApiInput = { readonly path: string; readonly method?: string; readonly body?: unknown };
type FetchApiResponse = { readonly data: { readonly data?: unknown } };
const fetchApi = vi.hoisted(() => vi.fn<(input: FetchApiInput) => Promise<FetchApiResponse>>());
const permissions = vi.hoisted(() => vi.fn<() => PermissionEnum[]>(() => []));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: permissions }));
vi.mock('@/hooks/use-translations', () => ({ useTranslations: () => ({ locale: 'es' }) }));

const copy = es.systemSettings.critical.trackingMode;
const PATH = '/api/v1/admin/platform-settings/analytics.trackingMode';
const USER_PATH_FRAGMENT = '/users/';

function row(mode: 'consent' | 'all', updatedAt = '2026-12-24T15:00:00.000Z') {
    return {
        key: 'analytics.trackingMode',
        value: { mode },
        updatedAt,
        updatedBy: 'super-admin-1'
    };
}

/**
 * Answers the setting read with `setting` (the PATCHed row once a write
 * succeeded) and the author lookup with a named user.
 */
function serve(setting: unknown) {
    let current = setting;
    fetchApi.mockImplementation(async ({ path, method }) => {
        if (path.includes(USER_PATH_FRAGMENT)) {
            return { data: { data: { displayName: 'Ana Owner' } } };
        }
        if (method === 'PATCH') {
            current = row('all', '2026-12-24T18:00:00.000Z');
            return { data: { data: current } };
        }
        return { data: { data: current } };
    });
}

const patches = () => fetchApi.mock.calls.filter(([call]) => call.method === 'PATCH');

function renderCard() {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    return render(
        <QueryClientProvider client={queryClient}>
            <TrackingModeCard />
        </QueryClientProvider>
    );
}

describe('TrackingModeCard (HOS-3216)', () => {
    beforeEach(() => {
        fetchApi.mockReset();
        permissions.mockReset();
        permissions.mockReturnValue([PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE]);
    });

    it('shows consent and "never changed" when the row is absent', async () => {
        serve(null);
        renderCard();

        expect(await screen.findByTestId('tracking-mode-status')).toHaveTextContent(
            copy.statusConsent
        );
        expect(screen.getByTestId('tracking-mode-last-changed')).toHaveTextContent(
            copy.neverChanged
        );
        expect(screen.getByTestId('tracking-mode-toggle')).toHaveAccessibleName(
            copy.switchToAllAria
        );
    });

    it('shows the stored mode with the date and who changed it', async () => {
        serve(row('all'));
        renderCard();

        await waitFor(() =>
            expect(screen.getByTestId('tracking-mode-status')).toHaveTextContent(copy.statusAll)
        );
        await waitFor(() =>
            expect(screen.getByTestId('tracking-mode-last-changed')).toHaveTextContent('Ana Owner')
        );
        expect(screen.getByTestId('tracking-mode-last-changed')).toHaveTextContent('2026');
    });

    it('AC-4: renders nothing and reads nothing for the session recording permission alone', () => {
        permissions.mockReturnValue([PermissionEnum.ANALYTICS_SESSION_RECORDING_MANAGE]);
        serve(null);

        const { container } = renderCard();

        expect(container).toBeEmptyDOMElement();
        expect(screen.queryByTestId('tracking-mode-card')).toBeNull();
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('the confirmation to move to all says everyone is measured and the recorder still needs consent', async () => {
        serve(null);
        const user = userEvent.setup({ delay: null });
        renderCard();

        const toggle = await screen.findByTestId('tracking-mode-toggle');
        await waitFor(() => expect(toggle).toBeEnabled());
        await user.click(toggle);

        const dialog = screen.getByTestId('tracking-mode-confirm');
        expect(dialog).toHaveTextContent(copy.confirmAll);
        expect(dialog).toHaveTextContent('no aceptaron');
        expect(dialog).toHaveTextContent('grabadora de sesiones sigue exigiendo consentimiento');
    });

    it('AC-5: confirming sends one PATCH { mode: all } and then shows all', async () => {
        serve(null);
        const user = userEvent.setup({ delay: null });
        renderCard();

        const toggle = await screen.findByTestId('tracking-mode-toggle');
        await waitFor(() => expect(toggle).toBeEnabled());
        await user.click(toggle);
        await user.click(
            within(screen.getByTestId('tracking-mode-confirm')).getByRole('button', {
                name: copy.switchToAll
            })
        );

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]?.[0]).toEqual({
            path: PATH,
            method: 'PATCH',
            body: { value: { mode: 'all' } }
        });
        await waitFor(() =>
            expect(screen.getByTestId('tracking-mode-status')).toHaveTextContent(copy.statusAll)
        );
    });

    it('moving back to consent sends { mode: consent }', async () => {
        serve(row('all'));
        const user = userEvent.setup({ delay: null });
        renderCard();

        const toggle = await screen.findByTestId('tracking-mode-toggle');
        await waitFor(() => expect(toggle).toHaveAccessibleName(copy.switchToConsentAria));
        await user.click(toggle);
        expect(screen.getByTestId('tracking-mode-confirm')).toHaveTextContent(copy.confirmConsent);
        await user.click(
            within(screen.getByTestId('tracking-mode-confirm')).getByRole('button', {
                name: copy.switchToConsent
            })
        );

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]?.[0].body).toEqual({ value: { mode: 'consent' } });
    });

    it('cancelling sends no request and keeps the state', async () => {
        serve(null);
        const user = userEvent.setup({ delay: null });
        renderCard();

        const toggle = await screen.findByTestId('tracking-mode-toggle');
        await waitFor(() => expect(toggle).toBeEnabled());
        await user.click(toggle);
        await user.click(screen.getByRole('button', { name: copy.cancel }));

        expect(patches()).toHaveLength(0);
        expect(screen.getByTestId('tracking-mode-status')).toHaveTextContent(copy.statusConsent);
    });

    it('AC-5: a failed write shows an inline error and keeps the previous mode', async () => {
        fetchApi.mockImplementation(async ({ method }) => {
            if (method === 'PATCH') throw new Error('500 private server detail');
            return { data: { data: null } };
        });
        const user = userEvent.setup({ delay: null });
        renderCard();

        const toggle = await screen.findByTestId('tracking-mode-toggle');
        await waitFor(() => expect(toggle).toBeEnabled());
        await user.click(toggle);
        await user.click(
            within(screen.getByTestId('tracking-mode-confirm')).getByRole('button', {
                name: copy.switchToAll
            })
        );

        expect(await screen.findByTestId('tracking-mode-save-error')).toHaveTextContent(
            copy.saveError
        );
        expect(screen.getByTestId('tracking-mode-status')).toHaveTextContent(copy.statusConsent);
        expect(screen.getByTestId('tracking-mode-save-error')).not.toHaveTextContent(
            'private server detail'
        );
    });

    it('a read error disables the toggle and offers a retry', async () => {
        fetchApi
            .mockRejectedValueOnce(new Error('down'))
            .mockResolvedValue({ data: { data: null } });
        const user = userEvent.setup({ delay: null });
        renderCard();

        expect(await screen.findByText(copy.readError)).toBeInTheDocument();
        expect(screen.getByTestId('tracking-mode-toggle')).toBeDisabled();

        await user.click(screen.getByTestId('tracking-mode-retry'));

        expect(await screen.findByTestId('tracking-mode-status')).toHaveTextContent(
            copy.statusConsent
        );
        expect(screen.getByTestId('tracking-mode-toggle')).toBeEnabled();
    });

    it('ships the copy in es, en and pt with the same keys', async () => {
        const [en, pt] = await Promise.all([
            import('@repo/i18n/locales/en/admin-pages.json'),
            import('@repo/i18n/locales/pt/admin-pages.json')
        ]);
        const keys = Object.keys(copy).sort();
        expect(Object.keys(en.systemSettings.critical.trackingMode).sort()).toEqual(keys);
        expect(Object.keys(pt.systemSettings.critical.trackingMode).sort()).toEqual(keys);
    });
});
