/**
 * Promotion Form Dialog (Create/Edit)
 *
 * Modal dialog for creating or editing owner promotions.
 */

import {
    ACCOMMODATION_PROMOTION_DISCOUNT_TYPES,
    LifecycleStatusEnum,
    type OwnerPromotionDiscountTypeEnum,
    VENUE_PROMOTION_DISCOUNT_TYPES
} from '@repo/schemas';
import { useEffect, useState } from 'react';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { UserSelectField } from '@/components/entity-form/fields/entity-selects/UserSelectField';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { PromotionTargetField } from '@/features/owner-promotions/components/PromotionTargetField';
import { DISCOUNT_TYPE_LABEL_KEYS } from '@/features/owner-promotions/discount-type-labels';
import {
    useCreateOwnerPromotionMutation,
    useUpdateOwnerPromotionMutation
} from '@/features/owner-promotions/hooks';
import {
    toPromotionFormValues,
    toPromotionUpdateInput
} from '@/features/owner-promotions/promotion-form-values';
import type { CreateOwnerPromotionInput, OwnerPromotion } from '@/features/owner-promotions/types';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';

interface PromotionFormDialogProps {
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
    readonly promotion: OwnerPromotion | null;
    readonly mode: 'create' | 'edit';
}

/**
 * Dialog for creating or editing an owner promotion
 */
export function PromotionFormDialog({
    open,
    onOpenChange,
    promotion,
    mode
}: PromotionFormDialogProps) {
    const { t } = useTranslations();
    const [formData, setFormData] = useState<CreateOwnerPromotionInput>(() =>
        toPromotionFormValues({ promotion })
    );

    const [ownerError, setOwnerError] = useState<string>();

    const createMutation = useCreateOwnerPromotionMutation();
    const updateMutation = useUpdateOwnerPromotionMutation();

    // The create mode only makes accommodation promotions (see hooks.ts).
    const discountTypes =
        promotion && promotion.entityType !== 'accommodation'
            ? VENUE_PROMOTION_DISCOUNT_TYPES
            : ACCOMMODATION_PROMOTION_DISCOUNT_TYPES;

    // Both dialogs stay mounted. Reset only on actual close or a different row.
    useEffect(() => {
        if (!open) setOwnerError(undefined);
        setFormData(toPromotionFormValues({ promotion }));
    }, [open, promotion]);

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () =>
            JSON.stringify(formData) !== JSON.stringify(toPromotionFormValues({ promotion })),
        onOpenChange
    });

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();

        if (mode === 'create') {
            // HOS-3243: the admin names the owner; an empty id is a 400 at the API.
            if (!formData.ownerId) {
                setOwnerError(t('admin-billing.ownerPromotions.form.ownerRequired'));
                return;
            }

            createMutation.mutate(formData, {
                onSuccess: () => {
                    onOpenChange(false);
                }
            });
        } else if (promotion) {
            const update = toPromotionUpdateInput({ promotion, values: formData });
            if (!update) {
                handleOpenChange(false);
                return;
            }

            updateMutation.mutate(update, {
                onSuccess: () => {
                    onOpenChange(false);
                }
            });
        }
    };

    return (
        <Dialog
            open={open}
            onOpenChange={handleOpenChange}
        >
            <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>
                        {mode === 'create'
                            ? t('admin-billing.ownerPromotions.form.createTitle')
                            : t('admin-billing.ownerPromotions.form.editTitle')}
                    </DialogTitle>
                    <DialogDescription>
                        {mode === 'create'
                            ? t('admin-billing.ownerPromotions.form.createDescription')
                            : t('admin-billing.ownerPromotions.form.editDescription')}
                    </DialogDescription>
                </DialogHeader>

                <form onSubmit={handleSubmit}>
                    <div className="grid gap-4">
                        {/* The owner is fixed once the promotion exists. */}
                        {mode === 'create' && (
                            <UserSelectField
                                config={{
                                    id: 'ownerId',
                                    type: FieldTypeEnum.USER_SELECT,
                                    required: true,
                                    label: t('admin-billing.ownerPromotions.form.ownerLabel'),
                                    placeholder: t(
                                        'admin-billing.ownerPromotions.form.ownerPlaceholder'
                                    )
                                }}
                                value={formData.ownerId}
                                error={ownerError}
                                modalPopover
                                onChange={(value) => {
                                    setOwnerError(undefined);
                                    setFormData((prev) => ({
                                        ...prev,
                                        ownerId: typeof value === 'string' ? value : ''
                                    }));
                                }}
                            />
                        )}

                        {mode === 'edit' && promotion && (
                            <PromotionTargetField
                                entityType={promotion.entityType}
                                entityId={promotion.entityId ?? undefined}
                            />
                        )}

                        <div className="grid gap-2">
                            <Label htmlFor="title">
                                {t('admin-billing.ownerPromotions.form.titleLabel')}
                            </Label>
                            <Input
                                id="title"
                                value={formData.title}
                                onChange={(e) =>
                                    setFormData((prev) => ({ ...prev, title: e.target.value }))
                                }
                                required
                                placeholder={t(
                                    'admin-billing.ownerPromotions.form.titlePlaceholder'
                                )}
                            />
                        </div>

                        <div className="grid gap-2">
                            <Label htmlFor="description">
                                {t('admin-billing.ownerPromotions.form.descriptionLabel')}
                            </Label>
                            <Textarea
                                id="description"
                                value={formData.description}
                                onChange={(e) =>
                                    setFormData((prev) => ({
                                        ...prev,
                                        description: e.target.value
                                    }))
                                }
                                rows={3}
                                placeholder={t(
                                    'admin-billing.ownerPromotions.form.descriptionPlaceholder'
                                )}
                            />
                        </div>

                        <div className="grid gap-2 md:grid-cols-2">
                            <div>
                                <Label htmlFor="discountType">
                                    {t('admin-billing.ownerPromotions.form.discountTypeLabel')}
                                </Label>
                                <select
                                    id="discountType"
                                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                    value={formData.discountType}
                                    onChange={(e) =>
                                        setFormData((prev) => ({
                                            ...prev,
                                            discountType: e.target
                                                .value as OwnerPromotionDiscountTypeEnum
                                        }))
                                    }
                                >
                                    {discountTypes.map((discountType) => (
                                        <option
                                            key={discountType}
                                            value={discountType}
                                        >
                                            {t(DISCOUNT_TYPE_LABEL_KEYS[discountType])}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div>
                                <Label htmlFor="discountValue">
                                    {t('admin-billing.ownerPromotions.form.valueLabel')}
                                </Label>
                                <Input
                                    id="discountValue"
                                    type="number"
                                    value={formData.discountValue}
                                    onChange={(e) =>
                                        setFormData((prev) => ({
                                            ...prev,
                                            discountValue: Number(e.target.value)
                                        }))
                                    }
                                    required
                                />
                            </div>
                        </div>

                        <div className="grid gap-2 md:grid-cols-2">
                            <div>
                                <Label htmlFor="validFrom">
                                    {t('admin-billing.ownerPromotions.form.validFromLabel')}
                                </Label>
                                <Input
                                    id="validFrom"
                                    type="date"
                                    value={formData.validFrom}
                                    onChange={(e) =>
                                        setFormData((prev) => ({
                                            ...prev,
                                            validFrom: e.target.value
                                        }))
                                    }
                                    required
                                />
                            </div>

                            <div>
                                <Label htmlFor="validUntil">
                                    {t('admin-billing.ownerPromotions.form.validUntilLabel')}
                                </Label>
                                <Input
                                    id="validUntil"
                                    type="date"
                                    value={formData.validUntil}
                                    onChange={(e) =>
                                        setFormData((prev) => ({
                                            ...prev,
                                            validUntil: e.target.value
                                        }))
                                    }
                                    // An existing promotion may have no end date.
                                    required={mode === 'create'}
                                />
                            </div>
                        </div>

                        <div className="grid gap-2">
                            <Label htmlFor="lifecycleState">
                                {t('admin-billing.ownerPromotions.form.lifecycleStateLabel')}
                            </Label>
                            <select
                                id="lifecycleState"
                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                value={formData.lifecycleState}
                                onChange={(e) =>
                                    setFormData((prev) => ({
                                        ...prev,
                                        lifecycleState: e.target.value as LifecycleStatusEnum
                                    }))
                                }
                            >
                                <option value={LifecycleStatusEnum.DRAFT}>
                                    {t('admin-billing.ownerPromotions.statusDraft')}
                                </option>
                                <option value={LifecycleStatusEnum.ACTIVE}>
                                    {t('admin-billing.ownerPromotions.statusActive')}
                                </option>
                                {/* Set by the system (HOS-2589), so only offered when the row has it. */}
                                {promotion?.lifecycleState === LifecycleStatusEnum.INACTIVE && (
                                    <option value={LifecycleStatusEnum.INACTIVE}>
                                        {t('admin-entities.states.lifecycle.inactive')}
                                    </option>
                                )}
                                <option value={LifecycleStatusEnum.ARCHIVED}>
                                    {t('admin-billing.ownerPromotions.statusArchived')}
                                </option>
                            </select>
                        </div>
                    </div>

                    <DialogFooter className="mt-6">
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleOpenChange(false)}
                        >
                            {t('admin-billing.ownerPromotions.form.cancelButton')}
                        </Button>
                        <Button type="submit">
                            {mode === 'create'
                                ? t('admin-billing.ownerPromotions.form.createSubmit')
                                : t('admin-billing.ownerPromotions.form.editSubmit')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
