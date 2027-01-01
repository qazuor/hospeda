import type { EntityRef } from '@repo/schemas';
import { EntityRefText } from '@/components/entity-ref/EntityRef';
import { useTranslations } from '@/hooks/use-translations';

/** Who an act on a permanent grant is about and with which plans, by name (HOS-4576). */
export interface PermanentGrantSubjectValue {
    readonly beneficiary: EntityRef;
    readonly plans: readonly EntityRef[];
}

/**
 * The person and the plans of an act, as plain words: confirmations and results repeat them.
 *
 * @param props - The references the preview of the act answered.
 */
export function PermanentGrantSubject({ beneficiary, plans }: PermanentGrantSubjectValue) {
    const { t } = useTranslations();
    return (
        <div data-testid="permanent-grant-subject">
            <p>
                {t('admin-billing.permanentGrants.beneficiary')}:{' '}
                <EntityRefText entity={beneficiary} />
            </p>
            {plans.map((plan) => (
                <p key={plan.id}>
                    {t('admin-billing.permanentGrants.plan')}: <EntityRefText entity={plan} />
                </p>
            ))}
        </div>
    );
}
