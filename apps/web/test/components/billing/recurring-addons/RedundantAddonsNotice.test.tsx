import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RedundantAddonsNotice } from '../../../../src/components/billing/recurring-addons/RedundantAddonsNotice.client';

const listRedundantAddons = vi.fn();
const withdrawAddon = vi.fn();
vi.mock('../../../../src/lib/api/endpoints-protected-addons', () => ({
    billingAddonApi: {
        listRedundantAddons: (...args: unknown[]) => listRedundantAddons(...args),
        withdrawAddon: (...args: unknown[]) => withdrawAddon(...args)
    }
}));

const planId = '3f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11';
const rubroId = '4f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11';
const items = [
    {
        addonInstanceId: planId,
        slug: 'unknown-pack-a',
        name: 'Eventos +5',
        targetName: 'La Barra',
        reason: 'PLAN_COVERS'
    },
    {
        addonInstanceId: rubroId,
        slug: 'unknown-pack-b',
        name: 'Lista +100',
        targetName: null,
        reason: 'RUBRO_UNUSED'
    }
];

describe('RedundantAddonsNotice (HOS-3205)', () => {
    afterEach(() => vi.clearAllMocks());

    it('renders nothing when every pack still helps', async () => {
        listRedundantAddons.mockResolvedValue({ ok: true, data: { items: [] } });
        const { container } = render(<RedundantAddonsNotice locale="es" />);
        await waitFor(() => expect(listRedundantAddons).toHaveBeenCalled());
        expect(container).toBeEmptyDOMElement();
    });

    it('lists each pack with the reason of its own', async () => {
        listRedundantAddons.mockResolvedValue({ ok: true, data: { items } });
        render(<RedundantAddonsNotice locale="es" />);
        expect(await screen.findByTestId(`redundant-addon-reason-${planId}`)).toHaveTextContent(
            'Tu plan ya incluye esto.'
        );
        expect(screen.getByTestId(`redundant-addon-reason-${rubroId}`)).toHaveTextContent(
            'Tu rubro no usa esto.'
        );
        expect(withdrawAddon).not.toHaveBeenCalled();
    });

    it('cancels through the existing withdrawal route only after the owner confirms', async () => {
        listRedundantAddons.mockResolvedValue({ ok: true, data: { items } });
        withdrawAddon.mockResolvedValue({
            ok: true,
            data: { instanceId: planId, status: 'CANCELLED', providerCall: 'SENT' }
        });
        render(<RedundantAddonsNotice locale="es" />);
        fireEvent.click(await screen.findByTestId(`redundant-addon-withdraw-${planId}`));
        expect(withdrawAddon).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar baja' }));
        await waitFor(() => expect(withdrawAddon).toHaveBeenCalledWith({ instanceId: planId }));
        await waitFor(() =>
            expect(screen.queryByTestId(`redundant-addon-${planId}`)).not.toBeInTheDocument()
        );
        expect(screen.getByTestId(`redundant-addon-${rubroId}`)).toBeInTheDocument();
    });

    it('keeps the pack and shows the error when the withdrawal fails', async () => {
        listRedundantAddons.mockResolvedValue({ ok: true, data: { items } });
        withdrawAddon.mockResolvedValue({ ok: false, error: { status: 500, message: 'boom' } });
        render(<RedundantAddonsNotice locale="es" />);
        fireEvent.click(await screen.findByTestId(`redundant-addon-withdraw-${planId}`));
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar baja' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'No pudimos dar de baja el complemento.'
        );
        expect(screen.getByTestId(`redundant-addon-${planId}`)).toBeInTheDocument();
    });
});
