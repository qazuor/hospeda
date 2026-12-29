/**
 * The experience create page, with its real form config and API schema.
 *
 * HOS-3241: it must send explicit pricing fields. HOS-3895: validation runs on
 * that body, not on the raw form values, which omit an untouched price.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntityFormSectionProps } from '@/components/entity-form/EntityFormSection';
import { Route } from '@/routes/_authed/catalogo/experiencias/new';

const { mutateAsync, navigate, draft } = vi.hoisted(() => ({
    mutateAsync: vi.fn(),
    navigate: vi.fn(),
    draft: { values: {} as Record<string, unknown> }
}));

vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    createFileRoute: () => (options: unknown) => ({ options }),
    useNavigate: () => navigate,
    useBlocker: () => ({ status: 'idle' })
}));
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@/features/experience', async () => ({
    ...(await import('@/features/experience/config/experience-consolidated.config')),
    useCreateExperienceMutation: () => ({ mutateAsync, isPending: false })
}));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => [] }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
// The field renderers are not under test: each section offers a button that types the draft.
vi.mock('@/components/entity-form', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/components/entity-form')>()),
    EntityFormSection: ({ config, onFieldChange }: EntityFormSectionProps) => (
        <button
            type="button"
            onClick={() => {
                for (const { id } of config.fields) {
                    if (id in draft.values) onFieldChange(id, draft.values[id]);
                }
            }}
        >
            type draft
        </button>
    )
}));

const ID = '11111111-1111-4111-8111-111111111111';
const TEXT = 'Texto de prueba suficientemente largo para pasar los límites mínimos.';
const EXPERIENCE = {
    name: 'Paseo en lancha',
    summary: TEXT,
    description: TEXT,
    destinationId: ID,
    ownerId: ID,
    type: 'BOAT_TRIP'
};

function create(values: Record<string, unknown>) {
    draft.values = values;
    const Page = (Route as unknown as { options: { component: ComponentType } }).options.component;
    render(<Page />);
    for (const button of screen.getAllByRole('button', { name: 'type draft' })) {
        fireEvent.click(button);
    }
    fireEvent.click(screen.getByRole('button', { name: 'Crear entidad' }));
}

describe('/catalogo/experiencias/new', () => {
    beforeEach(() => {
        mutateAsync.mockReset().mockResolvedValue({ id: 'new-id' });
        navigate.mockReset();
        vi.stubGlobal(
            'IntersectionObserver',
            class {
                observe = vi.fn();
                disconnect = vi.fn();
            }
        );
    });

    it('creates a price-on-request experience with the price untouched', async () => {
        create({ ...EXPERIENCE, isPriceOnRequest: true });

        await waitFor(() =>
            expect(navigate).toHaveBeenCalledWith({ to: '/catalogo/experiencias/new-id' })
        );
        expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
            ...EXPERIENCE,
            isPriceOnRequest: true,
            priceFrom: null,
            priceUnit: null
        });
    });

    it('asks for price and unit, without calling the API, when it is not on request', async () => {
        create(EXPERIENCE);

        const summary = await screen.findByTestId('form-error-summary');
        expect(within(summary).getAllByRole('listitem')).toHaveLength(2);
        expect(summary).toHaveFocus();
        expect(mutateAsync).not.toHaveBeenCalled();
    });
});
