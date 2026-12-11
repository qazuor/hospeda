import { StatusPill } from '@/components/account/ui/StatusPill';
import { type AddonScopeType, describeAddonScope } from '@/lib/billing/addon-scope';
import { resolveMySubscriptionVerticalLabelKey } from '@/lib/billing/my-subscription-summary';
import type { createTranslations } from '@/lib/i18n';
import styles from './AddonScopeBadge.module.css';

type Translate = ReturnType<typeof createTranslations>['t'];

/** Props of {@link AddonScopeBadge}. */
export interface AddonScopeBadgeProps {
    /** What the add-on attaches to. */
    readonly scopeType: AddonScopeType;
    /** The verticals it applies to. */
    readonly verticals: readonly string[];
    /** Every vertical the store sells add-ons for; decides when «all verticals» is said. */
    readonly allVerticals: readonly string[];
    /** Translator. */
    readonly t: Translate;
}

/**
 * The scope badge of an add-on (HOS-2988): which vertical(s) it applies to and how it attaches
 * (per listing, per subscription, per account). Always words, never color alone. Shared by the
 * store cards and the active add-ons list so both say the same thing.
 *
 * @param props - See {@link AddonScopeBadgeProps}.
 * @returns Up to two pills; the «applies to» pill is left out when no vertical is known.
 */
export function AddonScopeBadge({ scopeType, verticals, allVerticals, t }: AddonScopeBadgeProps) {
    const { how, appliesTo } = describeAddonScope({ scopeType, verticals, allVerticals });
    const appliesText =
        appliesTo.kind === 'all'
            ? t('billing.addonPurchase.appliesTo.all')
            : appliesTo.verticals
                  .map((vertical) => t(resolveMySubscriptionVerticalLabelKey({ vertical })))
                  .join(' · ');
    return (
        <span
            className={styles.root}
            data-testid="addon-scope-badge"
        >
            {appliesText && (
                <StatusPill
                    tone="info"
                    className={styles.pill}
                >
                    <span data-testid="addon-scope-applies">{appliesText}</span>
                </StatusPill>
            )}
            <StatusPill
                tone="neutral"
                className={styles.pill}
            >
                <span data-testid="addon-scope-how">{t(`billing.addonPurchase.scope.${how}`)}</span>
            </StatusPill>
        </span>
    );
}
