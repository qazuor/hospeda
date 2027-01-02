/**
 * AC-F5-2.8 (HOS-4614): an action the API may have run, whose answer nobody could read, is
 * never reported as "not saved". A plain failure keeps the text of its screen.
 */
import { FeatureFlagAdminSchema, PermissionEnum } from '@repo/schemas';
import { fireEvent, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeleteFeatureFlagDialog } from '@/features/feature-flags/components/DeleteFeatureFlagDialog';
import { ToggleFlagDialog } from '@/features/feature-flags/components/ToggleFlagDialog';
import { DisableExternalReputationButton } from '@/features/listing/components/DisableExternalReputationButton';
import { UnbanUserDialog } from '@/features/users/components/UnbanUserDialog';
import { fetchApi } from '@/lib/api/client';
import { ApiContractError, ApiError } from '@/lib/errors';
import { renderWithProviders } from '../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', async (original) => ({
    ...(await original<typeof import('@/lib/api/client')>()),
    fetchApi: vi.fn()
}));
vi.mock('@/hooks/use-user-permissions', () => ({ useHasPermission: () => true }));

const UNCERTAIN =
    'La operación se envió, pero no pudimos leer el resultado. Revisá el estado antes de repetirla.';
const id = '10000000-0000-4000-8000-000000000001';
const flag = FeatureFlagAdminSchema.parse({
    id,
    key: 'example',
    description: 'Original',
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: null,
    updatedById: null
});
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

const screens: readonly {
    readonly name: string;
    readonly ui: ReactElement;
    readonly steps: readonly string[];
}[] = [
    {
        name: 'cutting a flag',
        ui: (
            <ToggleFlagDialog
                flag={flag}
                onClose={vi.fn()}
            />
        ),
        steps: ['Cortar']
    },
    {
        name: 'deleting a flag',
        ui: (
            <DeleteFeatureFlagDialog
                flag={flag}
                onClose={vi.fn()}
                onDeleted={vi.fn()}
            />
        ),
        steps: ['Borrar']
    },
    {
        name: 'hiding the external reputation',
        ui: (
            <DisableExternalReputationButton
                entityName="Cabaña Pepe"
                collection="accommodations"
                id={id}
                permission={PermissionEnum.ACCOMMODATION_UPDATE_ANY}
            />
        ),
        steps: ['Ocultar reputación externa', 'Confirmar ocultación']
    },
    {
        name: 'lifting a ban',
        ui: (
            <UnbanUserDialog
                userId={id}
                name="María"
            />
        ),
        steps: ['Desbloquear', 'Confirmar desbloqueo']
    }
];

describe.each(screens)('$name', ({ ui, steps }) => {
    beforeEach(() => {
        vi.mocked(fetchApi).mockReset();
    });

    it('says the result is uncertain when the answer cannot be read', async () => {
        vi.mocked(fetchApi).mockRejectedValue(
            new ApiContractError({ path: '/x', method: 'POST', status: 200, reason: 'INVALID' })
        );
        renderWithProviders(ui);
        for (const step of steps) click(step);

        expect(await screen.findByRole('alert')).toHaveTextContent(UNCERTAIN);
        expect(fetchApi).toHaveBeenCalledTimes(1);
    });

    it('keeps its own text for a failure', async () => {
        vi.mocked(fetchApi).mockRejectedValue(new ApiError('boom', { status: 500 }));
        renderWithProviders(ui);
        for (const step of steps) click(step);

        const alert = await screen.findByRole('alert');
        expect(alert).not.toHaveTextContent(UNCERTAIN);
        expect(alert).not.toHaveTextContent('boom');
    });
});
