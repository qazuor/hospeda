/**
 * HOS-3902 (F1.28, AC-F1-5.8): support saves a field it may not write on
 * somebody else's experience. The API answers 403, and the page has to say why
 * and keep what was typed.
 *
 * Runs the real `useExperiencePage` hook, the real experience form config and
 * the real Spanish catalog; only the network and the router are doubled.
 */
import { PermissionEnum } from '@repo/schemas';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { addToastMock, fetchApiMock, navigateMock } = vi.hoisted(() => ({
    addToastMock: vi.fn(),
    fetchApiMock: vi.fn(),
    navigateMock: vi.fn()
}));

vi.mock('@/components/shared/UnsavedChangesGuard', () => ({ UnsavedChangesGuard: () => null }));

vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useNavigate: () => navigateMock
}));

vi.mock('@/components/ui/ToastProvider', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useToast: () => ({ addToast: addToastMock })
}));

vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => [
        PermissionEnum.EXPERIENCE_VIEW_ALL,
        PermissionEnum.EXPERIENCE_EDIT_ALL
    ]
}));

vi.mock('@/features/billing/use-effective-set', () => ({
    useEffectiveSet: () => ({ has: () => true, isLoading: false })
}));

vi.mock('@/lib/api/client', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    fetchApi: fetchApiMock
}));

import { ENTITY_EDIT_FORM_ID } from '@/components/entity-header/EntityPageHeader';
import { EntityEditContent } from '@/components/entity-pages/EntityEditContent';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { useExperiencePage } from '@/features/experience/hooks/useExperiencePage';
import { ApiError } from '@/lib/errors';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { expectNoUnhandledRejection } from '../../helpers/unhandled-rejection';

const EXPERIENCE_ID = '00000000-0000-4000-8000-000000003902';
const API_MESSAGE = 'Action 15 edits content only; not allowed: slug';

const experience = {
    id: EXPERIENCE_ID,
    name: 'Paseo en kayak',
    slug: 'paseo-en-kayak',
    summary: 'Un paseo guiado por el río.',
    description: 'Un paseo guiado por el río, con equipo incluido.',
    type: 'EXCURSION',
    destinationId: '00000000-0000-4000-8000-000000003244',
    ownerId: '00000000-0000-4000-8000-000000001493',
    additionalDestinations: []
};

/** The edit route without its guards and tabs. */
function EditPage() {
    const entityData = useExperiencePage(EXPERIENCE_ID);
    return (
        <EntityPageBase
            entityType="experience"
            entityId={EXPERIENCE_ID}
            initialMode="edit"
            entityData={entityData}
        >
            <EntityEditContent
                entityType="experience"
                flat
            />
        </EntityPageBase>
    );
}

const saveCalls = () =>
    fetchApiMock.mock.calls
        .map(([request]) => request as { method?: string; body?: unknown })
        .filter(({ method }) => method === 'PUT');

beforeEach(() => {
    vi.clearAllMocks();
    fetchApiMock.mockImplementation(async ({ path, method }: { path: string; method?: string }) => {
        if (method === 'PUT') {
            throw new ApiError(API_MESSAGE, {
                status: 403,
                body: { success: false, error: { code: 'FORBIDDEN', message: API_MESSAGE } }
            });
        }
        if (path === `/api/v1/admin/experiences/${EXPERIENCE_ID}`) {
            return { data: { success: true, data: experience }, status: 200 };
        }
        return { data: { success: true, data: [] }, status: 200 };
    });
});

describe('experience edit — a refused support save (AC-F1-5.8)', () => {
    it('shows the reason in Spanish and keeps what was typed', async () => {
        // Arrange
        renderWithProviders(<EditPage />);
        const slug = (await screen.findByDisplayValue('paseo-en-kayak')) as HTMLInputElement;
        fireEvent.change(slug, { target: { value: 'otro-paseo' } });

        // Act
        await act(async () => {
            fireEvent.submit(document.getElementById(ENTITY_EDIT_FORM_ID) as HTMLFormElement);
        });

        // Assert: the request went out and its refusal is explained...
        await waitFor(() => expect(saveCalls()).toHaveLength(1));
        expect(saveCalls()[0]?.body).toEqual({ slug: 'otro-paseo' });
        await waitFor(() =>
            expect(addToastMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'Error al guardar',
                    message: expect.stringContaining('No se guardó: no tenés permiso'),
                    variant: 'error'
                })
            )
        );
        // ...naming the destinations among what support may edit (HOS-3244)...
        expect(addToastMock.mock.calls[0]?.[0].message).toContain('destinos');
        // ...never as the raw API text, and nothing typed is lost.
        expect(JSON.stringify(addToastMock.mock.calls)).not.toContain(API_MESSAGE);
        expect(screen.getByDisplayValue('otro-paseo')).toBeInTheDocument();
        expect(navigateMock).not.toHaveBeenCalled();
    });

    it('shows the reason also when the save comes from Ctrl+S (HOS-3916)', async () => {
        renderWithProviders(<EditPage />);
        const slug = (await screen.findByDisplayValue('paseo-en-kayak')) as HTMLInputElement;
        fireEvent.change(slug, { target: { value: 'otro-paseo' } });

        await expectNoUnhandledRejection(async () => {
            fireEvent.keyDown(document, { key: 's', ctrlKey: true });
            await waitFor(() => expect(saveCalls()).toHaveLength(1));
            await waitFor(() => expect(addToastMock).toHaveBeenCalledTimes(1));
        });

        expect(addToastMock.mock.calls[0]?.[0]).toMatchObject({
            message: expect.stringContaining('No se guardó: no tenés permiso'),
            variant: 'error'
        });
    });
});
