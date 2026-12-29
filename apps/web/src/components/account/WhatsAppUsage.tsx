/**
 * @file WhatsAppUsage.tsx
 * @description Usage line, per-term breakdown and limit warnings of the WhatsApp
 * assistant section (HOS-2185 T-055; HOS-2783 spec 6.8). Renders nothing when
 * the plan has no access. The wording lives in `describeWhatsAppUsage`.
 */

import type { WhatsAppLinkStatusResponse } from '@repo/schemas';
import { useMemo } from 'react';
import { Alert } from '@/components/account/ui';
import {
    buildAiAssistantPlansUrl,
    buildWhatsAppExtraInteractionsAddonUrl
} from '@/lib/ai-assistants';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { describeWhatsAppUsage } from '@/lib/whatsapp-usage-breakdown';
import styles from './WhatsAppAssistantSection.module.css';

/** Props of {@link WhatsAppUsage}. */
export interface WhatsAppUsageProps {
    /** Active locale. */
    readonly locale: SupportedLocale;
    /** Link status, which carries access and usage. */
    readonly status: WhatsAppLinkStatusResponse;
}

/**
 * Usage (n / limit or unlimited), the "Te quedan N: ..." breakdown when there is
 * more than one quota or a trial, and the 80% and limit-reached warnings.
 *
 * @param props - See {@link WhatsAppUsageProps}.
 */
export function WhatsAppUsage({ locale, status }: WhatsAppUsageProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    if (!status.hasAccess) return null;

    const view = describeWhatsAppUsage({ usage: status.usage, locale, t });

    return (
        <>
            {view.title && <p className={styles.usage}>{view.title}</p>}
            <p className={styles.usage}>{view.countLine}</p>
            {view.breakdown && <p className={styles.usage}>{view.breakdown}</p>}
            {view.warning && (
                <Alert
                    tone="warning"
                    locale={locale}
                >
                    {view.warning}
                    {view.offerExtraPack && (
                        <>
                            {' '}
                            <a href={buildWhatsAppExtraInteractionsAddonUrl({ locale })}>
                                {t(
                                    'account.aiAssistants.whatsapp.usage.addExtraPack',
                                    'Sumar más interacciones'
                                )}
                            </a>
                        </>
                    )}
                    {view.plansVertical && (
                        <>
                            {' '}
                            <a
                                href={buildAiAssistantPlansUrl({
                                    locale,
                                    vertical: view.plansVertical
                                })}
                            >
                                {t('account.aiAssistants.whatsapp.usage.seePlans', 'Ver planes')}
                            </a>
                        </>
                    )}
                </Alert>
            )}
        </>
    );
}
