/**
 * HOS-3243: the admin «create promotion» dialog had no owner field and posted
 * `ownerId: ""`, which the API rejects with a 400.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PromotionFormDialog } from '@/features/owner-promotions/components/PromotionFormDialog';

const { createMutate, fetchApi } = vi.hoisted(() => ({
    createMutate: vi.fn(),
    fetchApi: vi.fn()
}));

vi.mock('@/features/owner-promotions/hooks', () => ({
    useCreateOwnerPromotionMutation: () => ({ mutate: createMutate }),
    useUpdateOwnerPromotionMutation: () => ({ mutate: vi.fn() })
}));
vi.mock('@/components/ui/ToastProvider', () => ({
    useToast: () => ({ addToast: vi.fn() })
}));
vi.mock('@/lib/api/client', () => ({ fetchApi }));

const OWNER = { id: '11111111-1111-4111-8111-111111111111', label: 'Ana Pérez', slug: 'ana' };

const renderDialog = () =>
    render(
        <PromotionFormDialog
            open
            onOpenChange={vi.fn()}
            promotion={null}
            mode="create"
        />
    );

const submit = () => {
    const form = document.querySelector('form');
    if (!form) throw new Error('form not found');
    fireEvent.submit(form);
};

describe('PromotionFormDialog owner (HOS-3243)', () => {
    beforeEach(() => {
        createMutate.mockReset();
        fetchApi.mockReset();
        fetchApi.mockResolvedValue({ data: { data: { items: [OWNER] } } });
    });

    it('does not send a create without an owner and says why', () => {
        renderDialog();

        submit();

        expect(createMutate).not.toHaveBeenCalled();
        expect(screen.getByText(/ownerRequired|Elegí el propietario/)).toBeInTheDocument();
    });

    it('sends the owner picked in the combobox', async () => {
        renderDialog();

        fireEvent.click(screen.getByRole('combobox', { name: /ownerLabel|Propietario/ }));
        fireEvent.click(await screen.findByRole('option', { name: OWNER.label }));
        await waitFor(() =>
            expect(
                screen.getByRole('combobox', { name: /ownerLabel|Propietario/ })
            ).toHaveTextContent(OWNER.label)
        );
        submit();

        expect(createMutate).toHaveBeenCalledTimes(1);
        expect(createMutate.mock.calls[0]?.[0]).toMatchObject({ ownerId: OWNER.id });
    });
});
