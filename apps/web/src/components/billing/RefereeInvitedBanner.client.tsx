import { SparkleIcon } from '@repo/icons';
import type { RefereeDiscountOffer } from '@repo/schemas';
import { useEffect, useMemo, useState } from 'react';
import { publicReferralApi } from '@/lib/api/endpoints-public-referral';
import { resolveRefereeDiscountLine } from '@/lib/billing/referee-discount';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './RefereeDiscountNotice.module.css';

/** Props of {@link RefereeInvitedBanner}. */
export interface RefereeInvitedBannerProps {
    readonly locale: SupportedLocale;
}

/**
 * The "you were invited" banner of the signup page (HOS-3104). A valid referral link ends at
 * `/auth/signup/?referral=1`; the flag is read in the browser so the page itself stays cacheable.
 * Without the flag nothing is fetched. A null offer or a failed read renders nothing.
 */
export function RefereeInvitedBanner({ locale }: RefereeInvitedBannerProps) {
    const { t, tPlural } = useMemo(() => createTranslations(locale), [locale]);
    const [offer, setOffer] = useState<RefereeDiscountOffer | null>(null);
    useEffect(() => {
        if (new URLSearchParams(window.location.search).get('referral') !== '1') return;
        let active = true;
        void publicReferralApi
            .getRefereeOffer()
            .then((result) => {
                if (active) setOffer(result.ok ? result.data.offer : null);
            })
            .catch(() => {
                if (active) setOffer(null);
            });
        return () => {
            active = false;
        };
    }, []);

    if (!offer) return null;
    const line = resolveRefereeDiscountLine({ offer, locale, variant: 'invited' });
    return (
        <aside
            className={styles.notice}
            data-testid="referee-invited-banner"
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
                <p
                    className={styles.eyebrow}
                    data-testid="referee-invited-title"
                >
                    {t('billing.referee.invitedTitle')}
                </p>
                <p
                    className={styles.headline}
                    data-testid="referee-invited-line"
                >
                    {line.count === null
                        ? t(line.key, undefined, line.params)
                        : tPlural(line.key, line.count, line.params)}
                </p>
                <p className={styles.note}>{t('billing.referee.monthlyOnly')}</p>
            </div>
        </aside>
    );
}
