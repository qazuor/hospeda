import { PermissionEnum } from '@repo/schemas';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import { BackfillControl } from '../components/BackfillControl';
import { DeliveriesPanel } from '../components/DeliveriesPanel';
import { CLIENT_ID, renderWithClient, translate, translatePlural } from './test-helpers';

const state = vi.hoisted(() => ({ permissions: [] as string[] }));
const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => state.permissions }));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ locale: 'es-AR', t: translate, tPlural: translatePlural })
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

const DELIVERY_ID = '22222222-2222-4222-8222-222222222222';
const deliveriesPage = {
    items: [
        {
            id: DELIVERY_ID,
            client: { id: CLIENT_ID, slug: 'crm', name: 'CRM' },
            event: { id: '33333333-3333-4333-8333-333333333333', seq: 41, type: 'user.created' },
            status: 'failed',
            attempts: 4,
            lastHttpStatus: 503,
            lastError: 'http_503',
            nextAttemptAt: '2026-12-06T10:00:00.000Z',
            createdAt: '2026-12-06T09:00:00.000Z',
            updatedAt: '2026-12-06T09:30:00.000Z'
        }
    ],
    pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 }
};

const MANAGE = [PermissionEnum.INTEGRATION_CLIENT_VIEW, PermissionEnum.INTEGRATION_CLIENT_MANAGE];

describe('HOS-2780 DeliveriesPanel', () => {
    beforeEach(() => {
        fetchApi.mockReset();
        fetchApi.mockImplementation(async ({ path }: { path: string }) => {
            if (path.includes('/requeue')) {
                return { status: 200, data: { success: true, data: { requeued: 1 } } };
            }
            return { status: 200, data: { success: true, data: deliveriesPage } };
        });
    });

    it('requeues one row with its id', async () => {
        state.permissions = MANAGE;
        renderWithClient(<DeliveriesPanel clientId={CLIENT_ID} />);

        fireEvent.click(await screen.findByTestId('integration-requeue-row'));

        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith({
                path: '/api/v1/admin/integrations/deliveries/requeue',
                method: 'POST',
                body: { ids: [DELIVERY_ID] }
            })
        );
    });

    it('requeues every failed and every dead delivery of the client', async () => {
        state.permissions = MANAGE;
        renderWithClient(<DeliveriesPanel clientId={CLIENT_ID} />);
        await screen.findByTestId('integration-deliveries-table');

        fireEvent.click(screen.getByTestId('integration-requeue-all-failed'));
        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith({
                path: '/api/v1/admin/integrations/deliveries/requeue',
                method: 'POST',
                body: { clientId: CLIENT_ID, status: 'failed' }
            })
        );
        fireEvent.click(screen.getByTestId('integration-requeue-all-dead'));
        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith({
                path: '/api/v1/admin/integrations/deliveries/requeue',
                method: 'POST',
                body: { clientId: CLIENT_ID, status: 'dead' }
            })
        );
    });

    it('hides every requeue control without INTEGRATION_CLIENT_MANAGE', async () => {
        state.permissions = [PermissionEnum.INTEGRATION_CLIENT_VIEW];
        renderWithClient(<DeliveriesPanel clientId={CLIENT_ID} />);
        await screen.findByTestId('integration-deliveries-table');

        expect(screen.queryByTestId('integration-requeue-row')).toBeNull();
        expect(screen.queryByTestId('integration-requeue-all-failed')).toBeNull();
        expect(screen.queryByTestId('integration-requeue-all-dead')).toBeNull();
    });

    it('sends the status filter and page to the server', async () => {
        state.permissions = MANAGE;
        renderWithClient(<DeliveriesPanel clientId={CLIENT_ID} />);
        await screen.findByTestId('integration-deliveries-table');

        fireEvent.change(screen.getByTestId('integration-delivery-status'), {
            target: { value: 'dead' }
        });

        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith({
                path: `/api/v1/admin/integrations/deliveries?page=1&pageSize=25&clientId=${CLIENT_ID}&status=dead`
            })
        );
    });
});

describe('HOS-2780 BackfillControl', () => {
    const report = (dryRun: boolean) => ({
        clientId: CLIENT_ID,
        dryRun,
        facts: 10,
        inserted: 8,
        skipped: 2,
        quarantined: 0,
        deferred: 3,
        byType: [{ type: 'user.created', inserted: 8, skipped: 2 }],
        failures: []
    });
    const RUN_ID = '44444444-4444-4444-8444-444444444444';

    beforeEach(() => {
        fetchApi.mockReset();
        fetchApi.mockImplementation(async ({ body }: { body: { dryRun: boolean } }) =>
            body.dryRun
                ? { status: 200, data: { success: true, data: report(true) } }
                : { status: 202, data: { success: true, data: { started: true, runId: RUN_ID } } }
        );
    });

    it('names the client in the backfill dialog', async () => {
        state.permissions = MANAGE;
        renderWithClient(
            <BackfillControl
                clientName="CRM"
                clientId={CLIENT_ID}
                clientSlug="crm"
            />
        );

        fireEvent.click(screen.getByTestId('integration-backfill-button'));

        expect(await screen.findByRole('dialog')).toHaveTextContent('CRM');
    });

    it('runs a dry run first and only starts the real backfill after the confirm', async () => {
        state.permissions = MANAGE;
        renderWithClient(
            <BackfillControl
                clientName="CRM"
                clientId={CLIENT_ID}
                clientSlug="crm"
            />
        );

        fireEvent.click(screen.getByTestId('integration-backfill-button'));
        await screen.findByTestId('integration-backfill-dry-run');

        expect(fetchApi).toHaveBeenCalledTimes(1);
        expect(fetchApi.mock.calls[0]?.[0]).toMatchObject({ body: { dryRun: true } });
        expect(screen.getAllByTestId('integration-backfill-type-row')).toHaveLength(1);
        expect(screen.getByTestId('integration-backfill-dry-run').textContent).toContain(
            'Filas con un cambio pendiente de traducir (las emite el relay en vivo, no la carga): 3.'
        );

        fireEvent.click(screen.getByTestId('integration-backfill-confirm'));
        const started = await screen.findByTestId('integration-backfill-started');

        expect(fetchApi).toHaveBeenCalledTimes(2);
        expect(fetchApi.mock.calls[1]?.[0]).toMatchObject({
            path: `/api/v1/admin/integrations/clients/${CLIENT_ID}/backfill`,
            body: { dryRun: false }
        });
        expect(started.textContent).toContain(translate('admin-integrations.backfill.startedBody'));
        expect(started.textContent).toContain('registro de auditoría');
        expect(screen.queryByTestId('integration-backfill-dry-run')).toBeNull();
        expect(screen.queryByTestId('integration-backfill-confirm')).toBeNull();
    });

    it('uses the singular form when exactly one event is quarantined', async () => {
        state.permissions = MANAGE;
        fetchApi.mockResolvedValue({
            status: 200,
            data: { success: true, data: { ...report(true), quarantined: 1 } }
        });
        renderWithClient(
            <BackfillControl
                clientName="CRM"
                clientId={CLIENT_ID}
                clientSlug="crm"
            />
        );

        fireEvent.click(screen.getByTestId('integration-backfill-button'));
        const dryRun = await screen.findByTestId('integration-backfill-dry-run');

        expect(dryRun.textContent).toContain('1 evento quedó en cuarentena.');
        expect(dryRun.textContent).not.toContain('1 eventos');
    });

    it('says a run is already going on when the API answers 409', async () => {
        state.permissions = MANAGE;
        fetchApi.mockImplementation(async ({ body }: { body: { dryRun: boolean } }) => {
            if (body.dryRun) return { status: 200, data: { success: true, data: report(true) } };
            throw new ApiError('An integrations backfill is already running', { status: 409 });
        });
        renderWithClient(
            <BackfillControl
                clientName="CRM"
                clientId={CLIENT_ID}
                clientSlug="crm"
            />
        );

        fireEvent.click(screen.getByTestId('integration-backfill-button'));
        await screen.findByTestId('integration-backfill-dry-run');
        fireEvent.click(screen.getByTestId('integration-backfill-confirm'));
        const alert = await screen.findByRole('alert');

        expect(alert.textContent).toBe(translate('admin-integrations.backfill.alreadyRunning'));
        expect(screen.queryByTestId('integration-backfill-started')).toBeNull();
    });

    it('points to the script when the dry run is too large for the panel (422)', async () => {
        state.permissions = MANAGE;
        fetchApi.mockImplementation(async () => {
            throw new ApiError('Too many rows for a dry run in the admin panel', { status: 422 });
        });
        renderWithClient(
            <BackfillControl
                clientName="CRM"
                clientId={CLIENT_ID}
                clientSlug="crm"
            />
        );

        fireEvent.click(screen.getByTestId('integration-backfill-button'));
        const alert = await screen.findByRole('alert');

        expect(alert.textContent).toBe(
            translate('admin-integrations.backfill.tooLargeForPanel', {
                command: 'pnpm integrations:backfill --client=crm --dry-run'
            })
        );
        expect(alert.textContent).toContain('pnpm integrations:backfill --client=crm --dry-run');
        expect(screen.queryByTestId('integration-backfill-dry-run')).toBeNull();
        expect(screen.queryByTestId('integration-backfill-confirm')).toBeNull();
    });

    it('is hidden without INTEGRATION_CLIENT_MANAGE', () => {
        state.permissions = [PermissionEnum.INTEGRATION_CLIENT_VIEW];
        renderWithClient(
            <BackfillControl
                clientName="CRM"
                clientId={CLIENT_ID}
                clientSlug="crm"
            />
        );

        expect(screen.queryByTestId('integration-backfill-button')).toBeNull();
    });
});
