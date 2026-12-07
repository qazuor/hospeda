/**
 * @file SignOutRow.client.tsx
 * @description The full-width red «Cerrar sesión» row at the bottom of Mi perfil
 * (HOS-2756 section 6.4). A tiny island: it calls `signOutFromNavigation`, which
 * clears the client caches, ends the session and ALWAYS lands on `/{lang}/`.
 * The confirmation and the toast are a separate issue (NG-4).
 *
 * @module components/account/SignOutRow
 */

import { LogoutIcon } from '@repo/icons';
import { useState } from 'react';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { signOutFromNavigation } from '@/lib/navigation/sign-out';
import styles from './AccountHub.module.css';

/** Props of {@link SignOutRow}. */
export interface SignOutRowProps {
    readonly locale: SupportedLocale;
}

/**
 * The sign-out row.
 *
 * @param props - See {@link SignOutRowProps}.
 * @returns A full-width button.
 */
export function SignOutRow({ locale }: SignOutRowProps) {
    const { t } = createTranslations(locale);
    const [busy, setBusy] = useState(false);

    const onClick = async () => {
        if (busy) return;
        setBusy(true);
        try {
            await signOutFromNavigation({ locale });
        } catch {
            // A failed sign-out call still lands home: the helper redirects in a `finally`.
        }
    };

    return (
        <button
            type="button"
            className={`${styles.row} ${styles.signOut}`}
            onClick={onClick}
            disabled={busy}
            data-sign-out=""
        >
            <span
                className={styles.icon}
                aria-hidden="true"
            >
                {/* currentColor: the duotone default is the brand blue, which clashed on red. */}
                <LogoutIcon
                    size={28}
                    duotoneColor="currentColor"
                />
            </span>
            <span className={styles.text}>
                <span className={styles.label}>{t('account.pages.profile.signOut')}</span>
            </span>
        </button>
    );
}
