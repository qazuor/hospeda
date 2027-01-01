import { AGREEMENT_DEFAULTS, PROVIDER_AMOUNT_FLOOR_MINOR } from '@repo/schemas';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChargingStep } from '@/features/billing-agreements/components/wizard/ChargingStep';
import { createAgreementWizardDraft } from '@/features/billing-agreements/lib/agreement-wizard-draft';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
const defaults = {
    ...AGREEMENT_DEFAULTS,
    defaultGraceDays: 7,
    maxChargeMinor: PROVIDER_AMOUNT_FLOOR_MINOR * 10
};
function open(previousNotEnded = false, instructions = '') {
    const onChange = vi.fn();
    const onNext = vi.fn();
    renderWithProviders(
        <ChargingStep
            draft={{
                ...createAgreementWizardDraft(),
                customer: { kind: 'EXISTING', userId: '11111111-1111-4111-8111-111111111111' },
                tradeName: 'Business'
            }}
            defaults={defaults}
            instructions={instructions}
            previousNotEnded={previousNotEnded}
            onChange={onChange}
            onNext={onNext}
        />
    );
    return { onChange, onNext };
}
function amount(value: number | string) {
    const input = screen.getByLabelText('Importe en pesos enteros');
    fireEvent.change(input, { target: { value: String(value) } });
    fireEvent.blur(input);
}
describe('charging step', () => {
    it('has no default method and validates card floor and cap on blur', async () => {
        open();
        for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked();
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
        fireEvent.click(screen.getByLabelText('Tarjeta (Mercado Pago)'));
        amount(PROVIDER_AMOUNT_FLOOR_MINOR / 100 - 1);
        expect(screen.getByRole('alert')).toHaveTextContent(/entre/);
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
        amount(defaults.maxChargeMinor / 100 + 1);
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
        amount(defaults.maxChargeMinor / 100);
        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Siguiente' })).toBeEnabled()
        );
        amount(PROVIDER_AMOUNT_FLOOR_MINOR / 100);
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeEnabled();
    });
    it('reads the amount back, and never asks for the cents it refuses', () => {
        open();
        expect(screen.getByText(/sin puntos ni centavos, por ejemplo 12345/)).toBeVisible();
        amount(12345);
        expect(screen.getByText(/Importe de cada cuota: .*12\.345,00 ARS/)).toBeVisible();
        expect(screen.queryByRole('alert')).toBeNull();
        amount('12.345');
        expect(screen.queryByText(/Importe de cada cuota/)).toBeNull();
        expect(screen.getByRole('alert')).toHaveTextContent(/sin puntos ni centavos/);
    });
    it('keeps an emptied grace unanswered instead of zero days', () => {
        const ports = open();
        fireEvent.click(screen.getByLabelText('Tarjeta (Mercado Pago)'));
        fireEvent.change(screen.getByLabelText('Días de gracia'), { target: { value: '' } });
        expect(ports.onChange).toHaveBeenLastCalledWith({ graceDays: null });
    });
    it('prefills grace and enforces the shortest monthly and annual cycles', () => {
        open();
        fireEvent.click(screen.getByLabelText('Tarjeta (Mercado Pago)'));
        amount(PROVIDER_AMOUNT_FLOOR_MINOR / 100);
        const grace = screen.getByLabelText('Días de gracia');
        expect(grace).toHaveValue(7);
        fireEvent.change(grace, { target: { value: '28' } });
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
        fireEvent.change(grace, { target: { value: '27' } });
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeEnabled();
        fireEvent.change(screen.getByLabelText('Ciclo'), { target: { value: 'annual' } });
        fireEvent.change(grace, { target: { value: '365' } });
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
        fireEvent.change(grace, { target: { value: '364' } });
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeEnabled();
    });
    it('shows manual calendar and missing instructions, strips grace and ignores card floor', async () => {
        const ports = open();
        fireEvent.click(screen.getByLabelText('Manual (transferencia o efectivo)'));
        expect(screen.queryByLabelText('Días de gracia')).not.toBeInTheDocument();
        expect(screen.getByText(/Se paga del 1 al 10/)).toBeInTheDocument();
        expect(screen.getByText(/No hay instrucciones de pago/)).toBeInTheDocument();
        amount(1);
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeEnabled();
        await act(async () =>
            fireEvent.submit(
                screen.getByLabelText('Importe en pesos enteros').closest('form') as HTMLFormElement
            )
        );
        expect(ports.onChange).toHaveBeenLastCalledWith(
            expect.objectContaining({ paymentMethod: 'MANUAL', amountMinor: 100, graceDays: null })
        );
        expect(ports.onNext).toHaveBeenCalledOnce();
        amount(defaults.maxChargeMinor / 100 + 1);
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeEnabled();
    });
    it('refuses manual while a previous agreement is unfinished', () => {
        open(true, 'Send transfer proof');
        fireEvent.click(screen.getByLabelText('Manual (transferencia o efectivo)'));
        amount(1);
        expect(screen.getByText('Send transfer proof')).toBeInTheDocument();
        expect(screen.getByRole('alert')).toHaveTextContent(
            'El acuerdo anterior todavía no terminó'
        );
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
    });
});
