import es from '@repo/i18n/locales/es/admin-billing.json';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors/api-error';
import {
    expectDraftIsGuarded,
    UNSAVED_CHANGES_KEYS
} from '../../../../../test/helpers/expect-draft-is-guarded';
import {
    ReferralStuckRewardDialog,
    type ReferralStuckRewardTarget
} from '../ReferralStuckRewardDialog';

const fetchApi = vi.hoisted(() => vi.fn());
const addToast = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        locale: 'es-AR',
        t: (key: string) =>
            key
                .split('.')
                .slice(1)
                .reduce((value: any, part) => value?.[part], es) ?? key
    })
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast }) }));

const REWARD_ID = '44444444-4444-4444-8444-444444444444';

function renderDialog(target: ReferralStuckRewardTarget, onOpenChange = vi.fn()) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <ReferralStuckRewardDialog
                target={target}
                onOpenChange={onOpenChange}
            />
        </QueryClientProvider>
    );
    return onOpenChange;
}

function OpenDialog() {
    const [open, setOpen] = useState(true);
    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
            >
                Abrir
            </button>
            <ReferralStuckRewardDialog
                target={open ? TARGET : null}
                onOpenChange={setOpen}
            />
        </>
    );
}

const TARGET: ReferralStuckRewardTarget = { rewardId: REWARD_ID, operation: 'retry' };

function renderOpenDialog() {
    render(
        <QueryClientProvider client={new QueryClient()}>
            <OpenDialog />
        </QueryClientProvider>
    );
}

describe('HOS-3105 ReferralStuckRewardDialog', () => {
    beforeEach(() => {
        fetchApi.mockReset();
        addToast.mockReset();
        fetchApi.mockResolvedValue({ data: { data: {} } });
    });

    it.each([
        'mark-applied',
        'retry'
    ] as const)('%s: blocks a blank reason and sends nothing', async (operation) => {
        renderDialog({ rewardId: REWARD_ID, operation });
        fireEvent.change(screen.getByTestId('referral-stuck-reason'), {
            target: { value: '   ' }
        });
        fireEvent.click(screen.getByTestId('referral-stuck-confirm'));
        expect(await screen.findByRole('alert')).toHaveTextContent('El motivo es obligatorio.');
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('marks applied: posts the trimmed reason, toasts and closes', async () => {
        const onOpenChange = renderDialog({ rewardId: REWARD_ID, operation: 'mark-applied' });
        expect(screen.getByTestId('referral-stuck-dialog')).toHaveTextContent(
            'Marcar premio aplicado'
        );
        fireEvent.change(screen.getByTestId('referral-stuck-reason'), {
            target: { value: '  Paused in MercadoPago  ' }
        });
        fireEvent.click(screen.getByTestId('referral-stuck-confirm'));
        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith({
                path: `/api/v1/admin/billing/referrals/rewards/${REWARD_ID}/mark-applied`,
                method: 'POST',
                body: { reason: 'Paused in MercadoPago' }
            })
        );
        await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
        expect(addToast).toHaveBeenCalledWith({
            title: 'Premio aplicado',
            message: 'El premio quedó marcado como aplicado.',
            variant: 'success'
        });
    });

    it('retry: posts to the retry route', async () => {
        renderDialog({ rewardId: REWARD_ID, operation: 'retry' });
        expect(screen.getByTestId('referral-stuck-dialog')).toHaveTextContent('Reintentar premio');
        fireEvent.change(screen.getByTestId('referral-stuck-reason'), {
            target: { value: 'Nothing landed' }
        });
        fireEvent.click(screen.getByTestId('referral-stuck-confirm'));
        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith({
                path: `/api/v1/admin/billing/referrals/rewards/${REWARD_ID}/retry`,
                method: 'POST',
                body: { reason: 'Nothing landed' }
            })
        );
    });

    it('shows the typed rejection that points to mark applied and stays open', async () => {
        fetchApi.mockRejectedValue(
            new ApiError('conflict', {
                status: 409,
                body: { error: { reason: 'REFERRAL_REWARD_RETRY_UNSAFE' } }
            })
        );
        const onOpenChange = renderDialog({ rewardId: REWARD_ID, operation: 'retry' });
        fireEvent.change(screen.getByTestId('referral-stuck-reason'), {
            target: { value: 'try' }
        });
        fireEvent.click(screen.getByTestId('referral-stuck-confirm'));
        expect(await screen.findByRole('alert')).toHaveTextContent('Marcar aplicado');
        expect(onOpenChange).not.toHaveBeenCalledWith(false);
    });

    it('asks before discarding a reason and sends nothing', async () => {
        const user = userEvent.setup({ delay: null });
        renderOpenDialog();
        const field = () => screen.getByTestId('referral-stuck-reason');
        await user.type(field(), 'Motivo a medias');
        await expectDraftIsGuarded({
            user,
            field,
            value: 'Motivo a medias',
            cancelName: 'Cancelar',
            names: UNSAVED_CHANGES_KEYS
        });
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('closes untouched, or after saving, without asking', async () => {
        const user = userEvent.setup({ delay: null });
        renderOpenDialog();
        await user.click(screen.getByRole('button', { name: 'Cancelar' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        await user.click(screen.getByRole('button', { name: 'Abrir' }));
        await user.type(screen.getByTestId('referral-stuck-reason'), 'Motivo');
        fireEvent.click(screen.getByTestId('referral-stuck-confirm'));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(fetchApi).toHaveBeenCalledTimes(1);
    });
});
