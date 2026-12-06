/**
 * @file ProviderContactStatsPanel.tsx
 * @description The provider's «Estadísticas» tab (HOS-920, delivered by HOS-2187):
 * how many times hosts followed an outbound contact link of the provider.
 *
 * Rendered on the server, no island: the page is already SSR for this tab and the
 * number is one read. Only the provider who OWNS the listing sees it, because the
 * API binds the total to the session's `owner_user_id` and answers 404 to anyone
 * else.
 *
 * Honest copy: it counts taps on the contact link (phone, WhatsApp, web or email,
 * summed into one number), NOT confirmed contacts, and only since tracking began.
 * Opening the contact window is not counted.
 */

import { KeyValueList } from '@/components/account/ui/KeyValueList';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';

/** Props of {@link ProviderContactStatsPanel}. */
export interface ProviderContactStatsPanelProps {
    readonly locale: SupportedLocale;
    /** Contact attempts since tracking began. */
    readonly total: number;
    /** ISO instant of the first recorded attempt, `null` when none was recorded yet. */
    readonly measuredSince: string | null;
}

/**
 * Renders the provider's total contact attempts and when counting began.
 *
 * @param props - See {@link ProviderContactStatsPanelProps}.
 * @returns The panel body.
 */
export function ProviderContactStatsPanel({
    locale,
    total,
    measuredSince
}: ProviderContactStatsPanelProps) {
    const { t } = createTranslations(locale);
    return (
        <div data-testid="provider-contact-stats">
            <KeyValueList
                items={[
                    {
                        key: 'total',
                        label: t('account.provider.stats.total', 'intentos de contacto'),
                        value: total.toLocaleString(locale)
                    }
                ]}
            />
            <p>
                {t(
                    'account.provider.stats.note',
                    'Cuenta las veces que un anfitrión tocó tu teléfono, WhatsApp, sitio web o email desde el directorio. No asegura que se haya comunicado, y abrir la ventana de contacto no cuenta. Si el mismo anfitrión toca varias veces en media hora, cuenta una.'
                )}
            </p>
            <p>
                {measuredSince
                    ? t('account.provider.stats.measuredSince', 'Medimos desde el {{date}}.', {
                          date: new Intl.DateTimeFormat(locale, {
                              timeZone: 'America/Argentina/Buenos_Aires',
                              dateStyle: 'medium'
                          }).format(new Date(measuredSince))
                      })
                    : t(
                          'account.provider.stats.empty',
                          'Todavía nadie tocó tu contacto desde el directorio.'
                      )}
            </p>
        </div>
    );
}
