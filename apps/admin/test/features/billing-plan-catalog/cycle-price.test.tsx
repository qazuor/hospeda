import es from '@repo/i18n/locales/es/admin-billing.json';
import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CyclePriceEditor } from '@/features/billing-plan-catalog/components/CyclePriceEditor';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';
import { expectErrorLinks, fieldRejection } from '../../helpers/form-error-links';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

const copy = es.planCatalogEditor.cyclePrice;
const planVersionId = '39d39cd5-fa54-4c9e-b4f2-b6943b770ed1';
const draft = { planVersionId, cycle: 'monthly', amount: 1500000 };
const preview = {
    data: {
        data: {
            planVersionId,
            cycle: 'monthly',
            currency: 'ARS',
            previousAmount: 100,
            newAmount: draft.amount,
            graceDays: 0,
            customersReached: 0,
            effectiveFrom: 'ON_CONFIRMATION',
            message: 'Preview'
        }
    },
    status: 200
};

function setup() {
    vi.mocked(fetchApi).mockReset();
    const onClose = vi.fn();
    renderWithProviders(
        <CyclePriceEditor
            planVersionId={planVersionId}
            onClose={onClose}
        />
    );
    const amount = screen.getByLabelText(copy.amount);
    const submit = screen.getByRole('button', { name: copy.preview });
    return { amount, submit, onClose };
}

it.each([
    '',
    '0',
    '10,5',
    '10.5',
    'abc'
])('blocks invalid centavos %j and focuses the amount', async (value) => {
    const { amount, submit } = setup();
    fireEvent.change(amount, { target: { value } });
    fireEvent.click(submit);
    expect(await screen.findByText('Revisá el campo marcado.')).toBeVisible();
    expect(amount).toHaveFocus();
    expect(fetchApi).not.toHaveBeenCalled();
});

it.each([
    ['100.0', 100],
    ['1e5', 100000]
])('previews the integer spelled %j', async (value, cents) => {
    const { amount, submit } = setup();
    vi.mocked(fetchApi).mockResolvedValueOnce(preview);
    fireEvent.change(amount, { target: { value } });
    fireEvent.click(submit);
    await screen.findByRole('button', { name: copy.confirm });
    expect(fetchApi).toHaveBeenCalledExactlyOnceWith({
        path: '/api/v1/admin/billing-prices/preview',
        method: 'POST',
        body: { ...draft, amount: cents }
    });
});

it('names the hidden API field and preserves the price after a rejected preview', async () => {
    const { amount, submit } = setup();
    vi.mocked(fetchApi).mockRejectedValueOnce(
        new ApiError('Invalid', {
            status: 400,
            body: {
                error: {
                    code: 'VALIDATION_ERROR',
                    messageKey: 'validationError.validation.failed',
                    details: [
                        {
                            field: 'planVersionId',
                            messageKey: 'zodError.whatsappLinkReview.reason.min',
                            code: 'TOO_SMALL'
                        }
                    ]
                }
            }
        })
    );
    fireEvent.change(amount, { target: { value: '1500000' } });
    fireEvent.click(submit);
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'El dato "planVersionId" (no está en esta pantalla)'
    );
    expect(amount).toHaveValue(1500000);
    expect(submit).toBeEnabled();
});

it('links both editable cycle-price fields', async () => {
    const { amount, submit } = setup();
    const paths = ['cycle', 'amount'];
    vi.mocked(fetchApi).mockRejectedValueOnce(fieldRejection(paths));
    fireEvent.change(amount, { target: { value: '1500000' } });
    fireEvent.click(submit);
    await expectErrorLinks(paths);
});

it('sends exact centavos only after confirmation and requires a fresh preview after a conflict', async () => {
    const { amount, submit, onClose } = setup();
    vi.mocked(fetchApi)
        .mockResolvedValueOnce(preview)
        .mockRejectedValueOnce(
            new ApiError('Conflict', {
                status: 409,
                body: { error: { reason: 'CYCLE_PRICE_CHANGED_SINCE_PREVIEW' } }
            })
        )
        .mockResolvedValueOnce(preview);
    fireEvent.change(amount, { target: { value: '1500000' } });
    fireEvent.click(submit);
    const write = await screen.findByRole('button', { name: copy.confirm });
    expect(write).toBeDisabled();
    fireEvent.click(write);
    expect(fetchApi).toHaveBeenCalledExactlyOnceWith({
        path: '/api/v1/admin/billing-prices/preview',
        method: 'POST',
        body: draft
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(write);
    expect(await screen.findByText(copy.errors.changedSincePreview)).toBeVisible();
    expect(fetchApi).toHaveBeenNthCalledWith(2, {
        path: '/api/v1/admin/billing-prices',
        method: 'POST',
        body: { ...draft, expectedPreviousAmount: 100, confirmed: true }
    });
    expect(screen.queryByRole('button', { name: copy.confirm })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(submit);
    expect(await screen.findByRole('button', { name: copy.confirm })).toBeDisabled();
    expect(fetchApi).toHaveBeenCalledTimes(3);
    expect(fetchApi).toHaveBeenNthCalledWith(3, {
        path: '/api/v1/admin/billing-prices/preview',
        method: 'POST',
        body: draft
    });
});
