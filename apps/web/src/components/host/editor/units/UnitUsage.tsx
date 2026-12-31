/**
 * @file UnitUsage.tsx
 * @description How many units the owner publishes against the maximum of the plan (HOS-55).
 */

import { LimitKeyEnum, type OwnerUnitUsage } from '@repo/schemas';
import { CompletenessMeter } from '@/components/account/ui/CompletenessMeter';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './UnitGroupList.module.css';
import type { PlanUse } from './unit-group-status';
import type { UnitWords } from './unit-words';

const ROOT = 'accommodation-units.editor.usage';

/** Props of {@link UnitUsage}. */
export interface UnitUsageProps {
    readonly locale: SupportedLocale;
    readonly usage: OwnerUnitUsage;
    /** What part of the count is of this listing. */
    readonly planUse: PlanUse;
    readonly gender: UnitWords['gender'];
    /** The owner is in the free trial, which has no maximum. */
    readonly isTrial: boolean;
}

/**
 * The use of the plan. The bar shows only when there is a maximum: a `0` means the plan does not
 * include units or could not be read, so nothing is said about it.
 *
 * @param props - See {@link UnitUsageProps}.
 */
export function UnitUsage({ locale, usage, planUse, gender, isTrial }: UnitUsageProps) {
    const { t, tPlural } = createTranslations(locale);
    const { published, max, limitKey } = usage;
    const family = limitKey === LimitKeyEnum.MAX_HOTEL_ROOMS ? 'HOTEL' : 'COMPLEX';
    return (
        <div className={styles.usage}>
            {max ? (
                <CompletenessMeter
                    locale={locale}
                    done={published}
                    total={max}
                    missing={[]}
                    copy={{
                        title: t(`${ROOT}.title`),
                        summary: tPlural(`${ROOT}.capped.${gender}`, published, { published, max })
                    }}
                />
            ) : (
                <p className={styles.usageCount}>
                    {tPlural(`${ROOT}.open.${gender}`, published, { published })}
                </p>
            )}
            {max === null && isTrial ? (
                <p className={styles.help}>{t(`${ROOT}.trial.${gender}`)}</p>
            ) : null}
            {planUse.inRepair > 0 ? (
                <p className={styles.help}>{tPlural(`${ROOT}.repairs`, planUse.inRepair)}</p>
            ) : null}
            {published === planUse.total ? null : (
                <p className={styles.help}>{t(`${ROOT}.scope.${family}`)}</p>
            )}
        </div>
    );
}
