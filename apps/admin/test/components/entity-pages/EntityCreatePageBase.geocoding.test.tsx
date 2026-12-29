/**
 * @file EntityCreatePageBase.geocoding.test.tsx
 * @description HOS-806 — on a create page the map search must see what was just
 * typed and picked. The page keeps those values in its own state, so this
 * mounts the real page, provider, sections and fields.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntityCreateConfig } from '@/components/entity-pages';
import { EntityCreatePageBase } from '@/components/entity-pages/EntityCreatePageBase';
import { createExperienceConsolidatedConfig } from '@/features/experience/config/experience-consolidated.config';

const geocodeForward = vi.hoisted(() => vi.fn());
const t = vi.hoisted(() => (key: string) => key);

vi.mock('@/components/shared/UnsavedChangesGuard', () => ({ UnsavedChangesGuard: () => null }));
vi.mock('@/hooks/use-translations', () => ({ useTranslations: () => ({ t }) }));
vi.mock('@repo/i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/i18n')>()),
    useTranslations: () => ({ t })
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/hooks/use-user-permissions', async () => {
    const { PermissionEnum } = await import('@repo/schemas');
    const all = Object.values(PermissionEnum);
    return { useUserPermissions: () => all };
});
vi.mock('@/components/entity-form/fields/CoordinatesMapView', () => ({
    CoordinatesMapView: () => null
}));
vi.mock('@/components/entity-form/fields/nominatim-geocoding', () => ({
    geocodeForward,
    geocodeReverse: vi.fn()
}));
vi.mock('@/components/entity-form/fields/entity-selects/utils/destination-api.utils', () => {
    const colon = { value: 'dest-1', label: 'Colón' };
    return {
        loadAllDestinations: vi.fn(async () => [colon]),
        searchDestinations: vi.fn(async () => [colon]),
        loadDestinationsByIds: vi.fn(async (ids: string[]) =>
            ids.includes(colon.value) ? [colon] : []
        ),
        loadDestinationGeocodeContext: vi.fn(async () => ({ name: colon.label }))
    };
});

class MockIntersectionObserver {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
}

/** The real destination field and meeting-point section of an experience. */
function createConfig() {
    const real = createExperienceConsolidatedConfig(t as never);
    const identity = real.sections[0];
    const meetingPoint = real.sections.find((s) => s.id === 'experience-meeting-point');
    const destination = identity?.fields.find((f) => f.id === 'destinationId');
    return {
        metadata: real.metadata,
        sections: [
            { ...identity, fields: destination ? [destination] : [] },
            ...(meetingPoint ? [meetingPoint] : [])
        ] as typeof real.sections
    };
}

const pageConfig: EntityCreateConfig = {
    entityType: 'experience',
    title: 'New experience',
    description: '',
    entityName: 'experience',
    entityNamePlural: 'experiences',
    basePath: '/catalogo/experiencias',
    submitLabel: 'Create',
    savingLabel: 'Creating',
    successToastTitle: 'OK',
    successToastMessage: 'created',
    errorToastTitle: 'Error',
    errorMessage: 'Failed'
};

beforeEach(() => {
    geocodeForward.mockReset().mockResolvedValue(null);
    Object.defineProperty(window, 'IntersectionObserver', {
        writable: true,
        configurable: true,
        value: MockIntersectionObserver
    });
});

describe('EntityCreatePageBase — map search (HOS-806)', () => {
    it('searches the typed street in the destination picked on the create form', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <QueryClientProvider client={new QueryClient()}>
                <EntityCreatePageBase
                    config={pageConfig}
                    createConsolidatedConfig={createConfig as never}
                    createMutation={{ mutateAsync: vi.fn(), isPending: false }}
                    onNavigate={vi.fn()}
                />
            </QueryClientProvider>
        );

        await user.type(
            await screen.findByPlaceholderText(
                'admin-entities.fields.listingAddress.street.placeholder'
            ),
            'Mitre'
        );
        await user.click(screen.getByRole('combobox'));
        await user.click(await screen.findByText('Colón'));

        const locate = screen.getByRole('button', {
            name: /admin-entities.fields.coordinates.geocodingForwardLabel/
        });
        await waitFor(() => expect(locate).toBeEnabled());
        await user.click(locate);

        await waitFor(() =>
            expect(geocodeForward).toHaveBeenCalledWith(
                expect.objectContaining({ street: 'Mitre', city: 'Colón' })
            )
        );
    });
});
