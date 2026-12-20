/**
 * @file VenueEventsSection.client.tsx
 * @description The venue editor's events page as one island with a tab pair:
 * «Agenda» (the `VenueEventsManager` document editor) and «Estadísticas» (the
 * per-event stats table, HOS-2265). The tab keeps the two views in one editor
 * section instead of adding a new section to the registry (spec 6.4).
 *
 * A third tab, «Lista de invitados» (HOS-2274), exists only for a venue whose
 * `guestList` section is not `absent` (the nightlife business line). It is a tab
 * and not an editor page of its own for the same reason: the section is
 * `unreleased` in the editor registry and lives inside this page.
 */

import { type JSX, useState } from 'react';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import type { VenueEventLimitPlanOption } from '@/lib/venue/section-upsell-plan';
import { VenueEventStatsTable } from './VenueEventStatsTable.client';
import { VenueEventsManager } from './VenueEventsManager.client';
import styles from './VenueEventsSection.module.css';
import { VenueGuestListManager } from './VenueGuestListManager.client';
import type { VenueSectionState } from './VenueSectionLockedPanel.client';

/** Props for {@link VenueEventsSection}. */
export interface VenueEventsSectionProps {
    readonly listingId: string;
    readonly locale: SupportedLocale;
    readonly weekdayLabels: readonly string[];
    readonly sectionState?: VenueSectionState;
    readonly upsellPlanName?: string | null;
    readonly recurrenceUpsellPlanName?: string | null;
    readonly activeLimitOptions?: readonly VenueEventLimitPlanOption[];
    /** First venue plan in catalog order that grants `venue_event_stats`. */
    readonly eventStatsUpsellPlanName?: string | null;
    /**
     * State of the `guestList` section (HOS-2274). `absent` (the default) hides the
     * tab: only a venue with the nightlife business line has the section.
     */
    readonly guestListState?: 'absent' | VenueSectionState;
    /** First venue plan in catalog order that grants `venue_guest_list`. */
    readonly guestListUpsellPlanName?: string | null;
}

/**
 * Tabbed container for the agenda editor and its statistics panel.
 */
export function VenueEventsSection({
    listingId,
    locale,
    weekdayLabels,
    sectionState = 'available',
    upsellPlanName,
    recurrenceUpsellPlanName,
    activeLimitOptions = [],
    eventStatsUpsellPlanName,
    guestListState = 'absent',
    guestListUpsellPlanName
}: VenueEventsSectionProps): JSX.Element {
    const { t } = createTranslations(locale);
    const [tab, setTab] = useState<'agenda' | 'stats' | 'guestList'>('agenda');

    return (
        <div className={styles.root}>
            <div
                className={styles.tabs}
                role="tablist"
                aria-label={t(
                    'venue.owner.editor.venueEventStats.title',
                    'Estadísticas de tus eventos'
                )}
            >
                <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'agenda'}
                    className={tab === 'agenda' ? styles.tabActive : styles.tab}
                    onClick={() => setTab('agenda')}
                >
                    {t('venue.owner.editor.venueEventStats.tabAgenda', 'Agenda')}
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'stats'}
                    className={tab === 'stats' ? styles.tabActive : styles.tab}
                    onClick={() => setTab('stats')}
                >
                    {t('venue.owner.editor.venueEventStats.tabStats', 'Estadísticas')}
                </button>
                {guestListState === 'absent' ? null : (
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab === 'guestList'}
                        className={tab === 'guestList' ? styles.tabActive : styles.tab}
                        onClick={() => setTab('guestList')}
                    >
                        {t('venue.guestList.owner.tab', 'Lista de invitados')}
                    </button>
                )}
            </div>

            {tab === 'agenda' ? (
                <VenueEventsManager
                    listingId={listingId}
                    locale={locale}
                    weekdayLabels={weekdayLabels}
                    sectionState={sectionState}
                    upsellPlanName={upsellPlanName}
                    recurrenceUpsellPlanName={recurrenceUpsellPlanName}
                    activeLimitOptions={activeLimitOptions}
                />
            ) : tab === 'guestList' && guestListState !== 'absent' ? (
                <VenueGuestListManager
                    listingId={listingId}
                    locale={locale}
                    weekdayLabels={weekdayLabels}
                    sectionState={guestListState}
                    upsellPlanName={guestListUpsellPlanName}
                />
            ) : (
                <VenueEventStatsTable
                    listingId={listingId}
                    locale={locale}
                    unlockingPlanName={eventStatsUpsellPlanName ?? null}
                />
            )}
        </div>
    );
}
