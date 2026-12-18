/**
 * The referral program's call to action, shown where the customer already is
 * (HOS-3101): the Mi Cuenta home and the confirmed-payment screen.
 *
 * Reads `GET /api/v1/protected/referrals/me` in the browser, so the pages that
 * mount it stay session-blind. It is an invitation, never a state: while the
 * read is in flight, when it fails, when the user may not refer and when the
 * program is off (`enabled: false`) it renders NOTHING, so there is no skeleton,
 * no error and no layout jump for the many people who never see it.
 *
 * The headline's month count comes from the API (`program.rewardMonths`), never
 * from code (G7).
 *
 * @module components/account/referrals/ReferralInviteCard
 */

import { SparkleIcon } from '@repo/icons';
import type { MyReferralsResponse } from '@repo/schemas';
import { useEffect, useState } from 'react';
import { ContentCard, LinkButton } from '@/components/account/ui';
import { referralsApi } from '@/lib/api/endpoints-protected-referrals';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './ReferralsPanel.module.css';

/** Where the card is mounted; only the supporting sentence differs. */
export type ReferralInviteVariant = 'home' | 'afterPayment';

/** Props of {@link ReferralInviteCard}. */
export interface ReferralInviteCardProps {
    /** Active locale. */
    readonly locale: SupportedLocale;
    /** `home` (Mi Cuenta) or `afterPayment` (credited-payment screen). @default 'home' */
    readonly variant?: ReferralInviteVariant;
}

/** The eligible payload. */
type EligibleReferrals = Extract<MyReferralsResponse, { eligible: true }>;

/**
 * The invitation card, or nothing.
 *
 * @param props - See {@link ReferralInviteCardProps}.
 * @returns A card linking to the referrals page for an eligible user of an enabled program; `null` otherwise.
 */
export function ReferralInviteCard({ locale, variant = 'home' }: ReferralInviteCardProps) {
    const [program, setProgram] = useState<EligibleReferrals['program'] | null>(null);

    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            try {
                const result = await referralsApi.getMine();
                if (cancelled || !result.ok) return;
                const { data } = result;
                // Both facts are required: a disabled program is never eligible, but the
                // card does not rely on the server keeping it so.
                if (data.enabled && data.eligible) setProgram(data.program);
            } catch {
                // An invitation never reports its own failure.
            }
        };
        void load();
        return () => {
            cancelled = true;
        };
    }, []);

    if (!program) return null;

    const { t, tPlural } = createTranslations(locale);
    return (
        <ContentCard
            as="div"
            locale={locale}
            className={styles.inviteCard}
            title={
                <span className={styles.inviteTitle}>
                    <span
                        className={styles.inviteIcon}
                        aria-hidden="true"
                    >
                        <SparkleIcon
                            size="md"
                            weight="fill"
                        />
                    </span>
                    <span>
                        {tPlural('account.referrals.invite.title', program.rewardMonths, {
                            count: program.rewardMonths
                        })}
                    </span>
                </span>
            }
            actions={
                <LinkButton
                    variant="primary"
                    href={buildUrl({ locale, path: 'mi-cuenta/referidos' })}
                    data-testid="referral-invite-cta"
                >
                    {t('account.referrals.invite.cta')}
                </LinkButton>
            }
        >
            <p>
                {t(
                    variant === 'afterPayment'
                        ? 'account.referrals.invite.descriptionAfterPayment'
                        : 'account.referrals.invite.description'
                )}
            </p>
        </ContentCard>
    );
}
