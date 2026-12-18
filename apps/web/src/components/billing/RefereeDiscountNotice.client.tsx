import { SparkleIcon } from '@repo/icons';
import type { RefereeDiscountOffer } from '@repo/schemas';
import { useEffect, useMemo, useState } from 'react';
import { referralsApi } from '@/lib/api/endpoints-protected-referrals';
import { resolveRefereeDiscountLine } from '@/lib/billing/referee-discount';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './RefereeDiscountNotice.module.css';

/** Attribute the plans page toggle writes on `<html>` (`monthly` | `annual`). */
const TOGGLE_ATTRIBUTE = 'data-pricing-billing';

/** Props of {@link RefereeDiscountNotice}. */
export interface RefereeDiscountNoticeProps {
    readonly locale: SupportedLocale;
    /**
     * The billing cycle the person is looking at. `undefined` follows the plans page toggle;
     * `null` means the cycle is unknown, so nothing is claimed. The discount applies to MONTHLY
     * billing only: any other cycle gets the monthly-only note instead of the discount line.
     */
    readonly cycle?: string | null;
}

/** The cycle the plans page toggle is on right now, read off `<html>`. */
function readToggleCycle(): string {
    return document.documentElement.getAttribute(TOGGLE_ATTRIBUTE) ?? 'monthly';
}

/** The cycle the plans page toggle is on right now, and it follows the toggle afterwards. */
function useToggleCycle({ enabled }: { readonly enabled: boolean }): string {
    const [cycle, setCycle] = useState('monthly');
    useEffect(() => {
        if (!enabled) return;
        setCycle(readToggleCycle());
        const observer = new MutationObserver(() => setCycle(readToggleCycle()));
        observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: [TOGGLE_ATTRIBUTE]
        });
        return () => observer.disconnect();
    }, [enabled]);
    return cycle;
}

/**
 * The referral discount notice of a signed-in referee (HOS-3104), shown on the plans pages and
 * the checkout. Client-only on purpose: pages stay session-blind, so who gets the discount is
 * read here from the protected API. Guests (401), non-eligible users and failures render nothing.
 */
export function RefereeDiscountNotice({ locale, cycle }: RefereeDiscountNoticeProps) {
    const { t, tPlural } = useMemo(() => createTranslations(locale), [locale]);
    const [offer, setOffer] = useState<RefereeDiscountOffer | null>(null);
    const toggleCycle = useToggleCycle({ enabled: cycle === undefined });
    useEffect(() => {
        let active = true;
        void referralsApi
            .getRefereeDiscount()
            .then((result) => {
                if (!active) return;
                setOffer(result.ok && result.data.eligible ? result.data.offer : null);
            })
            .catch(() => {
                if (active) setOffer(null);
            });
        return () => {
            active = false;
        };
    }, []);

    const effectiveCycle = cycle === undefined ? toggleCycle : cycle;
    if (!offer || effectiveCycle === null) return null;
    const monthly = effectiveCycle === 'monthly';
    const line = resolveRefereeDiscountLine({ offer, locale, variant: 'notice' });
    return (
        <aside
            className={styles.notice}
            data-testid="referee-discount-notice"
            data-cycle={effectiveCycle}
            aria-live="polite"
        >
            <span
                className={styles.icon}
                aria-hidden="true"
            >
                <SparkleIcon
                    size="md"
                    weight="fill"
                />
            </span>
            <div className={styles.body}>
                <p className={styles.eyebrow}>{t('billing.referee.noticeTitle')}</p>
                {monthly ? (
                    <p
                        className={styles.headline}
                        data-testid="referee-discount-line"
                    >
                        {line.count === null
                            ? t(line.key, undefined, line.params)
                            : tPlural(line.key, line.count, line.params)}
                    </p>
                ) : (
                    <p
                        className={styles.note}
                        data-testid="referee-discount-monthly-only"
                    >
                        {t('billing.referee.monthlyOnly')}
                    </p>
                )}
            </div>
        </aside>
    );
}
