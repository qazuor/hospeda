import es from '@repo/i18n/locales/es/admin-billing.json';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    expectDraftIsGuarded,
    UNSAVED_CHANGES_KEYS
} from '../../../../../test/helpers/expect-draft-is-guarded';
import { ReferralVoidDialog, type ReferralVoidTarget } from '../ReferralVoidDialog';

const fetchApi = vi.hoisted(() => vi.fn());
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
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

const REFERRAL_ID = '33333333-3333-4333-8333-333333333333';
const REWARD_ID = '44444444-4444-4444-8444-444444444444';

function renderDialog(target: ReferralVoidTarget, onOpenChange = vi.fn()) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <ReferralVoidDialog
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
            <ReferralVoidDialog
                target={open ? TARGET : null}
                onOpenChange={setOpen}
            />
        </>
    );
}

const TARGET: ReferralVoidTarget = { kind: 'referral', id: REFERRAL_ID };

function renderOpenDialog() {
    render(
        <QueryClientProvider client={new QueryClient()}>
            <OpenDialog />
        </QueryClientProvider>
    );
}

describe('HOS-3059 ReferralVoidDialog', () => {
    beforeEach(() => {
        fetchApi.mockReset();
        fetchApi.mockResolvedValue({ data: { data: {} } });
    });

    it('blocks a referral void without a reason and sends nothing', async () => {
        renderDialog({ kind: 'referral', id: REFERRAL_ID });
        fireEvent.click(screen.getByTestId('referral-void-confirm'));
        expect(await screen.findByRole('alert')).toHaveTextContent('El motivo es obligatorio.');
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('posts the trimmed reason to the referral void route and closes', async () => {
        const onOpenChange = renderDialog({ kind: 'referral', id: REFERRAL_ID });
        fireEvent.change(screen.getByTestId('referral-void-reason'), {
            target: { value: '  Abuse detected  ' }
        });
        fireEvent.click(screen.getByTestId('referral-void-confirm'));
        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith(
                expect.objectContaining({
                    path: `/api/v1/admin/billing/referrals/${REFERRAL_ID}/void`,
                    method: 'POST',
                    body: { reason: 'Abuse detected' }
                })
            )
        );
        await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    });

    it('voids a reward with no reason because the note is optional there', async () => {
        renderDialog({ kind: 'reward', id: REWARD_ID });
        fireEvent.click(screen.getByTestId('referral-void-confirm'));
        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith(
                expect.objectContaining({
                    path: `/api/v1/admin/billing/referrals/rewards/${REWARD_ID}/void`,
                    method: 'POST',
                    body: {}
                })
            )
        );
    });

    it('asks before discarding a reason and sends nothing', async () => {
        const user = userEvent.setup({ delay: null });
        renderOpenDialog();
        const field = () => screen.getByTestId('referral-void-reason');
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
        await user.type(screen.getByTestId('referral-void-reason'), 'Motivo');
        fireEvent.click(screen.getByTestId('referral-void-confirm'));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(fetchApi).toHaveBeenCalledTimes(1);
    });
});
