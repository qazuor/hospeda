/**
 * @file AccountTabBarBadge.client.tsx
 * @description The red pending counter on the Inicio tab (HOS-2756 section 6.4).
 * A tiny island: the bar itself is static markup. It reads the same pending
 * snapshot as the Menú through `usePendingItems`, and renders NOTHING unless the
 * total is above zero, so a failure or an empty list never shows a scary state.
 *
 * @module components/account/AccountTabBarBadge
 */

import { usePendingItems } from '@/hooks/use-pending-items';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './AccountTabBarBadge.module.css';

/** Largest count the badge prints; anything above reads «99+». */
const BADGE_CAP = 99;

/** Props of {@link AccountTabBarBadge}. */
export interface AccountTabBarBadgeProps {
    readonly locale: SupportedLocale;
}

/**
 * The counter badge.
 *
 * @param props - See {@link AccountTabBarBadgeProps}.
 * @returns The badge, or `null` when there is nothing pending.
 */
export function AccountTabBarBadge({ locale }: AccountTabBarBadgeProps) {
    const { tPlural } = createTranslations(locale);
    const { state } = usePendingItems();
    if (state.status !== 'ready' || state.total <= 0) return null;
    const text = state.total > BADGE_CAP ? `${BADGE_CAP}+` : String(state.total);
    return (
        <>
            <span
                className={styles.badge}
                aria-hidden="true"
                data-tab-badge=""
            >
                {text}
            </span>
            <span className={styles.srOnly}>
                {tPlural('account.pending.badgeLabel', state.total)}
            </span>
        </>
    );
}
