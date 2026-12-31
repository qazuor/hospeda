/**
 * HOS-3941 / AC-F1-8.9: a confirmation that depends on data (how many places use
 * a tag, whose account it is) cannot be confirmed while that data did not load.
 * Real components and queries; only the HTTP client is replaced.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentType, ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeleteOwnTagDialog } from '@/components/tags/DeleteOwnTagDialog';
import { SuperAdminRoleDialog } from '@/features/users/components/roles/SuperAdminRoleDialog';
import { SubscriberStatsBar } from '@/routes/_authed/comunicacion/newsletter/suscriptores/-components/SubscriberStatsBar';
import { Route as SystemTagsRoute } from '@/routes/_authed/contenido/etiquetas/sistema/index';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
    Link: ({ children }: { readonly children: ReactNode }) => <a href="/">{children}</a>
}));

const RETRY = { name: 'admin-common.listStates.retry' };
const USAGE_ERROR = 'admin-common.detailStates.usageError';
const ACCOUNT_ERROR = 'admin-common.detailStates.accountError';
const TOTALS_ERROR = 'admin-common.detailStates.totalsError';

/** What each path answers; a missing one is a dead connection. */
let answers: Record<string, unknown> = {};
const onConfirm = vi.fn();

beforeEach(() => {
    answers = {};
    onConfirm.mockReset();
    fetchApi.mockReset().mockImplementation(async ({ path }: { readonly path: string }) => {
        const answer = answers[path.split('?')[0] ?? path];
        if (!answer) throw new TypeError('Failed to fetch');
        return { data: { success: true, data: answer }, status: 200 };
    });
});

function renderWithClient(ui: ReactElement) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
    return client;
}

describe('own tag deletion', () => {
    const IMPACT = '/api/v1/admin/tags/own/t1/impact';
    const dialog = (
        <DeleteOwnTagDialog
            tagId="t1"
            tagName="Urgente"
            trigger={<button type="button">abrir</button>}
            onConfirm={onConfirm}
            isDeleting={false}
            open={true}
            onOpenChange={vi.fn()}
        />
    );

    it('cannot be confirmed without the usage count, and Reintentar enables it', async () => {
        renderWithClient(dialog);

        expect(await screen.findByText(USAGE_ERROR)).toBeInTheDocument();
        expect(screen.queryByTestId('impact-message')).not.toBeInTheDocument();
        expect(screen.getByTestId('confirm-button')).toBeDisabled();
        fireEvent.click(screen.getByTestId('confirm-button'));
        expect(onConfirm).not.toHaveBeenCalled();

        answers[IMPACT] = { count: 0 };
        fireEvent.click(screen.getByRole('button', RETRY));

        expect(await screen.findByTestId('impact-message')).toHaveTextContent('0 entidades');
        expect(screen.getByTestId('confirm-button')).toBeEnabled();
    });

    it('a count that can no longer be refreshed does not count as known', async () => {
        answers[IMPACT] = { count: 3 };
        const client = renderWithClient(dialog);
        expect(await screen.findByTestId('impact-message')).toHaveTextContent('3 entidades');

        answers = {};
        await client.refetchQueries();

        expect(await screen.findByText(USAGE_ERROR)).toBeInTheDocument();
        expect(screen.getByTestId('confirm-button')).toBeDisabled();
    });
});

describe('system tag deletion', () => {
    it('cannot be confirmed without the usage count, and Reintentar enables it', async () => {
        answers['/api/v1/admin/tags/system'] = {
            items: [{ id: 't1', name: 'Urgente', color: 'RED', lifecycleState: 'ACTIVE' }],
            pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 }
        };
        const Page = (SystemTagsRoute as unknown as { options: { component: ComponentType } })
            .options.component;
        renderWithClient(<Page />);
        fireEvent.click(await screen.findByRole('button', { name: 'Eliminar Urgente' }));

        expect(await screen.findByText(USAGE_ERROR)).toBeInTheDocument();
        expect(screen.queryByTestId('impact-message')).not.toBeInTheDocument();
        expect(screen.getByTestId('confirm-button')).toBeDisabled();

        answers['/api/v1/admin/tags/system/t1/impact'] = { count: 2 };
        fireEvent.click(screen.getByRole('button', RETRY));

        expect(await screen.findByTestId('impact-message')).toHaveTextContent('2 entidades');
        expect(screen.getByTestId('confirm-button')).toBeEnabled();
    });
});

describe('super admin role change', () => {
    it('cannot be confirmed without the account, and Reintentar enables it', async () => {
        answers['/api/v1/admin/users/u1'] = { displayName: 'Ada', email: 'ada@example.test' };
        const client = renderWithClient(
            <SuperAdminRoleDialog
                userId="u1"
                change="ASSIGN"
                open={true}
                onOpenChange={vi.fn()}
                pending={false}
                onConfirm={onConfirm}
            />
        );
        fireEvent.change(screen.getByTestId('super-admin-role-reason'), {
            target: { value: 'motivo' }
        });
        const confirm = screen.getByTestId('super-admin-role-confirm');
        await waitFor(() => expect(confirm).toBeEnabled());

        const known = answers;
        answers = {};
        await client.refetchQueries();
        expect(await screen.findByText(ACCOUNT_ERROR)).toBeInTheDocument();
        expect(confirm).toBeDisabled();

        answers = known;
        fireEvent.click(screen.getByRole('button', RETRY));
        await waitFor(() => expect(confirm).toBeEnabled());
        expect(screen.queryByText(ACCOUNT_ERROR)).not.toBeInTheDocument();
    });
});

describe('subscriber totals', () => {
    it('does not show zeros when they did not load, and Reintentar loads them', async () => {
        renderWithClient(<SubscriberStatsBar />);

        expect(await screen.findByText(TOTALS_ERROR)).toBeInTheDocument();
        expect(screen.queryByText('0')).not.toBeInTheDocument();

        answers['/api/v1/admin/newsletter/subscribers/stats'] = { totalActive: 7 };
        fireEvent.click(screen.getByRole('button', RETRY));

        expect(await screen.findByText('7')).toBeInTheDocument();
        expect(screen.queryByText(TOTALS_ERROR)).not.toBeInTheDocument();
    });
});
