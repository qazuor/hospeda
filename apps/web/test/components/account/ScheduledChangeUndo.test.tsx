import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ read: vi.fn(), requestPlanChange: vi.fn(), refresh: vi.fn() }));
vi.mock('@/lib/api/endpoints-protected', () => ({
    billingSubscriptionApi: { read: mocks.read, requestPlanChange: mocks.requestPlanChange }
}));
vi.mock('@/lib/billing/refresh-subscription-card', () => ({
    scheduleSubscriptionRefresh: mocks.refresh
}));

import { ScheduledChangeUndo } from '../../../src/components/account/ScheduledChangeUndo.client';

const open = () => {
    render(
        <ScheduledChangeUndo
            subscriptionId="sub-1"
            accountEmail="account@example.test"
            currentPlan="Premium"
            amount="$ 65.000"
            cycleLabel="por mes"
            targetPlan="Básico"
            locale="es"
        />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar el cambio programado' }));
};

describe('P-131 ScheduledChangeUndo', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.read.mockResolvedValue({
            ok: true,
            data: { status: 'ACTIVE', billingOptionId: 'current', declaredPayerEmail: null }
        });
        mocks.requestPlanChange.mockResolvedValue({ ok: true, data: { outcome: 'REGRET' } });
    });

    it('sends nothing before confirming, and says what stays', () => {
        open();
        expect(screen.getByTestId('scheduled-change-undo')).toHaveTextContent(
            'Seguís con Premium ($ 65.000 por mes) y no pasás a Básico.'
        );
        const trigger = screen.getByRole('button', { name: 'Cancelar el cambio programado' });
        expect(trigger).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
        expect(trigger).toBeEnabled();
        expect(mocks.requestPlanChange).not.toHaveBeenCalled();
    });

    it('asks for the option already held and refreshes the card', async () => {
        open();
        fireEvent.click(screen.getByRole('button', { name: 'Sí, cancelar el cambio' }));
        expect(await screen.findByRole('status')).toHaveTextContent(
            'Cancelamos el cambio de plan programado.'
        );
        expect(mocks.requestPlanChange).toHaveBeenCalledWith({
            subscriptionId: 'sub-1',
            billingOptionId: 'current',
            payerEmail: 'account@example.test'
        });
        expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });

    it('says a change already under way cannot be cancelled, and refreshes the card', async () => {
        mocks.requestPlanChange.mockResolvedValue({
            ok: false,
            error: { status: 409, reason: 'SCHEDULED_CHANGE_DUE' }
        });
        open();
        fireEvent.click(screen.getByRole('button', { name: 'Sí, cancelar el cambio' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Este cambio ya está en marcha y no se puede cancelar.'
        );
        expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['a refusal', { ok: false, error: { status: 422 } }],
        ['any other outcome', { ok: true, data: { outcome: 'SUCCESSION' } }]
    ])('never reports success on %s', async (_label, answer) => {
        mocks.requestPlanChange.mockResolvedValue(answer);
        open();
        fireEvent.click(screen.getByRole('button', { name: 'Sí, cancelar el cambio' }));
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(screen.queryByRole('status')).toBeNull();
        expect(mocks.refresh).not.toHaveBeenCalled();
    });
});
