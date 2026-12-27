/**
 * @file ListingEngagementPanel.client.tsx
 * @description Owner-only panel with the contact attempts and favorites of one
 * listing (HOS-2187), for accommodations, venues and experiences.
 *
 * A client island on purpose: the numbers are per-owner and private, so the
 * pages that mount it stay session-blind and cacheable and the data is fetched
 * from the browser, uncached, from the protected `GET /{id}/stats` of the
 * listing's vertical (the venue route carries the same block additively).
 *
 * ## Honest numbers
 *
 * - "Contact attempts" are TAPS on a phone, website or WhatsApp link, not proof
 *   that anybody got in touch. The copy says so.
 * - A day before counting began is "sin medir", never `0`; `measuredSince` says
 *   when the count started.
 * - "Guardados ahora" is the current snapshot; "personas que lo guardaron" is the
 *   distinct accounts that saved it in the period, even if they un-saved later.
 * - A plan without advanced stats gets the locked notice, not zeros, with both ways
 *   out: the catalog add-on and the plan that includes them (HOS-2938).
 */

import type { ListingEngagement } from '@repo/schemas';
import { type JSX, useEffect, useState } from 'react';
import { Disclosure } from '@/components/account/ui/Disclosure';
import { KeyValueList } from '@/components/account/ui/KeyValueList';
import { Section } from '@/components/account/ui/Section';
import { Skeleton } from '@/components/account/ui/Skeleton';
import { AdvancedStatsUpsell } from '@/components/listing/engagement/AdvancedStatsUpsell.client';
import { ListingPicker } from '@/components/listing/ListingPicker.client';
import { listingAnalyticsApi } from '@/lib/api/endpoints-protected';
import { formatDayMonth } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './ListingEngagementPanel.module.css';

/** Listing option passed from the owner-only Astro page. */
export interface ListingEngagementPanelListing {
    readonly id: string;
    readonly name: string;
}

/** Props of {@link ListingEngagementPanel}. */
export interface ListingEngagementPanelProps {
    readonly locale: SupportedLocale;
    /** Vertical of the listings. */
    readonly vertical: 'accommodation' | 'venue' | 'experience';
    readonly listings: readonly ListingEngagementPanelListing[];
    /** Pricing page of the vertical, relative (`planes/...`), for the locked notice. */
    readonly pricingPath: string;
    /**
     * First plan of the vertical, in catalog order, that includes advanced statistics
     * (resolved by the page from the public catalog). `null` falls back to "Ver planes".
     */
    readonly unlockingPlanName?: string | null;
    /** Show the contact-attempts block. Defaults to true, for every vertical. */
    readonly showClicks?: boolean;
}

type WindowValue = ListingEngagement['window'];
type PanelState =
    | { readonly status: 'loading' }
    | { readonly status: 'locked' }
    | { readonly status: 'error' }
    | { readonly status: 'ready'; readonly engagement: ListingEngagement };

/** The same four windows for every vertical, as the MCP tool offers (HOS-2187). */
const WINDOWS: readonly WindowValue[] = ['1d', '7d', '30d', '90d'];

const WINDOW_FALLBACK: Readonly<Record<WindowValue, string>> = {
    '1d': 'Hoy',
    '7d': '7 días',
    '30d': '30 días',
    '90d': '90 días'
};

/** i18n key suffix (under `listing.owner.list.venueStats.channel`) and Spanish fallback per kind. */
const CHANNELS: Readonly<Record<string, { readonly key: string; readonly fallback: string }>> = {
    PHONE_CLICK: { key: 'phone', fallback: 'Teléfono' },
    MAP_CLICK: { key: 'map', fallback: 'Mapa' },
    WEBSITE_CLICK: { key: 'website', fallback: 'Sitio web' },
    INSTAGRAM_CLICK: { key: 'instagram', fallback: 'Instagram' },
    TICKET_CLICK: { key: 'tickets', fallback: 'Entradas' },
    WHATSAPP_CLICK: { key: 'whatsapp', fallback: 'WhatsApp' }
};

/** Checks the stable entitlement error shape returned by protected listing gates. */
function isAdvancedStatsEntitlementError(error: {
    readonly status: number;
    readonly code?: string;
    readonly details?: unknown;
}): boolean {
    if (error.status !== 403 || error.code !== 'ENTITLEMENT_REQUIRED') return false;
    if (typeof error.details !== 'object' || error.details === null) return false;
    return (
        'entitlementKey' in error.details && error.details.entitlementKey === 'view_advanced_stats'
    );
}

/** Formats the Argentina calendar day an ISO instant falls on. */
function formatMeasuredSince({
    iso,
    locale
}: {
    readonly iso: string;
    readonly locale: SupportedLocale;
}): string {
    return new Intl.DateTimeFormat(locale, {
        timeZone: 'America/Argentina/Buenos_Aires',
        dateStyle: 'medium'
    }).format(new Date(iso));
}

/** A count, or the "not measured" label when the window ends before counting began. */
function formatCount({
    value,
    locale,
    unmeasuredLabel
}: {
    readonly value: number | null;
    readonly locale: SupportedLocale;
    readonly unmeasuredLabel: string;
}): string {
    return value === null ? unmeasuredLabel : value.toLocaleString(locale);
}

/**
 * Renders the measured days of a series. Days before counting began are not
 * rows: they are said once, in a single line, and never drawn as zero.
 */
function DailySeries({
    items,
    testId,
    locale
}: {
    readonly items: readonly { readonly date: string; readonly total: number | null }[];
    readonly testId: string;
    readonly locale: SupportedLocale;
}): JSX.Element | null {
    const { t, tPlural } = createTranslations(locale);
    const measured = items.flatMap((item) =>
        item.total === null ? [] : [{ date: item.date, total: item.total }]
    );
    // With nothing measured the "Todavía no medimos esto" line already says it all.
    if (measured.length === 0) return null;
    const unmeasured = items.length - measured.length;
    const max = Math.max(1, ...measured.map((item) => item.total));
    return (
        <>
            {unmeasured > 0 && (
                <p
                    className={styles.note}
                    data-testid={`${testId}-unmeasured`}
                >
                    {tPlural('listing.owner.engagement.unmeasuredDays', unmeasured)}
                </p>
            )}
            <Disclosure summary={t('listing.owner.engagement.dailyDetail', 'Ver detalle por día')}>
                <ul
                    className={styles.series}
                    data-testid={testId}
                >
                    {measured.map((item) => (
                        <li
                            key={item.date}
                            className={styles.seriesRow}
                        >
                            <time
                                className={styles.seriesDate}
                                dateTime={item.date}
                            >
                                {formatDayMonth({ isoDay: item.date })}
                            </time>
                            <span className={styles.seriesTrack}>
                                <span
                                    className={styles.seriesBar}
                                    style={{ width: `${Math.round((item.total / max) * 100)}%` }}
                                />
                            </span>
                            <span className={styles.seriesValue}>{item.total}</span>
                        </li>
                    ))}
                </ul>
            </Disclosure>
        </>
    );
}

/** Fetches the engagement of one listing through the route of its vertical. */
async function fetchEngagement({
    vertical,
    id,
    window: windowValue
}: {
    readonly vertical: ListingEngagementPanelProps['vertical'];
    readonly id: string;
    readonly window: WindowValue;
}) {
    const result = await listingAnalyticsApi.getEngagementStats({
        vertical,
        id,
        window: windowValue
    });
    return result.ok ? ({ ok: true, data: result.data.engagement } as const) : result;
}

/**
 * Displays contact attempts and favorites for one listing at a time. An empty
 * listing array returns before any request or client-visible content is produced.
 */
export function ListingEngagementPanel({
    locale,
    vertical,
    listings,
    pricingPath,
    unlockingPlanName = null,
    showClicks: showClicksProp
}: ListingEngagementPanelProps): JSX.Element | null {
    const { t } = createTranslations(locale);
    const showClicks = showClicksProp ?? true;
    const windows = WINDOWS;
    const [selectedId, setSelectedId] = useState(listings[0]?.id ?? '');
    const [windowValue, setWindowValue] = useState<WindowValue>('30d');
    const [state, setState] = useState<PanelState>({ status: 'loading' });

    useEffect(() => {
        if (!selectedId) return;
        let cancelled = false;
        setState({ status: 'loading' });
        void (async () => {
            const result = await fetchEngagement({
                vertical,
                id: selectedId,
                window: windowValue
            });
            if (cancelled) return;
            if (result.ok) {
                setState({ status: 'ready', engagement: result.data });
            } else if (
                isAdvancedStatsEntitlementError(
                    result.error as Parameters<typeof isAdvancedStatsEntitlementError>[0]
                )
            ) {
                setState({ status: 'locked' });
            } else {
                setState({ status: 'error' });
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [selectedId, vertical, windowValue]);

    if (listings.length === 0) return null;
    const unmeasuredLabel = t('listing.owner.engagement.unmeasured', 'sin medir');

    return (
        <div data-testid="listing-engagement-panel">
            <Section
                title={t('listing.owner.engagement.title', 'Contactos y favoritos')}
                helpId="section:comercio.metricas"
            >
                <header className={styles.header}>
                    <div>
                        <ListingPicker
                            locale={locale}
                            label={t('listing.owner.engagement.listing', 'Publicación')}
                            listings={listings}
                            value={selectedId}
                            onChange={setSelectedId}
                        />
                    </div>
                    <fieldset
                        className={styles.toggle}
                        aria-label={t('common.window.ariaLabel', 'Período de tiempo')}
                    >
                        {windows.map((value) => (
                            <button
                                key={value}
                                type="button"
                                className={
                                    windowValue === value
                                        ? styles.toggleActive
                                        : styles.toggleButton
                                }
                                onClick={() => setWindowValue(value)}
                                aria-pressed={windowValue === value}
                            >
                                {t(`common.window.${value}`, WINDOW_FALLBACK[value])}
                            </button>
                        ))}
                    </fieldset>
                </header>

                {state.status === 'loading' && (
                    <Skeleton
                        locale={locale}
                        lines={3}
                    />
                )}
                {state.status === 'error' && (
                    <p
                        className={styles.error}
                        role="alert"
                    >
                        {t(
                            'listing.owner.engagement.error',
                            'No pudimos cargar los números. Probá de nuevo más tarde.'
                        )}
                    </p>
                )}
                {state.status === 'locked' && (
                    <div
                        className={styles.locked}
                        data-testid="listing-engagement-locked"
                    >
                        <AdvancedStatsUpsell
                            locale={locale}
                            vertical={vertical}
                            pricingPath={pricingPath}
                            unlockingPlanName={unlockingPlanName}
                            feature={t(
                                'listing.owner.engagement.upsellFeature',
                                'Estadísticas avanzadas'
                            )}
                            description={t(
                                'listing.owner.engagement.locked',
                                'Con las estadísticas avanzadas ves cuántas veces tocaron tus canales de contacto y cuántas personas guardaron tu publicación. Las podés sumar con un complemento o con un plan que las incluye. Los números se van juntando igual: cuando las activás ves también lo anterior.'
                            )}
                        />
                    </div>
                )}
                {state.status === 'ready' && (
                    /* Closed by default: the two key figures are the trigger itself. */
                    <Disclosure
                        summary={[
                            ...(showClicks
                                ? [
                                      state.engagement.clicks.total === null
                                          ? `${t('listing.owner.engagement.clicksTotal', 'toques en total')}: ${unmeasuredLabel}`
                                          : `${formatCount({ value: state.engagement.clicks.total, locale, unmeasuredLabel })} ${t('listing.owner.engagement.clicksTotal', 'toques en total')}`
                                  ]
                                : []),
                            `${state.engagement.favorites.activeSaves.toLocaleString(locale)} ${t('listing.owner.engagement.activeSaves', 'guardados ahora')}`
                        ].join(' · ')}
                    >
                        {showClicks && (
                            <>
                                <h3 className={styles.subheading}>
                                    {t(
                                        'listing.owner.engagement.clicksTitle',
                                        'Toques en tus canales de contacto'
                                    )}
                                </h3>
                                <KeyValueList
                                    items={[
                                        {
                                            key: 'total',
                                            label: t(
                                                'listing.owner.engagement.clicksTotal',
                                                'toques en total'
                                            ),
                                            value: formatCount({
                                                value: state.engagement.clicks.total,
                                                locale,
                                                unmeasuredLabel
                                            })
                                        },
                                        ...Object.entries(state.engagement.clicks.byKind).map(
                                            ([kind, count]) => ({
                                                key: kind,
                                                label: t(
                                                    `listing.owner.list.venueStats.channel.${CHANNELS[kind]?.key ?? kind}`,
                                                    CHANNELS[kind]?.fallback ?? kind
                                                ),
                                                value: formatCount({
                                                    value: count?.total ?? null,
                                                    locale,
                                                    unmeasuredLabel
                                                })
                                            })
                                        )
                                    ]}
                                />
                                <p className={styles.note}>
                                    {t(
                                        'listing.owner.engagement.clicksNote',
                                        'Cuenta toques en el botón o el enlace, no garantiza que la persona se haya comunicado. Varios toques de la misma persona en media hora cuentan como uno.'
                                    )}
                                </p>
                                <p className={styles.note}>
                                    {state.engagement.clicks.measuredSince
                                        ? t(
                                              'listing.owner.engagement.measuredSince',
                                              'Medimos desde el {{date}}.',
                                              {
                                                  date: formatMeasuredSince({
                                                      iso: state.engagement.clicks.measuredSince,
                                                      locale
                                                  })
                                              }
                                          )
                                        : t(
                                              'listing.owner.engagement.notMeasuredYet',
                                              'Todavía no medimos esto.'
                                          )}
                                </p>
                                <DailySeries
                                    items={state.engagement.clicks.daily}
                                    testId="listing-engagement-daily-clicks"
                                    locale={locale}
                                />
                            </>
                        )}

                        <h3 className={styles.subheading}>
                            {t('listing.owner.engagement.favoritesTitle', 'Favoritos')}
                        </h3>
                        <KeyValueList
                            items={[
                                {
                                    key: 'activeSaves',
                                    label: t(
                                        'listing.owner.engagement.activeSaves',
                                        'guardados ahora'
                                    ),
                                    value: state.engagement.favorites.activeSaves.toLocaleString(
                                        locale
                                    )
                                },
                                {
                                    key: 'periodSaves',
                                    label: (
                                        <>
                                            {t(
                                                'listing.owner.engagement.periodSaves',
                                                'personas que lo guardaron en el período'
                                            )}
                                            <p className={styles.muted}>
                                                {t(
                                                    'listing.owner.engagement.periodSavesHelp',
                                                    'Cuenta a cada persona una vez, aunque después lo haya sacado de sus favoritos.'
                                                )}
                                            </p>
                                        </>
                                    ),
                                    value: formatCount({
                                        value: state.engagement.favorites.periodSaves,
                                        locale,
                                        unmeasuredLabel
                                    })
                                }
                            ]}
                        />
                        <p className={styles.note}>
                            {state.engagement.favorites.measuredSince
                                ? t(
                                      'listing.owner.engagement.measuredSince',
                                      'Medimos desde el {{date}}.',
                                      {
                                          date: formatMeasuredSince({
                                              iso: state.engagement.favorites.measuredSince,
                                              locale
                                          })
                                      }
                                  )
                                : t(
                                      'listing.owner.engagement.notMeasuredYet',
                                      'Todavía no medimos esto.'
                                  )}
                        </p>
                    </Disclosure>
                )}
            </Section>
        </div>
    );
}
