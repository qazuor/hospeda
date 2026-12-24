/**
 * @file ActAsBar.client.tsx
 * @description The fixed notice shown on every page while an operator is inside a
 * customer's account (HOS-354 §8): whose account it is, how long is left and the way out.
 * It has no close button on purpose.
 *
 * It reads `/auth/me` (shared cache, one request per page) because the pages are
 * session-blind. Once the stay ends it offers the way back to the operator's own account.
 * It also reloads a tab that still shows the previous account.
 *
 * Hydration: `client:idle`, mounted once in `BaseLayout`.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ACT_AS_ATTRIBUTE, detectStaleAccount } from '@/lib/act-as/act-as-state';
import {
    type AuthMeSnapshot,
    clearCachedAuthMe,
    fetchAuthMe,
    readCachedAuthMe,
    writeCachedAuthMe
} from '@/lib/auth-cache';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './ActAsBar.module.css';

/** How often the remaining time is recomputed. */
const TICK_MS = 15_000;

/** Props of {@link ActAsBar}. */
export interface ActAsBarProps {
    /** Active locale. */
    readonly locale: SupportedLocale;
}

type View = Pick<AuthMeSnapshot, 'actingAs' | 'canReturnToOwnAccount'>;

const minutesUntil = (expiresAt: string): number =>
    Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 60_000);

/**
 * The notice. Renders nothing for everybody else.
 *
 * @example
 * ```astro
 * <ActAsBar client:idle locale={locale} />
 * ```
 */
export function ActAsBar({ locale }: ActAsBarProps) {
    const { t, tPlural } = useMemo(() => createTranslations(locale), [locale]);
    const [view, setView] = useState<View>({});
    const [minutes, setMinutes] = useState(0);
    const [leaving, setLeaving] = useState(false);
    const [failed, setFailed] = useState(false);
    const { actingAs, canReturnToOwnAccount } = view;
    const visible = Boolean(actingAs) || canReturnToOwnAccount === true;

    const show = useCallback((snapshot: AuthMeSnapshot) => {
        setView(snapshot);
        if (snapshot.actingAs) setMinutes(minutesUntil(snapshot.actingAs.expiresAt));
    }, []);

    /** Asks the server again, because only it knows whether the stay is still open. */
    const refresh = useCallback(async () => {
        const snapshot = await fetchAuthMe();
        // A failure does not mean the stay ended, and the way out must not disappear.
        if (snapshot.failed) return;
        if (!snapshot.actingAs) clearCachedAuthMe();
        writeCachedAuthMe(snapshot);
        show(snapshot);
    }, [show]);

    useEffect(() => {
        if (detectStaleAccount({ pageWasOpen: false })) {
            window.location.reload();
            return;
        }
        let cancelled = false;
        void (async () => {
            const cached = readCachedAuthMe();
            const snapshot = cached ?? (await fetchAuthMe());
            if (cancelled || snapshot.failed) return;
            if (!cached) writeCachedAuthMe(snapshot);
            show(snapshot);
        })();
        return () => {
            cancelled = true;
        };
    }, [show]);

    useEffect(() => {
        const onReturn = (): void => {
            if (document.visibilityState !== 'visible') return;
            if (detectStaleAccount({ pageWasOpen: true })) {
                window.location.reload();
                return;
            }
            if (actingAs) void refresh();
        };
        window.addEventListener('focus', onReturn);
        document.addEventListener('visibilitychange', onReturn);
        return () => {
            window.removeEventListener('focus', onReturn);
            document.removeEventListener('visibilitychange', onReturn);
        };
    }, [actingAs, refresh]);

    useEffect(() => {
        if (!actingAs) return;
        const timer = setInterval(() => {
            const left = minutesUntil(actingAs.expiresAt);
            setMinutes(left);
            if (left <= 0) void refresh();
        }, TICK_MS);
        return () => clearInterval(timer);
    }, [actingAs, refresh]);

    // Reserves the room of the bar and marks the page for the islands that ask.
    useEffect(() => {
        const root = document.documentElement;
        root.toggleAttribute('data-act-as-bar', visible);
        if (actingAs) root.setAttribute(ACT_AS_ATTRIBUTE, '');
    }, [visible, actingAs]);

    if (!visible) return null;

    const leave = async (): Promise<void> => {
        setLeaving(true);
        setFailed(false);
        try {
            const { leaveAccount } = await import('@/lib/act-as/act-as-actions');
            const error = await leaveAccount({ locale });
            if (!error) return;
        } catch {
            // The chunk did not load: same message as a failed request.
        }
        setFailed(true);
        setLeaving(false);
    };

    return (
        <section
            className={styles.bar}
            aria-label={t('account.actAs.bar.label')}
            data-act-as={actingAs ? 'open' : 'ended'}
        >
            <p className={styles.text}>
                {actingAs ? (
                    <>
                        <strong className={styles.name}>
                            {t('account.actAs.bar.inside', undefined, {
                                name: actingAs.name || actingAs.email
                            })}
                        </strong>
                        <span className={styles.time}>
                            {tPlural('account.actAs.bar.remaining', Math.max(minutes, 0))}
                        </span>
                    </>
                ) : (
                    t('account.actAs.bar.ended')
                )}
                {failed && (
                    <span
                        role="alert"
                        className={styles.error}
                    >
                        {t('account.actAs.bar.error')}
                    </span>
                )}
            </p>
            <button
                type="button"
                className={styles.leave}
                disabled={leaving}
                onClick={() => void leave()}
            >
                {t(actingAs ? 'account.actAs.bar.leave' : 'account.actAs.bar.return')}
            </button>
        </section>
    );
}
