/**
 * The report of a problem follows the `feedback-widget` flag (HOS-3695, AC-F3-6.10).
 * Mounts the real route tree: only the network, the session and the page chrome that
 * has nothing to do with it are fake.
 */
import { type FeatureFlagAdmin, PermissionEnum, RoleEnum } from '@repo/schemas';
import { focusManager } from '@tanstack/react-query';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminFetch } from '@/lib/api/admin-fetch';
import type { AuthState } from '@/lib/auth-session';
import { routeTree } from '@/routeTree.gen';
import { adminFetch as answer } from '../../routes/moved-addresses-api.fixtures';

vi.unmock('@tanstack/react-router');
vi.unmock('@repo/icons');
vi.unmock('@repo/icons/resolver');
vi.unmock('@/hooks/use-translations');
vi.unmock('@/components/auth/RoutePermissionGuard');
vi.mock('@/components/DevtoolsGate', () => ({ DevtoolsGate: () => null }));
vi.mock('@/components/tour/TourAutoTrigger', () => ({ TourAutoTrigger: () => null }));
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: vi.fn() }));

const PERMISSIONS = [
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.ACCESS_API_ADMIN,
    PermissionEnum.FEATURE_FLAG_MANAGE
];

const state = vi.hoisted(() => ({
    hasSession: true,
    breaksPage: false,
    session: { user: { id: 'operator', name: 'Ana', email: 'ana@example.com' } },
    auth: { user: {}, isAuthenticated: true, isLoading: false }
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => state.auth }));
vi.mock('@/lib/auth-client', () => ({
    useSession: () => ({ data: state.hasSession ? state.session : null, isPending: false }),
    signOut: vi.fn(),
    authClient: {},
    signIn: { email: vi.fn(), social: vi.fn() }
}));
vi.mock('@/lib/auth-session', () => ({
    fetchAuthSession: async () =>
        ({
            userId: state.hasSession ? 'operator' : null,
            isAuthenticated: state.hasSession,
            roles: [RoleEnum.ADMIN],
            permissions: PERMISSIONS,
            passwordChangeRequired: false,
            displayName: null,
            email: null,
            avatar: null,
            emailVerified: true,
            languageWeb: null
        }) satisfies AuthState
}));
vi.mock('@/features/feature-flags/components/FeatureFlagList', async (importOriginal) => {
    const original =
        await importOriginal<
            typeof import('@/features/feature-flags/components/FeatureFlagList')
        >();
    return {
        ...original,
        FeatureFlagList: (props: React.ComponentProps<typeof original.FeatureFlagList>) => {
            if (state.breaksPage) throw new Error('render bug');
            return <original.FeatureFlagList {...props} />;
        }
    };
});

const FLAGS = '/plataforma/flags';
const REPORT = 'Reportar un problema';

/** What the API holds. Changing it here is what another tab or operator does. */
let isActive: boolean;
let evaluatedFails: boolean;

const storedFlag = (): FeatureFlagAdmin => ({
    id: '00000000-0000-4000-8000-000000000001',
    key: 'feedback-widget',
    description: 'Reporte de problemas',
    enabled: true,
    isActive,
    forceOnUserIds: [],
    forceOffUserIds: [],
    enabledForRoles: [],
    createdAt: new Date('2026-12-01T12:00:00.000Z'),
    updatedAt: new Date('2026-12-20T12:00:00.000Z'),
    createdById: null,
    updatedById: null
});

const evaluatedRequests = () =>
    vi
        .mocked(adminFetch)
        .mock.calls.map(([{ url }]) => new URL(url).pathname)
        .filter((path) => path.includes('/feature-flags/evaluated'));

async function open(path = FLAGS) {
    const router = createRouter({
        routeTree,
        context: {},
        history: createMemoryHistory({ initialEntries: [path] })
    });
    render(<RouterProvider router={router} />, { container: document });
    await waitFor(() => expect(router.state.status).toBe('idle'));
    return router;
}

/** Waits until the panel has the answer of the flag, with the user menu open. */
async function openMenu() {
    fireEvent.click(await screen.findByRole('button', { name: 'Menú de usuario' }));
    await waitFor(() => expect(evaluatedRequests().length).toBeGreaterThan(0));
    await screen.findByRole('button', { name: 'Cerrar sesión' });
}

/** Hidden ones count: the dialog of the flag screen hides the rest from the queries by role. */
const item = () => screen.queryByRole('button', { name: REPORT, hidden: true });
const shortcut = () =>
    fireEvent.keyDown(document.body, { key: 'F', ctrlKey: true, shiftKey: true });
const report = () => document.querySelector<HTMLDialogElement>('[data-feedback-modal]');
const isReportOpen = () => report()?.open ?? false;

/** Goes to another tab and comes back. */
const leaveAndReturn = () =>
    act(() => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
    });

/** Cuts or reactivates the flag from its own screen. */
async function toggle(action: 'Cortar' | 'Reactivar') {
    fireEvent.click(await screen.findByRole('button', { name: action }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: action }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

beforeEach(() => {
    isActive = true;
    evaluatedFails = false;
    state.hasSession = true;
    state.breaksPage = false;
    state.auth = {
        user: { id: 'operator', roles: [RoleEnum.ADMIN], permissions: PERMISSIONS },
        isAuthenticated: true,
        isLoading: false
    };
    focusManager.setFocused(true);
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('matchMedia', () => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
    }));
    // jsdom has no <dialog> API.
    HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
        this.open = false;
    };
    vi.mocked(adminFetch).mockImplementation(async (request) => {
        const { pathname } = new URL(request.url);
        if (pathname.endsWith('/feature-flags/evaluated')) {
            return evaluatedFails
                ? Response.json({ success: false, error: { message: 'Down' } }, { status: 500 })
                : Response.json({ success: true, data: { 'feedback-widget': isActive } });
        }
        if (pathname.endsWith('/toggle')) {
            isActive = JSON.parse(String(request.init?.body)).isActive;
            return Response.json({ success: true, data: storedFlag() });
        }
        if (pathname === '/api/v1/admin/feature-flags') {
            return Response.json({
                success: true,
                data: {
                    items: [storedFlag()],
                    pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }
                }
            });
        }
        return answer(request);
    });
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    focusManager.setFocused(undefined);
});

describe('the item of the user menu and the shortcut', () => {
    it('should go and come back in the tab that cuts and reactivates the flag', async () => {
        await open();
        await openMenu();
        expect(item()).toBeInTheDocument();

        await toggle('Cortar');
        await waitFor(() => expect(item()).not.toBeInTheDocument());
        shortcut();
        act(() => void window.dispatchEvent(new CustomEvent('feedback:open')));
        expect(isReportOpen()).toBe(false);

        await toggle('Reactivar');
        await waitFor(() => expect(item()).toBeInTheDocument());
        shortcut();
        await waitFor(() => expect(isReportOpen()).toBe(true));
    });

    it('should notice a cut made in another tab when this one gets the focus back', async () => {
        await open();
        await openMenu();
        expect(item()).toBeInTheDocument();
        isActive = false;

        leaveAndReturn();

        await waitFor(() => expect(item()).not.toBeInTheDocument());
        shortcut();
        expect(isReportOpen()).toBe(false);
    });

    it('should notice a cut made by another operator after a minute at the latest', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        await open();
        await openMenu();
        expect(item()).toBeInTheDocument();
        isActive = false;

        await act(() => vi.advanceTimersByTimeAsync(60_000));

        await waitFor(() => expect(item()).not.toBeInTheDocument());
        shortcut();
        expect(isReportOpen()).toBe(false);
    });

    it('should stay when the flag cannot be read', async () => {
        evaluatedFails = true;
        await open();
        await openMenu();

        expect(item()).toBeInTheDocument();
        shortcut();
        expect(isReportOpen()).toBe(true);
    });

    it('should be off without asking for the flag when the build has it off', async () => {
        vi.stubEnv('VITE_FEEDBACK_ENABLED', 'false');
        await open();
        fireEvent.click(await screen.findByRole('button', { name: 'Menú de usuario' }));
        await screen.findByRole('button', { name: 'Cerrar sesión' });

        shortcut();

        expect(item()).not.toBeInTheDocument();
        expect(report()).toBeNull();
        expect(evaluatedRequests()).toEqual([]);
    });
});

describe('a report that is being written', () => {
    it('should stay open through the cut and show the 503 when it is sent', async () => {
        const send = vi.fn(async () =>
            Response.json(
                { success: false, error: { message: 'Los reportes están apagados.' } },
                { status: 503 }
            )
        );
        vi.stubGlobal('fetch', send);
        await open();
        await openMenu();
        shortcut();
        const form = within(report() as HTMLDialogElement);
        fireEvent.change(form.getByLabelText(/Título/), {
            target: { value: 'No carga la lista de alojamientos' }
        });
        fireEvent.change(form.getByLabelText(/Descripción/), {
            target: { value: 'Entro a la lista y queda en blanco para siempre.' }
        });
        isActive = false;

        leaveAndReturn();
        await waitFor(() => expect(item()).not.toBeInTheDocument());

        expect(isReportOpen()).toBe(true);
        expect(form.getByLabelText(/Título/)).toHaveValue('No carga la lista de alojamientos');
        fireEvent.click(form.getByRole('button', { name: 'Enviar' }));
        expect(await form.findByText('Los reportes están apagados.')).toBeInTheDocument();
        expect(send).toHaveBeenCalledOnce();
        expect(isReportOpen()).toBe(true);
    });
});

describe('the screens outside the panel layout', () => {
    it.each([
        '/auth/change-password',
        '/auth/forbidden',
        '/no-existe'
    ])('should keep the shortcut on %s, and follow the flag', async (path) => {
        await open(path);
        await waitFor(() => expect(evaluatedRequests().length).toBeGreaterThan(0));
        shortcut();
        expect(isReportOpen()).toBe(true);
        shortcut();
        expect(isReportOpen()).toBe(false);

        isActive = false;
        leaveAndReturn();

        // The host answers every request to open it while it can.
        const onAck = vi.fn();
        window.addEventListener('feedback:ack', onAck);
        await waitFor(() => {
            onAck.mockClear();
            act(() => void window.dispatchEvent(new CustomEvent('feedback:open')));
            expect(onAck).not.toHaveBeenCalled();
        });
        window.removeEventListener('feedback:ack', onAck);
        if (isReportOpen()) shortcut();
        shortcut();
        expect(isReportOpen()).toBe(false);
    });

    it('should keep the shortcut on the sign-in page without asking for the flag', async () => {
        state.hasSession = false;
        await open('/auth/signin');

        shortcut();

        expect(isReportOpen()).toBe(true);
        expect(evaluatedRequests()).toEqual([]);
    });
});

describe('the error screen', () => {
    const reportButton = () => screen.queryByTestId('error-boundary-report-button');

    beforeEach(() => {
        state.breaksPage = true;
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    it('should offer the report while the flag is on', async () => {
        await open();

        expect(await screen.findByTestId('error-boundary-reload-button')).toBeInTheDocument();
        expect(reportButton()).toBeInTheDocument();
        shortcut();
        expect(isReportOpen()).toBe(true);
    });

    it('should only offer to reload when the flag is cut', async () => {
        isActive = false;
        await open();

        expect(await screen.findByTestId('error-boundary-reload-button')).toBeInTheDocument();
        await waitFor(() => expect(reportButton()).not.toBeInTheDocument());
        shortcut();
        expect(isReportOpen()).toBe(false);
    });

    it('should only offer to reload when the build has the report off', async () => {
        vi.stubEnv('VITE_FEEDBACK_ENABLED', 'false');
        await open();

        expect(await screen.findByTestId('error-boundary-reload-button')).toBeInTheDocument();
        expect(reportButton()).not.toBeInTheDocument();
        expect(evaluatedRequests()).toEqual([]);
    });
});
