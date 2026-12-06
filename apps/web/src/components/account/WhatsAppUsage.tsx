/**
 * @file WhatsAppUsage.tsx
 * @description Monthly usage line and limit warnings of the WhatsApp assistant
 * section (HOS-2185 T-055). Renders nothing when the plan has no access.
 */

import type { WhatsAppLinkStatusResponse } from '@repo/schemas';
import { useMemo } from 'react';
import { Alert } from '@/components/account/ui';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './WhatsAppAssistantSection.module.css';

/** Share of the monthly limit from which the panel warns the owner. */
const NEAR_LIMIT_RATIO = 0.8;

/** Props of {@link WhatsAppUsage}. */
export interface WhatsAppUsageProps {
    /** Active locale. */
    readonly locale: SupportedLocale;
    /** Link status, which carries access and usage. */
    readonly status: WhatsAppLinkStatusResponse;
}

/**
 * Usage this month (n / limit or unlimited) plus the 80% and limit-reached warnings.
 *
 * @param props - See {@link WhatsAppUsageProps}.
 */
export function WhatsAppUsage({ locale, status }: WhatsAppUsageProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    if (!status.hasAccess) return null;

    const { limit, count } = status.usage;
    const numericLimit = typeof limit === 'number' ? limit : 0;
    const limitReached = numericLimit > 0 && count >= numericLimit;
    const nearLimit = !limitReached && numericLimit > 0 && count / numericLimit >= NEAR_LIMIT_RATIO;

    return (
        <>
            <p className={styles.usage}>
                {limit === 'unlimited'
                    ? t('account.aiAssistants.whatsapp.usage.unlimited', 'Interacciones ilimitadas')
                    : t(
                          'account.aiAssistants.whatsapp.usage.count',
                          '{{count}} de {{limit}} interacciones este mes',
                          { count, limit }
                      )}
            </p>
            {nearLimit && (
                <Alert
                    tone="warning"
                    locale={locale}
                >
                    {t(
                        'account.aiAssistants.whatsapp.usage.nearLimit',
                        'Ya usaste el 80% de tus interacciones de este mes.'
                    )}
                </Alert>
            )}
            {limitReached && (
                <Alert
                    tone="warning"
                    locale={locale}
                >
                    {t(
                        'account.aiAssistants.whatsapp.usage.limitReached',
                        'Llegaste al límite de interacciones de este mes.'
                    )}
                </Alert>
            )}
        </>
    );
}
