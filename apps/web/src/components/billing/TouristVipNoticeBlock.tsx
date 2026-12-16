/**
 * @file TouristVipNoticeBlock.tsx
 * @description The Tourist VIP note of the signup checkout, split out of
 * `SignupCheckout.client.tsx` (which owns every state) to keep the island under the file-size
 * limit. It only renders the notice it is given.
 */
import { useMemo } from 'react';
import {
    formatSignupWindowEnd,
    type SignupTouristVipNotice as Notice
} from '@/lib/billing/signup-checkout';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './SignupCheckout.module.css';

const TOURIST_VIP_NOTICE_KEY: Record<Notice['kind'], string> = {
    CANCELLED_ON_RETURN: 'billing.checkout.signup.touristVipNotice.cancelledOnReturn',
    CANCELLED_ON_ACTIVATION: 'billing.checkout.signup.touristVipNotice.cancelledOnActivation',
    UNKNOWN: 'billing.checkout.signup.touristVipNotice.unknown'
};

/** Props of {@link TouristVipNoticeBlock}. */
export interface TouristVipNoticeBlockProps {
    readonly notice: Notice;
    readonly locale: SupportedLocale;
}

/**
 * Render what happens to the person's Tourist VIP title when this signup goes through.
 *
 * @param props - See {@link TouristVipNoticeBlockProps}.
 */
export function TouristVipNoticeBlock({ notice, locale }: TouristVipNoticeBlockProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    return (
        <div
            className={styles.trialNotice}
            data-testid="signup-checkout-tourist-vip-notice"
            role="note"
        >
            {notice.kind === 'CANCELLED_ON_ACTIVATION' ? (
                <p>
                    {notice.paidUntil
                        ? t(
                              'billing.checkout.signup.touristVipNotice.cancelledOnActivationUntil',
                              undefined,
                              {
                                  date: formatSignupWindowEnd({
                                      iso: notice.paidUntil,
                                      locale
                                  }).replace(/\.$/, '')
                              }
                          )
                        : t(TOURIST_VIP_NOTICE_KEY[notice.kind])}
                </p>
            ) : notice.kind === 'UNKNOWN' ? (
                <>
                    <p>{t(TOURIST_VIP_NOTICE_KEY[notice.kind])}</p>
                    <p>{t('billing.checkout.signup.touristVipNotice.unknownOnActivation')}</p>
                </>
            ) : (
                <p>{t(TOURIST_VIP_NOTICE_KEY[notice.kind])}</p>
            )}
        </div>
    );
}
