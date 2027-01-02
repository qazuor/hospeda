import { EntityRef } from '@/components/entity-ref/EntityRef';
import { entityRefTitle } from '@/components/entity-ref/entity-ref-text';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { OwnerPromotion } from '@/features/owner-promotions/types';
import { useEntityRefs } from '@/hooks/use-entity-refs';
import { useTranslations } from '@/hooks/use-translations';

interface PromotionTargetFieldProps {
    /** Kind of listing the promotion applies to. */
    readonly entityType: OwnerPromotion['entityType'];
    /** Targeted listing; absent means all of the owner's accommodations. */
    readonly entityId: string | undefined;
}

const LABEL_KEYS = {
    accommodation: 'admin-billing.ownerPromotions.columns.accommodation',
    venue: 'admin-billing.ownerPromotions.form.targetVenue',
    experience: 'admin-billing.ownerPromotions.form.targetExperience'
} as const;

/**
 * Read-only display of the listing an existing promotion applies to.
 */
export function PromotionTargetField({ entityType, entityId }: PromotionTargetFieldProps) {
    const { t } = useTranslations();
    const target = entityId ? { type: entityType, id: entityId } : undefined;
    const { refFor, loadError } = useEntityRefs({ refs: target ? [target] : [] });
    const entity = target ? refFor(target) : undefined;
    const label = t(LABEL_KEYS[entityType]);

    if (!target) {
        // Only an accommodation promotion can legally have no target.
        return (
            <div className="grid gap-2">
                <Label htmlFor="promotionTarget">{label}</Label>
                <Input
                    id="promotionTarget"
                    readOnly
                    value={
                        entityType === 'accommodation'
                            ? t('admin-billing.ownerPromotions.form.allAccommodations')
                            : '—'
                    }
                />
            </div>
        );
    }

    if (loadError) {
        return (
            <div className="grid gap-2">
                <Label>{label}</Label>
                <EntityRef loadError={loadError} />
            </div>
        );
    }

    return (
        <div className="grid gap-2">
            <Label htmlFor="promotionTarget">{label}</Label>
            <Input
                id="promotionTarget"
                readOnly
                value={
                    entity
                        ? entityRefTitle({ entity, t })
                        : t('admin-billing.ownerPromotions.form.targetLoading')
                }
            />
        </div>
    );
}
