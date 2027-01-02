/**
 * HOS-3247: the edit dialog is mounted before a row is picked, so it opened
 * blank. It must show the promotion's data, and an untouched save must not
 * write anything.
 */
import { LifecycleStatusEnum, OwnerPromotionDiscountTypeEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PromotionFormDialog } from '@/features/owner-promotions/components/PromotionFormDialog';
import type { OwnerPromotion } from '@/features/owner-promotions/types';

const { updateMutate, fetchApi } = vi.hoisted(() => ({
    updateMutate: vi.fn(),
    fetchApi: vi.fn()
}));

vi.mock('@/features/owner-promotions/hooks', () => ({
    useCreateOwnerPromotionMutation: () => ({ mutate: vi.fn() }),
    useUpdateOwnerPromotionMutation: () => ({ mutate: updateMutate })
}));
vi.mock('@/components/ui/ToastProvider', () => ({
    useToast: () => ({ addToast: vi.fn() })
}));
vi.mock('@/lib/api/client', () => ({ fetchApi }));

const PROMOTION: OwnerPromotion = {
    id: '22222222-2222-4222-8222-222222222222',
    slug: 'summer',
    ownerId: '11111111-1111-4111-8111-111111111111',
    entityType: 'accommodation',
    entityId: '33333333-3333-4333-8333-333333333333',
    title: 'Summer',
    description: null,
    discountType: OwnerPromotionDiscountTypeEnum.FIXED,
    discountValue: 500,
    minNights: null,
    validFrom: '2026-12-01T00:00:00.000Z',
    validUntil: '2027-03-31T23:59:59.000Z',
    maxRedemptions: null,
    currentRedemptions: 0,
    lifecycleState: LifecycleStatusEnum.DRAFT,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z'
};

const onOpenChange = vi.fn();

const dialog = (open: boolean, promotion: OwnerPromotion | null) => (
    <PromotionFormDialog
        open={open}
        onOpenChange={onOpenChange}
        promotion={promotion}
        mode="edit"
    />
);

/** Mounts closed and empty, then opens on a row, as the list page does. */
const openOnRow = (promotion: OwnerPromotion = PROMOTION) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(dialog(false, null), {
        wrapper: ({ children }) => (
            <QueryClientProvider client={client}>{children}</QueryClientProvider>
        )
    });
    view.rerender(dialog(true, promotion));
    return view;
};

const field = (id: string) => document.getElementById(id) as HTMLInputElement;

const submit = () => {
    const form = document.querySelector('form');
    if (!form) throw new Error('form not found');
    fireEvent.submit(form);
};

describe('PromotionFormDialog edit (HOS-3247)', () => {
    beforeEach(() => {
        updateMutate.mockReset();
        onOpenChange.mockReset();
        fetchApi.mockReset();
        fetchApi.mockResolvedValue({
            data: {
                refs: [
                    {
                        type: 'accommodation',
                        id: PROMOTION.entityId,
                        status: 'ok',
                        name: 'Cabaña del Río',
                        context: []
                    }
                ]
            }
        });
    });

    it('shows the data of the promotion being edited', async () => {
        openOnRow();

        expect(field('title').value).toBe('Summer');
        expect(field('discountType').value).toBe('fixed');
        expect(field('discountValue').value).toBe('500');
        expect(field('validFrom').value).toBe('2026-12-01');
        expect(field('validUntil').value).toBe('2027-03-31');
        expect(field('lifecycleState').value).toBe(LifecycleStatusEnum.DRAFT);
        expect(await screen.findByDisplayValue('Cabaña del Río')).toHaveAttribute('readonly');
    });

    it('keeps the label of the target when its name cannot be read', async () => {
        fetchApi.mockRejectedValue(new Error('down'));

        openOnRow();

        expect(await screen.findByRole('button', { name: /reintentar|retry/i })).toBeVisible();
        expect(screen.getByText(/columns\.accommodation|^Alojamiento$/)).toBeInTheDocument();
    });

    it('writes nothing when saved without changes', () => {
        openOnRow();

        submit();

        expect(updateMutate).not.toHaveBeenCalled();
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('sends only what changed', () => {
        openOnRow();
        fireEvent.change(field('title'), { target: { value: 'Autumn' } });

        submit();

        expect(updateMutate.mock.calls[0]?.[0]).toEqual({ id: PROMOTION.id, title: 'Autumn' });
    });

    it('drops discarded edits when reopened', () => {
        const view = openOnRow();
        fireEvent.change(field('title'), { target: { value: 'Autumn' } });

        view.rerender(dialog(false, PROMOTION));
        view.rerender(dialog(true, PROMOTION));

        expect(field('title').value).toBe('Summer');
    });

    it('removes the end date with null when the input is cleared', () => {
        openOnRow();
        fireEvent.change(field('validUntil'), { target: { value: '' } });

        submit();

        expect(updateMutate.mock.calls[0]?.[0]).toEqual({ id: PROMOTION.id, validUntil: null });
    });

    it('loads a promotion without end date and writes nothing on save', () => {
        openOnRow({ ...PROMOTION, validUntil: null });

        expect(field('title').value).toBe('Summer');
        expect(field('validUntil').value).toBe('');
        expect(field('validUntil').required).toBe(false);

        submit();

        expect(updateMutate).not.toHaveBeenCalled();
    });

    it('shows a paused promotion as inactive', () => {
        openOnRow({ ...PROMOTION, lifecycleState: LifecycleStatusEnum.INACTIVE });

        expect(field('lifecycleState').value).toBe(LifecycleStatusEnum.INACTIVE);
    });
});
