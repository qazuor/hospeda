import { useEffect, useState } from 'react';
import { loadAccommodationsByIds } from '@/components/entity-form/fields/entity-selects/utils/accommodation-api.utils';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useTranslations } from '@/hooks/use-translations';

interface PromotionTargetFieldProps {
    /** Targeted accommodation; absent means all of the owner's accommodations. */
    readonly entityId: string | undefined;
}

/**
 * Read-only display of the accommodation an existing promotion applies to.
 */
export function PromotionTargetField({ entityId }: PromotionTargetFieldProps) {
    const { t } = useTranslations();
    const [name, setName] = useState<string>();

    useEffect(() => {
        let cancelled = false;
        setName(undefined);
        if (!entityId) return;
        loadAccommodationsByIds([entityId]).then((options) => {
            if (!cancelled) setName(options[0]?.label);
        });
        return () => {
            cancelled = true;
        };
    }, [entityId]);

    return (
        <div className="grid gap-2">
            <Label htmlFor="promotionTarget">
                {t('admin-billing.ownerPromotions.columns.accommodation')}
            </Label>
            <Input
                id="promotionTarget"
                readOnly
                value={
                    entityId
                        ? (name ?? entityId)
                        : t('admin-billing.ownerPromotions.form.allAccommodations')
                }
            />
        </div>
    );
}
