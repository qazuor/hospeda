/**
 * HOS-3243: the admin «create promotion» dialog had no owner field and posted
 * `ownerId: ""`, which the API rejects with a 400.
 */
import { OwnerPromotionCreateInputSchema } from '@repo/schemas';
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

    it('sends a body the admin create endpoint accepts', async () => {
        renderDialog();
        fireEvent.click(screen.getByRole('combobox', { name: /ownerLabel|Propietario/ }));
        fireEvent.click(await screen.findByRole('option', { name: OWNER.label }));
        const fill = (id: string, value: string) => {
            const input = document.getElementById(id);
            if (!input) throw new Error(`input ${id} not found`);
            fireEvent.change(input, { target: { value } });
        };
        fill('title', 'Summer');
        fill('discountValue', '10');
        fill('validFrom', '2027-01-01');
        fill('validUntil', '2027-02-01');

        submit();

        // `entityType` is what the create mutation adds on top (hooks.ts).
        const body = { entityType: 'accommodation', ...createMutate.mock.calls[0]?.[0] };
        const parsed = OwnerPromotionCreateInputSchema.safeParse(body);
        expect(parsed.error?.issues ?? []).toEqual([]);
        expect(parsed.success).toBe(true);
    });

    it('forgets the owner and its error once the dialog closes', async () => {
        const dialog = (open: boolean) => (
            <PromotionFormDialog
                open={open}
                onOpenChange={vi.fn()}
                promotion={null}
                mode="create"
            />
        );
        const { rerender } = render(dialog(true));
        fireEvent.click(screen.getByRole('combobox', { name: /ownerLabel|Propietario/ }));
        fireEvent.click(await screen.findByRole('option', { name: OWNER.label }));

        rerender(dialog(false));
        rerender(dialog(true));
        submit();

        expect(createMutate).not.toHaveBeenCalled();
        expect(screen.getByText(/ownerRequired|Elegí el propietario/)).toBeInTheDocument();

        rerender(dialog(false));
        rerender(dialog(true));

        expect(screen.queryByText(/ownerRequired|Elegí el propietario/)).not.toBeInTheDocument();
    });

    it('opens the owner list as a modal popover, so the dialog scroll lock allows it', async () => {
        renderDialog();
        const dialog = screen.getByRole('dialog');

        fireEvent.click(screen.getByRole('combobox', { name: /ownerLabel|Propietario/ }));
        await screen.findByRole('option', { name: OWNER.label });

        // A modal popover hides everything outside itself, the dialog included.
        expect(dialog).toHaveAttribute('aria-hidden', 'true');
    });
});

describe('PromotionFormDialog Cancel (HOS-3928)', () => {
    const cancel = () =>
        fireEvent.click(screen.getByRole('button', { name: /cancelButton|^Cancelar$/ }));

    it('closes an untouched dialog and asks before dropping a draft', () => {
        const onOpenChange = vi.fn();
        render(
            <PromotionFormDialog
                open
                onOpenChange={onOpenChange}
                promotion={null}
                mode="create"
            />
        );
        cancel();
        expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
        onOpenChange.mockClear();

        const title = document.getElementById('title');
        if (!title) throw new Error('title not found');
        fireEvent.change(title, { target: { value: 'Summer' } });
        cancel();
        expect(screen.getByRole('alertdialog')).toBeInTheDocument();
        expect(onOpenChange).not.toHaveBeenCalled();
    });
});
