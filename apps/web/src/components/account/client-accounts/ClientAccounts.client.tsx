/**
 * @file ClientAccounts.client.tsx
 * @description Island of «Mi cuenta → Cuentas de clientes» (HOS-354 §8). The page decides
 * by permission which of the two parts to show; the API enforces it again.
 *
 * Hydration: `client:load`, it is the whole page.
 */

import type { SupportedLocale } from '@/lib/i18n';
import styles from './ClientAccounts.module.css';
import { CreatedAccounts } from './CreatedAccounts';
import { ManagedAccesses } from './ManagedAccesses';
import { MyAccesses } from './MyAccesses';

/** Props of {@link ClientAccounts}. */
export interface ClientAccountsProps {
    readonly locale: SupportedLocale;
    /** The person holds `ACCOUNT_ACT_AS`: they enter accounts they were given. */
    readonly canOperate: boolean;
    /** The person holds `ACCOUNT_ACT_AS_MANAGE`: they enter any account and decide accesses. */
    readonly canManage: boolean;
    /** The person holds `ACCOUNT_ACT_AS_CREATE`: they create accounts for customers. */
    readonly canCreate: boolean;
}

/**
 * The accounts page.
 *
 * @example
 * ```astro
 * <ClientAccounts client:load locale={locale} canOperate canManage={false} canCreate />
 * ```
 */
export function ClientAccounts({ locale, canOperate, canManage, canCreate }: ClientAccountsProps) {
    return (
        <div className={styles.stack}>
            {canOperate && !canManage && <MyAccesses locale={locale} />}
            {/* Pending requests ask for action, so the managing part goes first. */}
            {canManage && <ManagedAccesses locale={locale} />}
            {canCreate && canOperate && <CreatedAccounts locale={locale} />}
        </div>
    );
}
