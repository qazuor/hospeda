/**
 * @file ActAsBlocked.client.tsx
 * @description Disables a control an operator cannot use inside a customer's account and
 * says why (HOS-354 §8). The real block is in the API.
 */

import { type ReactNode, useEffect, useState } from 'react';
import { isActingAsPage } from '@/lib/act-as/act-as-state';
import type { SupportedLocale } from '@/lib/i18n';
import { createT } from '@/lib/i18n';
import styles from './ActAsBlocked.module.css';

/** Props of {@link ActAsBlocked}. */
export interface ActAsBlockedProps {
    /** Active locale. */
    readonly locale: SupportedLocale;
    /** The controls. A disabled `fieldset` disables every one of them natively. */
    readonly children: ReactNode;
}

/** Renders the children as they are for everybody else. */
export function ActAsBlocked({ locale, children }: ActAsBlockedProps) {
    const [acting, setActing] = useState(false);
    useEffect(() => setActing(isActingAsPage()), []);
    if (!acting) return <>{children}</>;
    return (
        <fieldset
            disabled
            className={styles.group}
        >
            {children}
            <p className={styles.reason}>{createT(locale)('account.actAs.blocked.reason')}</p>
        </fieldset>
    );
}
