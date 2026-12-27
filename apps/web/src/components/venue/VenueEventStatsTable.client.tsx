/**
 * @file VenueEventStatsTable.client.tsx
 * @description Owner panel that compares how each event of a venue agenda
 * performed over a rolling window (HOS-2265). Native sortable `<table>`, a
 * 7/30/90-day selector, future metrics rendered as "not measured", and a
 * catalog-derived upsell when the owner lacks `venue_event_stats`.
 */

import { EntitlementKeyEnum, type VenueEventStatsOutput } from '@repo/schemas';
import { type JSX, useEffect, useMemo, useState } from 'react';
import { Skeleton } from '@/components/account/ui/Skeleton';
import { AdvancedStatsUpsell } from '@/components/listing/engagement/AdvancedStatsUpsell.client';
import { useListingPlanGate } from '@/hooks/useListingPlanGate';
import { listingAnalyticsApi } from '@/lib/api/endpoints-protected';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { formatEventDay } from '@/lib/venue/venue-event-draft';
import styles from './VenueEventStatsTable.module.css';

const VENUE_EVENT_STATS_ENTITLEMENT = EntitlementKeyEnum.VENUE_EVENT_STATS;
const WINDOWS = ['7d', '30d', '90d'] as const;
type WindowValue = (typeof WINDOWS)[number];
type SortKey = 'event' | 'when' | 'views' | 'ticketClicks';

type ItemRow = VenueEventStatsOutput['items'][number];

type PanelState =
    | { readonly status: 'loading' }
    | { readonly status: 'error' }
    | { readonly status: 'ready'; readonly items: readonly ItemRow[] };

const WEEKDAY_I18N_KEYS = [
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday'
] as const;

/** Props for {@link VenueEventStatsTable}. */
export interface VenueEventStatsTableProps {
    readonly listingId: string;
    readonly locale: SupportedLocale;
    /** First venue plan in catalog order that grants `venue_event_stats`. */
    readonly unlockingPlanName: string | null;
    /** Stats reader; defaults to `listingAnalyticsApi.getVenueEventStats`. Injected by tests. */
    readonly fetchStats?: (input: {
        readonly id: string;
        readonly window: WindowValue;
    }) => ReturnType<typeof listingAnalyticsApi.getVenueEventStats>;
}

function sortValue(item: ItemRow, key: SortKey): string | number {
    switch (key) {
        case 'event':
            return item.title.toLowerCase();
        case 'when':
            return item.recurrence === 'once' ? (item.date ?? '') : `w${item.weekday ?? 7}`;
        case 'views':
            return item.metrics.views.total;
        case 'ticketClicks':
            return item.metrics.ticketClicks.total;
    }
}

/**
 * Displays the per-event statistics of one venue agenda. Locked with a
 * catalog-derived upsell when the owner does not hold `venue_event_stats`.
 */
export function VenueEventStatsTable({
    listingId,
    locale,
    unlockingPlanName,
    fetchStats
}: VenueEventStatsTableProps): JSX.Element {
    const { t, tPlural } = createTranslations(locale);
    const { gate } = useListingPlanGate({
        vertical: 'venue',
        entitlementKey: VENUE_EVENT_STATS_ENTITLEMENT
    });
    const [windowValue, setWindowValue] = useState<WindowValue>('30d');
    const [state, setState] = useState<PanelState>({ status: 'loading' });
    const [sort, setSort] = useState<{
        readonly key: SortKey;
        readonly direction: 'asc' | 'desc';
    } | null>(null);

    useEffect(() => {
        if (gate !== 'open') return;
        let cancelled = false;
        setState({ status: 'loading' });
        const read = fetchStats ?? listingAnalyticsApi.getVenueEventStats;
        void (async () => {
            const result = await read({ id: listingId, window: windowValue });
            if (cancelled) return;
            if (result.ok) setState({ status: 'ready', items: result.data.items });
            else setState({ status: 'error' });
        })();
        return () => {
            cancelled = true;
        };
    }, [gate, listingId, windowValue, fetchStats]);

    const sorted = useMemo(() => {
        if (state.status !== 'ready') return [];
        if (sort === null) return state.items;
        const direction = sort.direction === 'asc' ? 1 : -1;
        return [...state.items].sort((a, b) => {
            const av = sortValue(a, sort.key);
            const bv = sortValue(b, sort.key);
            if (av < bv) return -1 * direction;
            if (av > bv) return 1 * direction;
            return 0;
        });
    }, [state, sort]);

    if (gate !== 'open') {
        return (
            <div data-testid="venue-event-stats-locked">
                <AdvancedStatsUpsell
                    locale={locale}
                    vertical="venue"
                    pricingPath={PRICING_PAGE_PATH_BY_AUDIENCE.venue}
                    unlockingPlanName={unlockingPlanName}
                    feature={t('listing.owner.engagement.upsellFeature', 'Estadísticas avanzadas')}
                    description={t(
                        'venue.owner.editor.venueEventStats.locked',
                        'Las estadísticas por evento están disponibles desde el plan {{plan}}.',
                        { plan: unlockingPlanName ?? '' }
                    )}
                />
            </div>
        );
    }

    const toggleSort = (key: SortKey): void => {
        setSort((current) =>
            current?.key === key
                ? current.direction === 'asc'
                    ? { key, direction: 'desc' }
                    : null
                : { key, direction: 'asc' }
        );
    };

    const ariaSortFor = (key: SortKey): 'ascending' | 'descending' | 'none' =>
        sort?.key === key ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none';

    const th = (key: SortKey, label: string) => (
        <th
            scope="col"
            aria-sort={ariaSortFor(key)}
            className={styles.th}
        >
            <button
                type="button"
                className={styles.sortButton}
                onClick={() => toggleSort(key)}
                aria-label={`${t('venue.owner.editor.venueEventStats.sortBy', 'Ordenar por')}: ${label}`}
            >
                {label}
            </button>
        </th>
    );

    return (
        <div data-testid="venue-event-stats-table">
            <fieldset
                className={styles.toggle}
                aria-label={t('common.window.ariaLabel', 'Período de tiempo')}
            >
                {WINDOWS.map((value) => (
                    <button
                        key={value}
                        type="button"
                        className={
                            windowValue === value ? styles.toggleActive : styles.toggleButton
                        }
                        onClick={() => setWindowValue(value)}
                        aria-pressed={windowValue === value}
                    >
                        {t(`venue.owner.editor.venueEventStats.window${value}`)}
                    </button>
                ))}
            </fieldset>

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
                        'listing.owner.list.venueStats.error',
                        'No pudimos cargar las métricas. Probá de nuevo más tarde.'
                    )}
                </p>
            )}
            {state.status === 'ready' && state.items.length === 0 && (
                <p className={styles.empty}>
                    {t(
                        'venue.owner.editor.venueEventStats.empty',
                        'Todavía no hay datos de tus eventos en este período.'
                    )}
                </p>
            )}
            {state.status === 'ready' && state.items.length > 0 && (
                <div className={styles.tableWrap}>
                    <table className={styles.table}>
                        <thead>
                            <tr>
                                {th(
                                    'event',
                                    t('venue.owner.editor.venueEventStats.colEvent', 'Evento')
                                )}
                                {th(
                                    'when',
                                    t('venue.owner.editor.venueEventStats.colWhen', 'Cuándo')
                                )}
                                {th(
                                    'views',
                                    t(
                                        'venue.owner.editor.venueEventStats.colViews',
                                        'Veces que se mostró'
                                    )
                                )}
                                {th(
                                    'ticketClicks',
                                    t(
                                        'venue.owner.editor.venueEventStats.colTicketClicks',
                                        'Clics en entradas'
                                    )
                                )}
                            </tr>
                        </thead>
                        <tbody>
                            {sorted.map((item) => (
                                <tr key={item.eventId}>
                                    <td className={styles.event}>{item.title}</td>
                                    <td>{resolveWhenLabel({ item, locale })}</td>
                                    <td>
                                        {item.metrics.views.total}
                                        <span className={styles.unique}>
                                            {' · '}
                                            {tPlural(
                                                'venue.owner.editor.venueEventStats.people',
                                                item.metrics.views.unique
                                            )}
                                        </span>
                                    </td>
                                    <td>{item.metrics.ticketClicks.total}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}

/** Human-readable "when" label for one agenda entry, in the active locale. */
function resolveWhenLabel({
    item,
    locale
}: {
    readonly item: ItemRow;
    readonly locale: SupportedLocale;
}): string {
    const { t } = createTranslations(locale);
    if (item.recurrence === 'weekly' && item.weekday !== null) {
        const dayKey = WEEKDAY_I18N_KEYS[item.weekday] ?? 'monday';
        return t(`venue.detail.openingHours.${dayKey}`, dayKey);
    }
    return item.date ? formatEventDay({ date: item.date, locale }) : '';
}
