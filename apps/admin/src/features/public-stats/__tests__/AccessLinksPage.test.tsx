import es from '@repo/i18n/locales/es/admin-pages.json';
import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    expectDraftIsGuarded,
    UNSAVED_CHANGES_KEYS
} from '../../../../test/helpers/expect-draft-is-guarded';
import { buildAccessLinkUrl } from '../access-link-url';
import { AccessLinksPage } from '../components/AccessLinksPage';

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
const envMock = vi.hoisted(() => ({
    VITE_SITE_URL: 'https://hospeda.test/' as string | undefined
}));
vi.mock('@/env', () => ({ env: envMock }));
vi.mock('@tanstack/react-router', () => ({
    Link: ({ children }: { children: React.ReactNode }) => <a href="/x">{children}</a>
}));

const copy = es.publicStats.links;
const TOKEN = 'hst_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

const link = (over: Record<string, unknown> = {}) => ({
    id: '11111111-1111-4111-8111-111111111111',
    label: 'Hotel Sol',
    tokenHint: 'DEFG',
    createdBy: 'u1',
    createdByName: 'Ana',
    createdAt: '2026-12-20T10:00:00.000Z',
    expiresAt: '2027-01-19T10:00:00.000Z',
    revokedAt: null,
    status: 'active',
    firstOpenedAt: null,
    lastOpenedAt: null,
    openCount: 0,
    ...over
});

function serve(items: unknown[] = [link()]) {
    fetchApi.mockImplementation(async ({ path, method }) => {
        if (path.endsWith('/revoke') && method === 'POST') {
            return { data: { data: link({ status: 'revoked' }) } };
        }
        if (path.endsWith('/links') && method === 'POST') {
            return { data: { data: { ...link(), token: TOKEN } } };
        }
        if (path.endsWith('/links')) return { data: { data: { items } } };
        throw new Error(`unexpected ${path}`);
    });
}

function renderPage() {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    return {
        queryClient,
        ...render(
            <QueryClientProvider client={queryClient}>
                <AccessLinksPage />
            </QueryClientProvider>
        )
    };
}

describe('buildAccessLinkUrl', () => {
    it('joins origin, locale and the encoded token', () => {
        expect(
            buildAccessLinkUrl({ siteUrl: 'https://x.test//', locale: 'pt', token: 'hst_a+b' })
        ).toBe('https://x.test/pt/estadisticas/#acceso=hst_a%2Bb');
    });
});

describe('AccessLinksPage (HOS-3217 F2)', () => {
    beforeEach(() => {
        fetchApi.mockReset();
        envMock.VITE_SITE_URL = 'https://hospeda.test/';
        permissions.mockReturnValue([PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE]);
    });

    it('renders nothing and fetches nothing without the permission', () => {
        permissions.mockReturnValue([]);
        const { container } = renderPage();
        expect(container).toBeEmptyDOMElement();
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('lists label, hint, creator, state and openings, never a token', async () => {
        serve([link({ openCount: 3, firstOpenedAt: '2026-12-21T10:00:00.000Z' })]);
        renderPage();

        const row = await screen.findByTestId('link-11111111-1111-4111-8111-111111111111');
        expect(within(row).getByText('Hotel Sol')).toBeInTheDocument();
        expect(within(row).getByText('…DEFG')).toBeInTheDocument();
        expect(within(row).getByText('Ana')).toBeInTheDocument();
        expect(within(row).getByText(copy.statusActive)).toBeInTheDocument();
        expect(within(row).getByText('3')).toBeInTheDocument();
        expect(document.body.textContent).not.toContain('hst_');
    });

    it('shows the empty state', async () => {
        serve([]);
        renderPage();
        expect(await screen.findByTestId('links-empty')).toBeInTheDocument();
    });

    it('creates a link, shows the full link once and does not keep it after closing', async () => {
        serve([]);
        const user = userEvent.setup({ delay: null });
        renderPage();
        await user.click(await screen.findByTestId('new-link'));
        await user.type(screen.getByLabelText(copy.labelField), '  Hotel Sol  ');
        await user.selectOptions(screen.getByLabelText(copy.expiryField), '90');
        await user.click(screen.getByRole('button', { name: copy.create }));

        const input = await screen.findByLabelText(copy.linkField);
        expect((input as HTMLInputElement).value).toBe(
            `https://hospeda.test/es/estadisticas/#acceso=${TOKEN}`
        );
        const post = fetchApi.mock.calls.find(([c]) => c.method === 'POST')?.[0];
        expect(post?.body).toEqual({ label: 'Hotel Sol', expiresInDays: 90 });

        await user.click(screen.getByRole('button', { name: copy.done }));
        await waitFor(() => expect(document.body.textContent).not.toContain(TOKEN));
    });

    it('drops the raw token from the mutation cache when the dialog closes', async () => {
        serve([]);
        const user = userEvent.setup({ delay: null });
        const { queryClient } = renderPage();
        await user.click(await screen.findByTestId('new-link'));
        await user.type(screen.getByLabelText(copy.labelField), 'Hotel Sol');
        await user.click(screen.getByRole('button', { name: copy.create }));
        await screen.findByLabelText(copy.linkField);
        const held = () =>
            JSON.stringify(
                queryClient
                    .getMutationCache()
                    .getAll()
                    .map((m) => m.state.data)
            );
        expect(held()).toContain(TOKEN);

        await user.click(screen.getByRole('button', { name: copy.done }));
        await waitFor(() => expect(held()).not.toContain(TOKEN));
    });

    it('refuses to create a link when the site URL is not configured, without burning a token', async () => {
        envMock.VITE_SITE_URL = undefined;
        serve([]);
        const user = userEvent.setup({ delay: null });
        renderPage();
        await user.click(await screen.findByTestId('new-link'));
        await user.type(screen.getByLabelText(copy.labelField), 'Hotel Sol');
        await user.click(screen.getByRole('button', { name: copy.create }));

        expect(await screen.findByText(copy.siteUrlMissing)).toBeInTheDocument();
        expect(fetchApi.mock.calls.some(([c]) => c.method === 'POST')).toBe(false);
    });

    it('does not call the API for a blank name', async () => {
        serve([]);
        const user = userEvent.setup({ delay: null });
        renderPage();
        await user.click(await screen.findByTestId('new-link'));
        await user.click(screen.getByRole('button', { name: copy.create }));

        // The field shows it and the notice lists it.
        expect(await screen.findByRole('alert')).toHaveTextContent(copy.labelRequired);
        expect(screen.getByLabelText(copy.labelField)).toHaveAccessibleDescription(
            copy.labelRequired
        );
        expect(fetchApi.mock.calls.some(([c]) => c.method === 'POST')).toBe(false);
    });

    it('asks before discarding a typed name', async () => {
        serve([]);
        const user = userEvent.setup({ delay: null });
        renderPage();
        await user.click(await screen.findByTestId('new-link'));
        const field = () => screen.getByLabelText(copy.labelField);
        await user.type(field(), 'Hotel Sol');
        await expectDraftIsGuarded({
            user,
            field,
            value: 'Hotel Sol',
            cancelName: copy.cancel,
            names: UNSAVED_CHANGES_KEYS
        });
        await user.click(screen.getByTestId('new-link'));
        expect(field()).toHaveValue('');
    });

    it('asks when only the page language changed, and forgets it once discarded', async () => {
        serve([]);
        const user = userEvent.setup({ delay: null });
        renderPage();
        await user.click(await screen.findByTestId('new-link'));
        const field = () => screen.getByLabelText(copy.languageField);
        await user.selectOptions(field(), 'pt');
        await expectDraftIsGuarded({
            user,
            field,
            value: 'pt',
            cancelName: copy.cancel,
            names: UNSAVED_CHANGES_KEYS
        });
        await user.click(screen.getByTestId('new-link'));
        expect(field()).toHaveValue('es');
    });

    it('closes the created link via Escape without asking', async () => {
        serve([]);
        const user = userEvent.setup({ delay: null });
        renderPage();
        await user.click(await screen.findByTestId('new-link'));
        await user.type(screen.getByLabelText(copy.labelField), 'Hotel Sol');
        await user.click(screen.getByRole('button', { name: copy.create }));
        await screen.findByLabelText(copy.linkField);
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('revokes only after the confirmation', async () => {
        serve([link()]);
        const user = userEvent.setup({ delay: null });
        renderPage();
        await user.click(await screen.findByRole('button', { name: copy.revoke }));

        expect(fetchApi.mock.calls.some(([c]) => c.path.endsWith('/revoke'))).toBe(false);
        const dialog = await screen.findByRole('alertdialog');
        await user.click(within(dialog).getByRole('button', { name: copy.revokeConfirm }));

        await waitFor(() =>
            expect(
                fetchApi.mock.calls.some(
                    ([c]) =>
                        c.path ===
                            '/api/v1/admin/public-stats/links/11111111-1111-4111-8111-111111111111/revoke' &&
                        c.method === 'POST'
                )
            ).toBe(true)
        );
    });

    it('offers no revoke action for an expired or revoked link', async () => {
        serve([link({ status: 'expired' }), link({ id: 'x', status: 'revoked' })]);
        renderPage();
        await screen.findByTestId('link-x');
        expect(screen.queryByRole('button', { name: copy.revoke })).not.toBeInTheDocument();
    });
});
