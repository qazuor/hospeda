/**
 * @file ProviderContactStatsPanel.client.tsx
 * @description The provider's «Estadísticas» tab (HOS-920, delivered by HOS-2187):
 * how many times hosts followed an outbound contact link of the provider.
 *
 * A client island: the total is private per-owner data, so it is fetched from the
 * browser, uncached, from `GET /host-trades/mine/contact-stats` instead of being
 * read in the page frontmatter. Only the provider who OWNS the listing gets a
 * number: the API binds it to the session's `owner_user_id` and answers 404 to
 * anyone else.
 *
 * Honest copy: it counts taps on the contact link (phone, WhatsApp, web or email,
 * summed into one number), NOT confirmed contacts, and only since tracking began.
 * Opening the contact window is not counted.
 */

import { type JSX, useEffect, useState } from 'react';
import { Skeleton } from '@/components/account/ui/Skeleton';
import { StatCard, StatGrid } from '@/components/account/ui/StatCard';
import { hostTradesApi } from '@/lib/api/endpoints-protected';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './ProviderContactStatsPanel.module.css';

/** Props of {@link ProviderContactStatsPanel}. */
export interface ProviderContactStatsPanelProps {
    readonly locale: SupportedLocale;
}

type PanelState =
    | { readonly status: 'loading' }
    | { readonly status: 'error' }
    | {
          readonly status: 'ready';
          readonly total: number;
          readonly measuredSince: string | null;
      };

/**
 * Fetches and renders the provider's total contact attempts and when counting began.
 *
 * @param props - See {@link ProviderContactStatsPanelProps}.
 * @returns The panel body.
 */
export function ProviderContactStatsPanel({ locale }: ProviderContactStatsPanelProps): JSX.Element {
    const { t } = createTranslations(locale);
    const [state, setState] = useState<PanelState>({ status: 'loading' });

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const result = await hostTradesApi.contactStats();
            if (cancelled) return;
            setState(
                result.ok
                    ? {
                          status: 'ready',
                          total: result.data.total,
                          measuredSince: result.data.measuredSince
                      }
                    : { status: 'error' }
            );
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    return (
        <div data-testid="provider-contact-stats">
            {state.status === 'loading' && (
                <Skeleton
                    locale={locale}
                    lines={2}
                />
            )}
            {state.status === 'error' && (
                <p role="alert">
                    {t(
                        'account.provider.stats.error',
                        'No pudimos cargar las estadísticas. Probá de nuevo más tarde.'
                    )}
                </p>
            )}
            {state.status === 'ready' && (
                <>
                    <StatGrid>
                        <StatCard
                            id="provider-contact-attempts"
                            className={styles.figure}
                            locale={locale}
                            label={t('account.provider.stats.total', 'Intentos de contacto')}
                            state={{
                                status: 'ready',
                                data: { value: state.total.toLocaleString(locale) }
                            }}
                        />
                    </StatGrid>
                    <p className={styles.note}>
                        {t(
                            'account.provider.stats.note',
                            'Cuenta las veces que un anfitrión tocó tu teléfono, WhatsApp, sitio web o email desde el directorio. No asegura que se haya comunicado, y abrir la ventana de contacto no cuenta. Si el mismo anfitrión toca varias veces en media hora, cuenta una.'
                        )}
                    </p>
                    <p className={styles.note}>
                        {state.measuredSince
                            ? t(
                                  'account.provider.stats.measuredSince',
                                  'Medimos desde el {{date}}.',
                                  {
                                      date: new Intl.DateTimeFormat(locale, {
                                          timeZone: 'America/Argentina/Buenos_Aires',
                                          dateStyle: 'medium'
                                      }).format(new Date(state.measuredSince))
                                  }
                              )
                            : t(
                                  'account.provider.stats.empty',
                                  'Todavía nadie tocó tu contacto desde el directorio.'
                              )}
                    </p>
                </>
            )}
        </div>
    );
}
