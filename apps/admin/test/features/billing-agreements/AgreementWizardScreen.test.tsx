import { AGREEMENT_DEFAULTS, PermissionEnum } from '@repo/schemas';
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgreementWizardScreen } from '@/features/billing-agreements/components/wizard/AgreementWizardScreen';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
const state = vi.hoisted(() => ({
    permissions: [] as string[],
    dirty: (): boolean => false,
    lookup: vi.fn()
}));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => state.permissions }));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ user: { id: 'staff' } }) }));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({
    UnsavedChangesGuard: ({ isDirty }: { isDirty: () => boolean }) => {
        state.dirty = isDirty;
        return null;
    }
}));
vi.mock('@/hooks/use-platform-setting', () => ({
    usePlatformSetting: ({ key }: { key: string }) => ({
        data: {
            row: { value: key === 'billing.agreementDefaults' ? AGREEMENT_DEFAULTS : { text: '' } }
        },
        refetch: vi.fn()
    })
}));
vi.mock('@/features/billing-agreements/hooks/useAgreementCustomerLookup', () => ({
    useAgreementCustomerLookup: () => ({ mutateAsync: state.lookup })
}));
afterEach(() => {
    state.lookup.mockReset();
    state.permissions = [];
});
const submit = async (button: HTMLElement) => {
    await act(async () => fireEvent.submit(button.closest('form') as HTMLFormElement));
};
describe('partial wizard container', () => {
    it('does not mount customer controls without permission', () => {
        renderWithProviders(<AgreementWizardScreen />);
        expect(screen.queryByLabelText('Buscá por correo o nombre')).not.toBeInTheDocument();
    });
    it('keeps the draft in memory, guards leaving and ends honestly before offering', async () => {
        state.permissions = [PermissionEnum.BILLING_MANAGE_AGREEMENTS];
        state.lookup.mockResolvedValue({ found: false });
        const view = renderWithProviders(<AgreementWizardScreen />);
        expect(state.dirty()).toBe(false);
        fireEvent.change(screen.getByLabelText('Buscá por correo o nombre'), {
            target: { value: 'guest@example.com' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Buscar' }));
        await screen.findByText(/No hay una cuenta con ese correo/);
        expect(state.dirty()).toBe(true);
        fireEvent.change(screen.getByLabelText('Nombre comercial'), {
            target: { value: 'Business' }
        });
        fireEvent.change(screen.getByLabelText('Nombre del cliente'), {
            target: { value: 'Guest Name' }
        });
        fireEvent.click(screen.getByLabelText('El cliente pidió que creemos su cuenta.'));
        await submit(screen.getByRole('button', { name: 'Siguiente' }));
        fireEvent.click(screen.getByRole('button', { name: 'Agregar beneficio' }));
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Beneficio 1'), {
            target: { value: 'Photo session' }
        });
        await submit(screen.getByRole('button', { name: 'Siguiente' }));
        fireEvent.click(screen.getByLabelText('Manual (transferencia o efectivo)'));
        fireEvent.change(screen.getByLabelText('Importe en pesos enteros'), {
            target: { value: '12.5' }
        });
        expect(screen.getByText(/Todavía falta elegir las verticales/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Siguiente' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Ofrecer' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Anterior' }));
        expect(screen.getByLabelText('Beneficio 1')).toHaveValue('Photo session');
        await submit(screen.getByRole('button', { name: 'Siguiente' }));
        expect(screen.getByLabelText('Importe en pesos enteros')).toHaveValue('12.5');
        fireEvent.click(screen.getByRole('button', { name: 'Anterior' }));
        fireEvent.click(screen.getByRole('button', { name: 'Anterior' }));
        expect(screen.getByLabelText('Nombre comercial')).toHaveValue('Business');
        view.unmount();
        renderWithProviders(<AgreementWizardScreen />);
        expect(screen.getByLabelText('Nombre comercial')).toHaveValue('');
        expect(state.dirty()).toBe(false);
        expect(state.lookup).toHaveBeenCalledTimes(1);
    });
});
