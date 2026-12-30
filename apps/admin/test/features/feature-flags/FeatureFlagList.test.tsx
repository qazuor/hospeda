/**
 * The list of flags (HOS-3692, AC-F3-6.6) through its real page, hooks and `fetchApi`:
 * only the network is fake, and it answers with the envelope the API sends.
 */
import {
    createPaginatedResponseSchema,
    type FeatureFlagAdmin,
    FeatureFlagAdminSchema,
    RoleEnum
} from '@repo/schemas';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useFeatureFlag } from '@/hooks/useFeatureFlag';
import { adminFetch } from '@/lib/api/admin-fetch';
import { Route } from '@/routes/_authed/plataforma/flags/index';
import { createTestQueryClient } from '../../helpers/create-test-query-client';
import { mountListRoute } from '../mount-list-route';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: (props: { title: string; actions: ReactNode; children: ReactNode }) => (
        <main>
            <h1>{props.title}</h1>
            {props.actions}
            {props.children}
        </main>
    )
}));

const USER_A = '22222222-2222-4222-8222-222222222222';
const USER_B = '33333333-3333-4333-8333-333333333333';

function flag(id: number, overrides: Partial<FeatureFlagAdmin> = {}): FeatureFlagAdmin {
    return {
        id: `00000000-0000-4000-8000-00000000000${id}`,
        key: `flag-${id}`,
        description: `Función ${id}`,
        enabled: true,
        isActive: true,
        forceOnUserIds: [],
        forceOffUserIds: [],
        enabledForRoles: [],
        createdAt: new Date('2026-12-01T12:00:00.000Z'),
        updatedAt: new Date('2026-12-20T12:00:00.000Z'),
        createdById: null,
        updatedById: null,
        ...overrides
    };
}

/** What the fake API holds and how it answers. */
let stored: FeatureFlagAdmin[];
let total: number | undefined;
let listFails: boolean;
let toggleFails: boolean;

const requests = () =>
    vi.mocked(adminFetch).mock.calls.map(([{ url, init }]) => ({
        url: new URL(url),
        method: init?.method ?? 'GET',
        body: init?.body ? JSON.parse(String(init.body)) : undefined
    }));
const listRequests = () =>
    requests().filter(({ url }) => url.pathname === '/api/v1/admin/feature-flags');
const toggles = () => requests().filter(({ method }) => method === 'POST');

const failure = () =>
    Response.json(
        { success: false, error: { code: 'INTERNAL_ERROR', message: 'boom' } },
        { status: 500 }
    );

const listBody = () => {
    const count = total ?? stored.length;
    return {
        success: true,
        data: {
            items: stored,
            pagination: {
                page: 1,
                pageSize: 20,
                total: count,
                totalPages: Math.ceil(count / 20),
                hasNextPage: count > 20,
                hasPreviousPage: false
            }
        },
        metadata: { timestamp: '2026-12-29T12:00:00.000Z', requestId: 'request-1' }
    };
};

/** Reads the evaluated flags, as the rest of the panel does. */
function Evaluated() {
    const { isEnabled } = useFeatureFlag({ key: 'feedback-widget' });
    return <output>{isEnabled ? 'reportes prendidos' : 'reportes apagados'}</output>;
}

function mount(url = '/plataforma/flags') {
    const Page = Route.options.component as React.ComponentType;
    const validate = Route.options.validateSearch as (search: object) => object;
    const client = createTestQueryClient();
    return mountListRoute({
        path: '/plataforma/flags/',
        url,
        validateSearch: validate,
        component: () => (
            <QueryClientProvider client={client}>
                <Page />
                <Evaluated />
            </QueryClientProvider>
        )
    });
}

const rowOf = async (key: string) => {
    const row = (await screen.findByText(key)).closest('tr');
    if (!row) throw new Error(`No row for ${key}`);
    return within(row);
};

beforeEach(() => {
    stored = [flag(1, { key: 'feedback-widget', description: 'Reporte de problemas' })];
    total = undefined;
    listFails = false;
    toggleFails = false;
    vi.mocked(adminFetch).mockImplementation(async ({ url, init }) => {
        const { pathname } = new URL(url);
        if (pathname.endsWith('/evaluated')) {
            const data = Object.fromEntries(
                stored.map(({ key, isActive, enabled }) => [key, isActive && enabled])
            );
            return Response.json({ success: true, data });
        }
        if (pathname.endsWith('/toggle')) {
            if (toggleFails) return failure();
            const { isActive } = JSON.parse(String(init?.body));
            const id = pathname.split('/').at(-2);
            stored = stored.map((item) => (item.id === id ? { ...item, isActive } : item));
            return Response.json({ success: true, data: stored.find((item) => item.id === id) });
        }
        return listFails ? failure() : Response.json(listBody());
    });
});

describe('the list of flags', () => {
    it('should show the flags and the total of the real envelope', async () => {
        total = 45;
        // The fake must not drift from the contract of the API.
        const contract = createPaginatedResponseSchema(FeatureFlagAdminSchema);
        expect(contract.safeParse(JSON.parse(JSON.stringify(listBody()))).success).toBe(true);

        mount();

        const row = await rowOf('feedback-widget');
        expect(row.getByText('Reporte de problemas')).toBeInTheDocument();
        expect(row.getByText(/20\/12\/2026|20 (de )?dic/i)).toBeInTheDocument();
        expect(screen.getByText(/ de 45\b/)).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Funciones (flags)' })).toBeInTheDocument();
        const headers = screen.getAllByRole('columnheader');
        for (const header of headers) {
            expect(within(header).queryByRole('button')).not.toBeInTheDocument();
        }
        expect(headers.map((header) => header.textContent)).toEqual([
            'Función',
            'Estado',
            'Excepciones',
            'Último cambio',
            'Acciones'
        ]);
    });

    it('should name the four states and count the exceptions', async () => {
        const exceptions = {
            forceOnUserIds: [USER_A],
            forceOffUserIds: [USER_B],
            enabledForRoles: [RoleEnum.EDITOR]
        };
        stored = [
            flag(1, { isActive: false, ...exceptions }),
            flag(2, { enabled: true }),
            flag(3, { enabled: false, ...exceptions }),
            flag(4, { enabled: false }),
            flag(5, { enabled: false, enabledForRoles: [RoleEnum.EDITOR, RoleEnum.HOST] })
        ];

        mount();

        await screen.findByText('flag-1');
        const cells = screen
            .getAllByRole('row')
            .slice(1)
            .map((row) =>
                within(row)
                    .getAllByRole('cell')
                    .slice(1, 3)
                    .map((cell) => cell.textContent)
            );
        expect(cells).toEqual([
            ['Cortada', '2 usuarios, 1 rol'],
            ['Prendida', 'Ninguna'],
            ['Sólo para algunos', '2 usuarios, 1 rol'],
            ['Apagada', 'Ninguna'],
            ['Sólo para algunos', '2 roles']
        ]);
    });

    it('should ignore the exceptions of a global flag, as the API does', async () => {
        stored = [
            flag(1, {
                key: 'feedback-widget',
                enabled: false,
                enabledForRoles: [RoleEnum.EDITOR]
            })
        ];
        mount();

        const row = await rowOf('feedback-widget');
        expect(row.getByText('Apagada')).toBeInTheDocument();
        expect(row.getByText('Ninguna')).toBeInTheDocument();
    });

    it('should say that it is loading, and then that there are no flags', async () => {
        stored = [];
        let release = () => {};
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        vi.mocked(adminFetch).mockImplementation(async ({ url }) => {
            if (url.endsWith('/evaluated')) return Response.json({ success: true, data: {} });
            await held;
            return Response.json(listBody());
        });
        mount();

        expect(await screen.findByText(/cargando/i)).toBeInTheDocument();
        expect(screen.queryByText('Todavía no hay funciones cargadas.')).not.toBeInTheDocument();

        release();

        expect(await screen.findByText('Todavía no hay funciones cargadas.')).toBeInTheDocument();
        expect(listRequests()).toHaveLength(1);
    });

    it('should tell an error from an empty list, and load again on retry', async () => {
        listFails = true;
        mount();

        expect(await screen.findByText('No pudimos cargar las funciones.')).toBeInTheDocument();
        expect(screen.queryByText('Todavía no hay funciones cargadas.')).not.toBeInTheDocument();

        listFails = false;
        fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

        expect(await screen.findByText('feedback-widget')).toBeInTheDocument();
    });

    it.each([
        ['CUT', { isActive: 'false' }],
        ['ON', { isActive: 'true', enabled: 'true' }],
        ['OFF', { isActive: 'true', enabled: 'false' }]
    ])('should ask the API for the state %s and keep it in the address', async (state, expected) => {
        const history = mount('/plataforma/flags?q=feed&page=3');
        await screen.findByText('feedback-widget');
        expect(screen.getByRole('searchbox')).toHaveValue('feed');

        fireEvent.change(screen.getByRole('combobox', { name: 'Estado' }), {
            target: { value: state }
        });

        await waitFor(() => expect(history.location.search).toContain(`status=${state}`));
        await waitFor(() =>
            expect(Object.fromEntries(listRequests().at(-1)?.url.searchParams ?? [])).toEqual({
                page: '1',
                pageSize: '20',
                search: 'feed',
                ...expected
            })
        );
    });

    it('should offer to clear the filters when nothing matches them', async () => {
        stored = [];
        const history = mount('/plataforma/flags?q=nada&status=CUT');

        fireEvent.click(await screen.findByRole('button', { name: 'Limpiar filtros' }));

        expect(await screen.findByText('Todavía no hay funciones cargadas.')).toBeInTheDocument();
        expect(history.location.search).not.toMatch(/nada|CUT/);
        expect(screen.getByRole('searchbox')).toHaveValue('');
    });
});

describe('cutting and reactivating', () => {
    const openDialog = async (action: 'Cortar' | 'Reactivar', key = 'feedback-widget') => {
        fireEvent.click((await rowOf(key)).getByRole('button', { name: action }));
        return within(await screen.findByRole('dialog'));
    };

    it('should cut with a reason, show the saved state and refresh the evaluated flags', async () => {
        const user = userEvent.setup({ delay: null });
        mount();
        expect(await screen.findByText('reportes prendidos')).toBeInTheDocument();
        const dialog = await openDialog('Cortar');
        expect(dialog.getByText('¿Cortar «feedback-widget»?')).toBeInTheDocument();
        expect(dialog.getByText('Se apaga para todos en menos de un minuto.')).toBeInTheDocument();

        await user.type(dialog.getByLabelText('Motivo (opcional)'), '  Llega spam ');
        fireEvent.click(dialog.getByRole('button', { name: 'Cortar' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(toggles()).toHaveLength(1);
        expect(toggles()[0]?.url.pathname).toBe(
            `/api/v1/admin/feature-flags/${stored[0]?.id}/toggle`
        );
        expect(toggles()[0]?.body).toEqual({ isActive: false, reason: 'Llega spam' });
        expect((await rowOf('feedback-widget')).getByText('Cortada')).toBeInTheDocument();
        expect(await screen.findByText('reportes apagados')).toBeInTheDocument();
    });

    it.each([
        ['Prendida', { enabled: true }],
        ['Sólo para algunos', { enabled: false, enabledForRoles: [RoleEnum.EDITOR] }],
        ['Apagada', { enabled: false }]
    ])('should say it goes back to «%s» and reactivate without a reason', async (state, rest) => {
        stored = [flag(1, { key: 'some-flag', isActive: false, ...rest })];
        mount();
        const dialog = await openDialog('Reactivar', 'some-flag');
        expect(dialog.getByText('¿Reactivar «some-flag»?')).toBeInTheDocument();
        expect(dialog.getByText(`Vuelve a quedar: ${state}.`)).toBeInTheDocument();

        fireEvent.click(dialog.getByRole('button', { name: 'Reactivar' }));

        expect(await screen.findByRole('button', { name: 'Cortar' })).toBeInTheDocument();
        expect(toggles()[0]?.body).toEqual({ isActive: true });
        expect((await rowOf('some-flag')).getByText(state)).toBeInTheDocument();
    });

    it('should keep the state, the dialog and the reason when the API fails', async () => {
        toggleFails = true;
        const user = userEvent.setup({ delay: null });
        mount();
        const dialog = await openDialog('Cortar');
        await user.type(dialog.getByLabelText('Motivo (opcional)'), 'Spam');
        expect(dialog.queryByRole('alert')).not.toBeInTheDocument();

        fireEvent.click(dialog.getByRole('button', { name: 'Cortar' }));

        expect(await dialog.findByRole('alert')).toHaveTextContent('No pudimos guardar el cambio.');
        expect(dialog.getByLabelText('Motivo (opcional)')).toHaveValue('Spam');
        const row = await rowOf('feedback-widget');
        expect(row.getByText('Prendida')).toBeInTheDocument();
        expect(row.queryByText('Cortada')).not.toBeInTheDocument();
        expect(screen.getByText('reportes prendidos')).toBeInTheDocument();
    });

    it('should keep the saved state on screen when the reload fails', async () => {
        mount();
        const dialog = await openDialog('Cortar');
        listFails = true;

        fireEvent.click(dialog.getByRole('button', { name: 'Cortar' }));

        expect(await screen.findByText('No pudimos actualizar la lista.')).toBeInTheDocument();
        expect((await rowOf('feedback-widget')).getByText('Cortada')).toBeInTheDocument();
    });

    it('should ask before dropping a written reason, and close at once without one', async () => {
        const user = userEvent.setup({ delay: null });
        mount();
        const dialog = await openDialog('Cortar');
        await user.type(dialog.getByLabelText('Motivo (opcional)'), 'Spam');

        fireEvent.click(dialog.getByRole('button', { name: 'Volver' }));

        const question = within(await screen.findByRole('alertdialog'));
        fireEvent.click(question.getAllByRole('button')[0] as HTMLElement);
        await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
        const reason = screen.getByLabelText('Motivo (opcional)');
        expect(reason).toHaveValue('Spam');

        fireEvent.change(reason, { target: { value: '' } });
        fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(toggles()).toHaveLength(0);
    });
});
