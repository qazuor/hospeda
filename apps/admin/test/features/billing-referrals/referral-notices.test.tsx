import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { ReferralStuckRewardDialog } from '@/features/billing-referrals/components/ReferralStuckRewardDialog';
import { ReferralVoidDialog } from '@/features/billing-referrals/components/ReferralVoidDialog';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

const id = '39d39cd5-fa54-4c9e-b4f2-b6943b770ed1';

function Harness({ kind }: { readonly kind: 'stuck' | 'void' }) {
    const [open, setOpen] = useState(true);
    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
            >
                Open
            </button>
            {kind === 'stuck' ? (
                <ReferralStuckRewardDialog
                    target={open ? { rewardId: id, operation: 'retry' } : null}
                    onOpenChange={setOpen}
                />
            ) : (
                <ReferralVoidDialog
                    target={open ? { kind: 'referral', id } : null}
                    onOpenChange={setOpen}
                />
            )}
        </>
    );
}

it.each([
    'stuck',
    'void'
] as const)('%s: focuses an empty reason, then keeps it available after an API error', async (kind) => {
    vi.mocked(fetchApi)
        .mockReset()
        .mockRejectedValue(
            new ApiError('Invalid', {
                status: 400,
                body: {
                    error: {
                        code: 'VALIDATION_ERROR',
                        messageKey: 'validationError.validation.failed',
                        details: [
                            {
                                field: 'hiddenField',
                                messageKey: 'zodError.whatsappLinkReview.reason.min',
                                code: 'TOO_SMALL'
                            }
                        ]
                    }
                }
            })
        );
    renderWithProviders(<Harness kind={kind} />);
    const reason = screen.getByTestId(`referral-${kind}-reason`);
    const submit = screen.getByTestId(`referral-${kind}-confirm`);
    submit.focus();
    fireEvent.click(submit);
    expect(await screen.findByText('Revisá el campo marcado.')).toBeVisible();
    expect(reason).toHaveFocus();
    expect(fetchApi).not.toHaveBeenCalled();
    fireEvent.change(reason, { target: { value: '  mantener el motivo  ' } });
    fireEvent.click(submit);
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'El dato "hiddenField" (no está en esta pantalla)'
    );
    expect(reason).toHaveValue('  mantener el motivo  ');
    expect(submit).toBeEnabled();
    expect(fetchApi).toHaveBeenCalledWith(
        expect.objectContaining({ body: { reason: 'mantener el motivo' } })
    );
});

it.each([
    'void',
    'stuck'
] as const)('%s keeps the reason when staying and clears it after discard', async (kind) => {
    renderWithProviders(<Harness kind={kind} />);
    const user = userEvent.setup({ delay: null });
    const getReason = () => screen.getByRole('textbox');
    await user.type(getReason(), 'Draft');
    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: 'Seguir editando' }));
    expect(getReason()).toHaveValue('Draft');
    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: 'Descartar y salir' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(getReason()).toHaveValue('');
});
