/**
 * @file group-send-progress.test.tsx
 * HOS-3843: the detail of a direct email to a group follows the send until it ends, lets an
 * operator stop it, and leaves an email sent to typed addresses as it was. The real route,
 * router, hooks and Spanish texts, over a stubbed API.
 */
import { DirectEmailGroupRecipientStatusSchema } from '@repo/schemas';
import { focusManager, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    type RouteComponent,
    RouterProvider
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { ApiError } from '@/lib/errors';
import { GROUP_RESULTS } from '@/routes/_authed/comunicacion/correos/-components/group-send';
import { Route as DetailRoute } from '@/routes/_authed/comunicacion/correos/$messageId';
import { Route as HistoryRoute } from '@/routes/_authed/comunicacion/correos/index';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
const { fetchApi, permission } = vi.hoisted(() => ({
    fetchApi: vi.fn(),
    permission: { canSend: true }
}));
vi.mock('@/lib/api/client', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    fetchApi
}));
vi.mock('@/hooks/use-user-permissions', () => ({
    useHasPermission: () => permission.canSend
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: React.ReactNode }) => <main>{children}</main>
}));
vi.mock('@/components/newsletter/RichTextEditor', () => ({ RichTextEditor: () => null }));

const ID = '0b6f1d0e-53a1-4f0e-9b57-6a1c2d3e4f50';
const PERSON = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
const API = `/api/v1/admin/direct-emails/${ID}`;
const SCREEN = `/comunicacion/correos/${ID}`;

type Request = {
    readonly path: string;
    readonly method?: string;
    readonly schema?: { readonly parse: (value: unknown) => unknown };
};

const person = (overrides: Record<string, unknown> = {}) => ({
    id: PERSON,
    messageId: ID,
    email: 'ana@x.com',
    status: 'sent',
    providerMessageId: null,
    errorMessage: null,
    sentAt: '2026-12-30T15:00:00.000Z',
    deliveredAt: null,
    openedAt: null,
    bouncedAt: null,
    ...overrides
});
const progress = (
    overrides: Record<string, unknown> = {},
    counts: Record<string, number> = {}
) => ({
    groupStatus: 'sending',
    stopReason: null,
    segment: 'accommodation_published',
    total: 10,
    finishedAt: null,
    ...overrides,
    counts: {
        ...Object.fromEntries(
            DirectEmailGroupRecipientStatusSchema.options.map((status) => [status, 0])
        ),
        ...counts
    }
});
const message = {
    id: ID,
    subject: 'Tu ficha',
    bodyJson: { type: 'doc', content: [] },
    templateId: null,
    sentBy: PERSON,
    fromEmail: 'hola@hospeda.com.ar',
    replyToEmail: 'op@hospeda.com.ar',
    idempotencyKey: PERSON,
    segmentKey: 'accommodation_published' as string | null,
    groupStatus: 'sending' as string | null,
    createdAt: '2026-12-30T15:00:00.000Z',
    updatedAt: '2026-12-30T15:00:00.000Z'
};
const groupDetail = { ...message, recipients: [], recipientsPaged: true };

let detail: unknown;
let readProgress: () => unknown;
let stop: () => unknown;
let people: { items: unknown[]; total: number; totalPages: number };
let history: unknown[];

const requests = (): Request[] => fetchApi.mock.calls.map(([request]) => request as Request);
const reads = (suffix: string) => requests().filter(({ path }) => path.startsWith(API + suffix));
const lastPeopleQuery = () =>
    Object.fromEntries(new URLSearchParams(reads('/recipients').at(-1)?.path.split('?')[1]));
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

function mount({ path = SCREEN }: { readonly path?: string } = {}) {
    const root = createRootRoute();
    const authed = createRoute({ getParentRoute: () => root, id: '_authed' });
    const detailRoute = createRoute({
        getParentRoute: () => authed,
        path: '/comunicacion/correos/$messageId',
        component: DetailRoute.options.component as RouteComponent,
        validateSearch: DetailRoute.options.validateSearch
    });
    const historyRoute = HistoryRoute.update({
        getParentRoute: () => authed,
        path: '/comunicacion/correos/',
        beforeLoad: () => {}
    } as Parameters<typeof HistoryRoute.update>[0]);
    const router = createRouter({
        routeTree: root.addChildren([authed.addChildren([detailRoute, historyRoute])]),
        history: createMemoryHistory({ initialEntries: [path] })
    });
    render(
        <QueryClientProvider client={createTestQueryClient()}>
            <ToastProvider>
                <RouterProvider router={router as never} />
            </ToastProvider>
        </QueryClientProvider>
    );
    return router;
}

beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.stubGlobal('scrollTo', vi.fn());
    permission.canSend = true;
    detail = groupDetail;
    readProgress = () => progress({}, { pending: 6, sending: 1, sent: 3 });
    stop = () => ({ groupStatus: 'stopped' });
    people = { items: [person()], total: 1, totalPages: 1 };
    history = [];
    fetchApi.mockReset();
    fetchApi.mockImplementation(async ({ path, schema }: Request) => {
        const [url, query] = path.split('?');
        const page = Number(new URLSearchParams(query).get('page'));
        const pagination = {
            page,
            pageSize: 20,
            total: people.total,
            totalPages: people.totalPages
        };
        let data: unknown = detail;
        if (url === `${API}/progress`) data = await readProgress();
        else if (url === `${API}/stop`) data = await stop();
        else if (url === `${API}/recipients`) data = { items: people.items, pagination };
        else if (url === '/api/v1/admin/direct-emails')
            data = { items: history, pagination: { ...pagination, totalPages: 1 } };
        return { data: schema ? schema.parse(data) : { success: true, data } };
    });
});

afterEach(() => {
    focusManager.setFocused(undefined);
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('progress of a group send (HOS-3843)', () => {
    it('shows the state, the bar and the people by result', async () => {
        readProgress = () => progress({}, { pending: 5, sending: 1, delivered: 3, uncertain: 1 });
        mount();

        expect(await screen.findByRole('heading', { name: 'Enviando' })).toBeInTheDocument();
        expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40');
        expect(screen.getByText('4 de 10 personas con resultado')).toBeInTheDocument();
        expect(screen.getByTestId('group-send-totals')).toHaveTextContent(
            'En espera:5Enviando:1Entregado:3Sin confirmar:1'
        );
        expect(screen.getByText('Anfitriones con un alojamiento publicado')).toBeInTheDocument();
    });

    it('does not divide by zero, nor says 100 before everybody has a result', async () => {
        readProgress = () => progress({ total: 0 });
        mount();
        expect(await screen.findByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');

        readProgress = () => progress({ total: 2000 }, { pending: 1, sent: 1999 });
        await tick(5_000);
        await waitFor(() =>
            expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '99')
        );
    });

    it.each([
        'done',
        'stopped'
    ])('refreshes both every 5 seconds, reads once more when it is %s and stops', async (groupStatus) => {
        mount();
        await screen.findByRole('heading', { name: 'Enviando' });
        await screen.findByText('ana@x.com');
        expect([reads('/progress').length, reads('/recipients').length]).toEqual([1, 1]);

        await tick(5_000);
        expect([reads('/progress').length, reads('/recipients').length]).toEqual([2, 2]);

        readProgress = () => progress({ groupStatus }, { sent: 9, uncertain: 1 });
        await tick(5_000);
        expect([reads('/progress').length, reads('/recipients').length]).toEqual([3, 3]);

        readProgress = () => progress({ groupStatus }, { sent: 10 });
        await tick(5_000);
        expect([reads('/progress').length, reads('/recipients').length]).toEqual([4, 4]);
        expect(screen.getByTestId('group-send-totals')).toHaveTextContent(/^Enviado:10$/);

        await tick(60_000);
        expect([reads('/progress').length, reads('/recipients').length]).toEqual([4, 4]);
    });

    it('does not refresh a send that was already over', async () => {
        readProgress = () => progress({ groupStatus: 'done' }, { sent: 10 });
        mount();
        await screen.findByRole('heading', { name: 'Terminado' });

        await tick(60_000);

        expect(reads('/progress')).toHaveLength(1);
        expect(screen.queryByRole('button', { name: 'Detener' })).not.toBeInTheDocument();
    });

    it('does not refresh while the tab is hidden', async () => {
        mount();
        await screen.findByRole('heading', { name: 'Enviando' });
        act(() => focusManager.setFocused(false));

        await tick(30_000);
        expect(reads('/progress')).toHaveLength(1);

        act(() => focusManager.setFocused(true));
        await tick(5_000);
        expect(reads('/progress').length).toBeGreaterThan(1);
    });

    it('keeps the last numbers, marked as late, when a refresh fails, and keeps trying', async () => {
        mount();
        await screen.findByRole('heading', { name: 'Enviando' });
        readProgress = () => Promise.reject(new ApiError('boom', { status: 500 }));
        await tick(5_000);
        expect(await screen.findByText(/^No pudimos actualizar el avance/)).toBeInTheDocument();
        expect(screen.getByText('3 de 10 personas con resultado')).toBeInTheDocument();

        readProgress = () => progress({}, { sent: 5, pending: 5 });
        await tick(5_000);
        expect(await screen.findByText('5 de 10 personas con resultado')).toBeInTheDocument();
        expect(screen.queryByText(/^No pudimos actualizar/)).not.toBeInTheDocument();
    });

    it.each([
        ['provider_errors', /^Se detuvo solo:/],
        ['operator', 'Lo detuvo alguien del equipo.'],
        ['brand_new_code', 'Se detuvo, pero no sabemos por qué.'],
        ['toString', 'Se detuvo, pero no sabemos por qué.'],
        [null, 'Se detuvo, pero no sabemos por qué.']
    ])('explains a send stopped by %s without showing the code', async (stopReason, text) => {
        readProgress = () => progress({ groupStatus: 'stopped', stopReason }, { not_sent: 10 });
        mount();

        expect(await screen.findByText(text)).toBeInTheDocument();
        if (stopReason) expect(screen.queryByText(stopReason)).not.toBeInTheDocument();
    });
});

describe('stopping a group send (HOS-3843)', () => {
    async function confirmStop() {
        fireEvent.click(await screen.findByRole('button', { name: 'Detener' }));
        const dialog = await screen.findByRole('alertdialog');
        expect(dialog).toHaveTextContent('No se puede reanudar');
        expect(reads('/stop')).toHaveLength(0);
        fireEvent.click(screen.getByTestId('delete-confirm-confirm'));
    }

    it('asks first, stops it and shows the new state', async () => {
        mount();
        await screen.findByRole('heading', { name: 'Enviando' });
        stop = () => {
            readProgress = () =>
                progress(
                    { groupStatus: 'stopped', stopReason: 'operator' },
                    { not_sent: 7, sent: 3 }
                );
            return { groupStatus: 'stopped' };
        };
        await confirmStop();

        // By the time it says so the new state is there: it does not wait for the next refresh.
        expect(await screen.findByText('Detuviste el envío.')).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Detenido' })).toBeInTheDocument();
        expect(reads('/stop')).toMatchObject([{ method: 'POST' }]);
        expect(screen.queryByRole('button', { name: 'Detener' })).not.toBeInTheDocument();
    });

    it('does nothing when the confirmation is dismissed', async () => {
        mount();
        fireEvent.click(await screen.findByRole('button', { name: 'Detener' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Seguir enviando' }));

        await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
        expect(reads('/stop')).toHaveLength(0);
    });

    it('explains a 409 without alarm and shows how the send ended', async () => {
        mount();
        await screen.findByRole('heading', { name: 'Enviando' });
        stop = () => {
            readProgress = () => progress({ groupStatus: 'done' }, { sent: 10 });
            return Promise.reject(new ApiError('over', { status: 409 }));
        };
        await confirmStop();

        const notice = await screen.findByText(/^El envío ya había terminado o alguien/);
        expect(notice.closest('[data-sonner-toast]')).toHaveAttribute('data-type', 'info');
        expect(screen.getByRole('heading', { name: 'Terminado' })).toBeInTheDocument();
    });

    it('says so when it could not be stopped, and leaves the button', async () => {
        mount();
        await screen.findByRole('heading', { name: 'Enviando' });
        stop = () => Promise.reject(new ApiError('boom', { status: 500 }));
        await confirmStop();

        expect(await screen.findByText(/^No pudimos completar la acción/)).toBeInTheDocument();
        expect(await screen.findByRole('button', { name: 'Detener' })).toBeEnabled();
    });

    it('is not offered to somebody who can only look', async () => {
        permission.canSend = false;
        mount();

        await screen.findByRole('heading', { name: 'Enviando' });
        expect(await screen.findByText('ana@x.com')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Detener' })).not.toBeInTheDocument();
    });
});

describe('people of a group send (HOS-3843)', () => {
    it('tells an unconfirmed person from one being sent to', async () => {
        people = {
            items: [
                person({ status: 'uncertain' }),
                person({ id: ID, email: 'beto@x.com', status: 'sending' })
            ],
            total: 2,
            totalPages: 1
        };
        mount();

        const uncertain = (await screen.findByText('ana@x.com')).closest('tr');
        const sending = screen.getByText('beto@x.com').closest('tr');
        expect(uncertain).toHaveTextContent('Sin confirmar');
        expect(uncertain).toHaveTextContent('Puede que le haya llegado');
        expect(sending).toHaveTextContent('Enviando');
        expect(sending).not.toHaveTextContent('Puede que le haya llegado');
    });

    it('filters from the URL, and going back to page 1 on a new filter', async () => {
        people = { ...people, total: 60, totalPages: 3 };
        const router = mount({ path: `${SCREEN}?resultado=failed&page=2` });
        await screen.findByText('ana@x.com');
        expect(lastPeopleQuery()).toEqual({ page: '2', pageSize: '20', status: 'failed' });

        fireEvent.change(screen.getByLabelText('Resultado'), { target: { value: 'bounced' } });

        await waitFor(() =>
            expect(lastPeopleQuery()).toEqual({ page: '1', pageSize: '20', status: 'bounced' })
        );
        expect(router.state.location.search).toEqual({ resultado: 'bounced' });
    });

    it('ignores values of the URL that mean nothing', async () => {
        mount({ path: `${SCREEN}?resultado=nada&page=-3&pageSize=9000` });

        await screen.findByText('ana@x.com');
        expect(lastPeopleQuery()).toEqual({ page: '1', pageSize: '20' });
        expect(screen.getByLabelText('Resultado')).toHaveValue('');
    });

    it('steps back to the last page when the open one ran out', async () => {
        people = { ...people, total: 40, totalPages: 2 };
        const router = mount({ path: `${SCREEN}?page=5` });

        await waitFor(() => expect(router.state.location.search).toEqual({ page: 2 }));
        expect(await screen.findByText('ana@x.com')).toBeInTheDocument();
        expect(lastPeopleQuery().page).toBe('2');
    });

    it('offers every result the API can give', () => {
        expect([...GROUP_RESULTS].sort()).toEqual(
            [...DirectEmailGroupRecipientStatusSchema.options].sort()
        );
    });
});

describe('an email sent to typed addresses (HOS-3843)', () => {
    it('shows its recipients as before and asks for nothing else', async () => {
        detail = {
            ...message,
            segmentKey: null,
            groupStatus: null,
            recipients: [person({ status: 'suppressed' })]
        };
        const router = mount();

        expect(await screen.findByText('1 destinatario')).toBeInTheDocument();
        expect(screen.getByText('Omitido (baja)')).toBeInTheDocument();
        await tick(30_000);
        expect(requests().map(({ path }) => path)).toEqual([API]);
        expect(router.state.location.searchStr).toBe('');
        expect(screen.queryByText('Grupo')).not.toBeInTheDocument();
        expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    });
});

describe('history with group sends (HOS-3843)', () => {
    it('names the group and its state, also one retired from the catalogue', async () => {
        history = [
            { ...message, recipientCount: 143 },
            {
                ...message,
                id: PERSON,
                segmentKey: 'retired_group',
                groupStatus: 'done',
                recipientCount: 7
            },
            {
                ...message,
                id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
                segmentKey: null,
                groupStatus: null,
                recipientCount: 2
            }
        ];
        mount({ path: '/comunicacion/correos' });

        const rows = (await screen.findAllByRole('row')).slice(1);
        const cells = rows.map((row) => row.querySelectorAll('td')[1]?.textContent);
        expect(cells).toEqual([
            '143Anfitriones con un alojamiento publicadoEnviando',
            '7Grupo que ya no existeTerminado',
            '2'
        ]);
    });
});
