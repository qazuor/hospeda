/**
 * @file UnconfirmedChargeNotice.tsx
 * @description Warns, before a new signup, that something the person cancelled in the same vertical
 * may still charge because Mercado Pago has not confirmed the cut. It never blocks the signup
 * (owner decision, 2026-12-27).
 */

import type { JSX } from 'react';
import { Alert } from '@/components/account/ui/Alert';
import { LinkButton } from '@/components/account/ui/LinkButton';
import { MERCADO_PAGO_SUBSCRIPTIONS_URL } from '@/lib/billing/mercado-pago-links';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';

const KEY = 'billing.checkout.signup.unconfirmedCharge';

/**
 * The possible double charge warning of the signup checkout.
 *
 * @param props.locale - Active locale.
 * @returns The warning, with a link to the person's Mercado Pago subscriptions.
 */
export function UnconfirmedChargeNotice({
    locale
}: {
    readonly locale: SupportedLocale;
}): JSX.Element {
    const { t } = createTranslations(locale);
    return (
        <div data-testid="signup-checkout-unconfirmed-charge">
            <Alert
                tone="warning"
                locale={locale}
                title={t(`${KEY}.title`)}
                action={
                    <LinkButton
                        size="sm"
                        variant="secondary"
                        href={MERCADO_PAGO_SUBSCRIPTIONS_URL}
                        external
                        locale={locale}
                    >
                        {t(`${KEY}.cta`)}
                    </LinkButton>
                }
            >
                {t(`${KEY}.body`)}
            </Alert>
        </div>
    );
}
