import es from '@repo/i18n/locales/es/admin-billing.json';
import { ExchangeRateTypeEnum } from '@repo/schemas';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { FetchConfigForm } from '@/features/exchange-rates/components/FetchConfigForm';
import { useUpdateConfigMutation } from '@/features/exchange-rates/hooks';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors/api-error';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

const config = {
    id: '11111111-1111-4111-8111-111111111111',
    updatedAt: new Date(0),
    updatedById: null,
    defaultRateType: ExchangeRateTypeEnum.OFICIAL,
    dolarApiFetchIntervalMinutes: 15,
    exchangeRateApiFetchIntervalHours: 6,
    showConversionDisclaimer: true,
    disclaimerText: null,
    enableAutoFetch: true
};

function Editor() {
    const update = useUpdateConfigMutation();
    return (
        <FetchConfigForm
            onSubmit={async (body) => {
                await update.mutateAsync(body);
            }}
            isSubmitting={update.isPending}
            config={config}
        />
    );
}

it('focuses an invalid interval, keeps the rejected draft and submits the exact config on retry', async () => {
    const copy = es.exchangeRates.fetchConfig;
    vi.mocked(fetchApi)
        .mockRejectedValueOnce(
            new ApiError('offline', {
                status: 500
            })
        )
        .mockResolvedValueOnce({ data: { data: {} }, status: 200 });
    renderWithProviders(<Editor />);
    const interval = screen.getByLabelText(copy.fields.dolarApiInterval);
    const save = screen.getByRole('button', { name: copy.saveButton });
    fireEvent.change(interval, { target: { value: '2' } });
    save.focus();
    fireEvent.click(save);
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.validationDolarApi);
    expect(interval).toHaveFocus();
    expect(fetchApi).not.toHaveBeenCalled();
    fireEvent.change(interval, { target: { value: '37' } });
    fireEvent.click(save);
    expect(await screen.findByRole('alert')).not.toHaveTextContent(copy.validationDolarApi);
    expect(interval).toHaveValue(37);
    expect(save).toBeEnabled();
    fireEvent.click(save);
    const body = {
        defaultRateType: ExchangeRateTypeEnum.OFICIAL,
        dolarApiFetchIntervalMinutes: 37,
        exchangeRateApiFetchIntervalHours: 6,
        showConversionDisclaimer: true,
        disclaimerText: null,
        enableAutoFetch: true
    };
    const request = { path: '/api/v1/admin/exchange-rates/config', method: 'PUT', body };
    await waitFor(() => expect(vi.mocked(fetchApi).mock.calls).toEqual([[request], [request]]));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
});
