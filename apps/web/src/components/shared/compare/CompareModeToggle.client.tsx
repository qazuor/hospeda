import { ColumnIcon } from '@repo/icons';
import { type FC, useEffect, useRef, useState } from 'react';
import { PlanBadge } from '@/components/shared/ui/PlanBadge';
import { useCompareGuard } from '@/hooks/useCompareGuard';
import { cn } from '@/lib/cn';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { getCompareStore, useCompareMode } from '@/store/compare-store';
import {
    type CompareVertical,
    compareKey,
    DEFAULT_COMPARE_VERTICAL
} from '@/store/compare-verticals';
import styles from './CompareModeToggle.module.css';
import { CompareUpsellPopover } from './CompareUpsellPopover.client';
import { comparisonBenefit } from './comparison-benefit';

/** Props for the compare-mode toggle island. Catalog metadata is public. */
export interface CompareModeToggleProps {
    readonly locale?: SupportedLocale;
    /** Vertical whose compare mode the toggle drives (HOS-3128). Defaults to accommodation. */
    readonly vertical?: CompareVertical;
    readonly className?: string;
    readonly planName?: string | null;
    readonly planCapacity?: number;
}

/** Toggle compare mode for entitled visitors, or explain the benefit before any selection. */
export const CompareModeToggle: FC<CompareModeToggleProps> = ({
    locale = 'es',
    vertical = DEFAULT_COMPARE_VERTICAL,
    className,
    planName = null,
    planCapacity
}) => {
    const k = (key: string): string => compareKey({ vertical, key });
    const store = getCompareStore(vertical);
    const { t, tPlural } = createTranslations(locale);
    const mode = useCompareMode(vertical);
    const { canCompare, isLoading } = useCompareGuard(vertical);
    const [isUpsellPopoverOpen, setIsUpsellPopoverOpen] = useState(false);
    const buttonRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        store.loadCompareModeFromStorage();
    }, [store]);

    const active = mode;
    const gated = !active && !canCompare;
    const toggleLabel = t(k('mode.toggleLabel'), 'Comparar alojamientos');
    const activeLabel = t(k('mode.activeLabel'), 'Salir de comparar');
    const activeHint = t(k('mode.bannerHint'), 'Elegí los alojamientos que querés comparar');
    const benefit = comparisonBenefit({ t, tPlural, planName, planCapacity, vertical });

    const handleClick = (): void => {
        if (active || (!isLoading && canCompare)) {
            setIsUpsellPopoverOpen(false);
            store.toggleMode();
            return;
        }
        if (isLoading) return;
        setIsUpsellPopoverOpen((open) => !open);
    };

    return (
        <div className={styles.wrapper}>
            <button
                ref={buttonRef}
                type="button"
                aria-pressed={active}
                aria-busy={!active && isLoading}
                aria-haspopup={gated ? 'dialog' : undefined}
                aria-expanded={gated ? isUpsellPopoverOpen : undefined}
                data-active={active ? 'true' : undefined}
                className={cn(styles.toggle, className)}
                onClick={handleClick}
            >
                <ColumnIcon
                    size={20}
                    weight={active ? 'fill' : 'regular'}
                    aria-hidden="true"
                />
                <span className={styles.label}>{active ? activeLabel : toggleLabel}</span>
                <PlanBadge name={planName} />
            </button>
            {active && <span className={styles.hint}>{activeHint}</span>}

            {isUpsellPopoverOpen && gated && !isLoading && (
                <CompareUpsellPopover
                    anchorRef={buttonRef}
                    message={benefit}
                    ctaLabel={t(k('gate.upsellCta'), 'Ver planes')}
                    ctaHref={`/${locale}/${PRICING_PAGE_PATH_BY_AUDIENCE.tourist}/`}
                    onClose={() => setIsUpsellPopoverOpen(false)}
                    dialogLabel={t(k('upsell.title'), 'Comparación de alojamientos')}
                    closeLabel={t('common.auth.close', 'Cerrar')}
                    dismissLabel={t('common.vipGate.notNow', 'Ahora no')}
                />
            )}
        </div>
    );
};
