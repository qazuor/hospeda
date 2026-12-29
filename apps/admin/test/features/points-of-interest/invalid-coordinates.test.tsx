/**
 * A half-filled coordinate pair is refused in the panel, before any request (HOS-3904).
 *
 * Drives the real create and edit routes with the real catalog: the refusal must name the
 * field in the error summary, move the focus there and explain itself in the toast.
 */

import { LifecycleStatusEnum, PermissionEnum, PointOfInterestTypeEnum } from '@repo/schemas';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../helpers/render-with-providers';

const { addToast, fetchApi, auth } = vi.hoisted(() => ({
    addToast: vi.fn(),
    fetchApi: vi.fn(),
    auth: { permissions: [] as string[] }
}));

// The shared setup stubs this hook; the texts are what this file asserts.
vi.unmock('@/hooks/use-translations');

vi.mock('@/lib/api/client', () => ({ fetchApi }));

vi.mock('@/components/ui/ToastProvider', () => ({
    ToastProvider: ({ children }: { readonly children: ReactNode }) => children,
    useToast: () => ({ addToast })
}));

vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({
        user: { id: 'staff-1', roles: [], permissions: auth.permissions },
        isAuthenticated: true,
        isLoading: false
    })
}));

vi.mock('@/features/billing/use-effective-set', () => ({
    useEffectiveSet: () => ({ has: () => true, isLoading: false })
}));

// Leaflet does not load under jsdom.
vi.mock('@/components/entity-form/fields/CoordinatesMapView', () => ({
    CoordinatesMapView: () => null
}));

import { Route as EditRoute } from '@/routes/_authed/catalogo/puntos-de-interes/$id_.edit';
import { Route as CreateRoute } from '@/routes/_authed/catalogo/puntos-de-interes/new';

const POI_ID = '11111111-1111-4111-8111-111111111111';

const poi = {
    id: POI_ID,
    slug: 'plaza-ramirez',
    nameI18n: { es: 'Plaza Ramírez', en: 'Ramirez Square', pt: 'Praça Ramírez' },
    type: PointOfInterestTypeEnum.PLAZA,
    lifecycleState: LifecycleStatusEnum.ACTIVE,
    lat: -32.4825,
    long: -58.2372,
    keywords: []
};

const COORDINATES_TEXT = 'Completá la latitud y la longitud con números, o dejá las dos vacías.';
const TOAST_TEXT = 'La validación falló para 1 campo. Por favor, revisa los campos resaltados.';

const latitude = () => document.getElementById('field-coordinates-lat') as HTMLInputElement;

async function submitForm() {
    await act(async () => {
        fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    });
}

/** The refusal is explained, focused and reachable, and no write was attempted. */
async function expectCoordinatesRefusal() {
    await waitFor(() => expect(addToast).toHaveBeenCalledOnce());
    expect(addToast).toHaveBeenCalledWith(
        expect.objectContaining({ message: TOAST_TEXT, variant: 'error' })
    );
    expect(fetchApi.mock.calls.filter(([request]) => request.method !== undefined)).toEqual([]);

    const summary = screen.getByTestId('form-error-summary');
    expect(summary).toHaveTextContent(`Coordenadas: ${COORDINATES_TEXT}`);
    await waitFor(() => expect(summary).toHaveFocus());

    fireEvent.click(within(summary).getByTestId('go-to-field-coordinates'));
    await waitFor(() => expect(latitude()).toHaveFocus());
}

beforeAll(() => {
    vi.stubGlobal(
        'IntersectionObserver',
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
            takeRecords() {
                return [];
            }
        }
    );
});

beforeEach(() => {
    auth.permissions = Object.values(PermissionEnum);
    fetchApi.mockResolvedValue({ data: { success: true, data: poi } });
});

describe('point of interest with only one coordinate', () => {
    it('is refused on create with the summary focused and a clear toast', async () => {
        const Page = CreateRoute.options.component as ComponentType;
        renderWithProviders(<Page />);
        await waitFor(() => expect(latitude()).not.toBeNull());
        fireEvent.change(latitude(), { target: { value: '-32.4825' } });

        await submitForm();

        await expectCoordinatesRefusal();
    });

    it('is refused on edit with the summary focused and a clear toast', async () => {
        vi.spyOn(EditRoute, 'useParams').mockReturnValue({ id: POI_ID } as never);
        const Page = EditRoute.options.component as ComponentType;
        renderWithProviders(<Page />);
        await waitFor(() => expect(latitude()?.value).toBe('-32.4825'));
        fireEvent.change(latitude(), { target: { value: '' } });

        await submitForm();

        await expectCoordinatesRefusal();
    });
});
