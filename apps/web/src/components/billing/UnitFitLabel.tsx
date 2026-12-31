import { AlertCircleIcon, CheckCircleIcon } from '@repo/icons';
import type { UnitFitCopy } from '@/lib/billing/unit-fit';
import styles from './UnitFitLabel.module.css';

/**
 * Says on a plan card whether the plan is enough for the units the owner loaded (HOS-55). The
 * words carry the meaning; the icon and the color only help.
 *
 * @param props.copy - The words of `buildUnitFitCopy`. `null` draws nothing
 * @param props.showDetails - Also says what happens with the units, where choosing the plan
 *   leaves the page and there is no later step to say it
 */
export function UnitFitLabel({
    copy,
    showDetails = false
}: {
    readonly copy: UnitFitCopy | null;
    readonly showDetails?: boolean;
}) {
    if (!copy) return null;
    const Icon = copy.fits ? CheckCircleIcon : AlertCircleIcon;
    return (
        <div
            className={styles.root}
            data-testid="unit-fit"
            data-fits={copy.fits}
        >
            <p className={styles.label}>
                <Icon
                    size="sm"
                    aria-hidden="true"
                />
                <span data-testid="unit-fit-label">{copy.label}</span>
            </p>
            {showDetails &&
                copy.details.map((detail) => (
                    <p
                        key={detail}
                        className={styles.detail}
                        data-testid="unit-fit-detail"
                    >
                        {detail}
                    </p>
                ))}
        </div>
    );
}
