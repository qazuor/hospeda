/**
 * @file VenueGuestListManager.client.tsx
 * @description Owner panel of the venue guest lists, one card per saved agenda
 * event (HOS-2274). It lives as a tab of `VenueEventsSection`, next to
 * `VenueEventsManager`.
 *
 * ## Gating
 *
 * The page resolves the `guestList` section state. `absent` (a venue with no
 * nightlife line) never reaches this component: the tab is not rendered. When
 * the state is `locked` (the plan lacks `venue_guest_list`, or it was lost
 * after a downgrade) the shared `VenueSectionLockedPanel` renders the upsell and,
 * under it, the read-only cards: lists that already exist can be read, marked
 * and exported, but no list is opened and no capacity is raised.
 *
 * The events come from `GET /protected/venues/:id/events`, the same read the
 * agenda manager uses. An event that was never saved has no id and so no list.
 */

import type { JSX } from 'react';
import { useEffect, useId, useState } from 'react';
import { Section } from '@/components/account/ui/Section';
import type { SectionVaciarState } from '@/hooks/useSectionVaciar';
import { apiClient } from '@/lib/api/client';
import { sectionHelpId } from '@/lib/help/section-help-id';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import type { VenueEventRow } from '@/lib/venue/venue-event-draft';
import { VenueGuestListEventCard } from './VenueGuestListEventCard.client';
import styles from './VenueGuestListManager.module.css';
import { VenueSectionLockedPanel, type VenueSectionState } from './VenueSectionLockedPanel.client';

/** The locked panel never offers "Vaciar" here (`hasData` is false); this is its inert state. */
const NO_VACIAR: SectionVaciarState = {
    isDialogOpen: false,
    isBusy: false,
    request: () => undefined,
    confirm: () => undefined,
    cancel: () => undefined
};

type LoadState =
    | { readonly kind: 'loading' }
    | { readonly kind: 'error' }
    | { readonly kind: 'ready'; readonly events: readonly VenueEventRow[] };

/** Props for {@link VenueGuestListManager}. */
export interface VenueGuestListManagerProps {
    readonly listingId: string;
    readonly locale: SupportedLocale;
    /** Localized weekday names, Sunday first. */
    readonly weekdayLabels: readonly string[];
    readonly sectionState?: VenueSectionState;
    /** Localized cheapest catalog plan that grants `venue_guest_list`, when one exists. */
    readonly upsellPlanName?: string | null;
}

/**
 * The guest list panel of a venue.
 *
 * @param props - See {@link VenueGuestListManagerProps}.
 */
export function VenueGuestListManager({
    listingId,
    locale,
    weekdayLabels,
    sectionState = 'available',
    upsellPlanName
}: VenueGuestListManagerProps): JSX.Element {
    const { t } = createTranslations(locale);
    const noticeId = useId();
    const [state, setState] = useState<LoadState>({ kind: 'loading' });
    const locked = sectionState === 'locked';

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const result = await apiClient.getProtected<{
                readonly events: readonly VenueEventRow[];
            }>({
                path: `/api/v1/protected/venues/${listingId}/events`
            });
            if (cancelled) return;
            setState(result.ok ? { kind: 'ready', events: result.data.events } : { kind: 'error' });
        })();
        return () => {
            cancelled = true;
        };
    }, [listingId]);

    const title = t('venue.guestList.owner.tab', 'Lista de invitados');
    const cards =
        state.kind === 'ready' ? (
            state.events.length === 0 ? (
                <p className={styles.muted}>
                    {t(
                        'venue.guestList.owner.noEvents',
                        'Primero guardá un evento en la agenda para poder abrirle una lista.'
                    )}
                </p>
            ) : (
                <div className={styles.cards}>
                    {state.events.map((event) => (
                        <VenueGuestListEventCard
                            key={event.id}
                            listingId={listingId}
                            locale={locale}
                            event={event}
                            weekdayLabels={weekdayLabels}
                            readOnly={locked}
                        />
                    ))}
                </div>
            )
        ) : state.kind === 'error' ? (
            <p
                className={styles.muted}
                role="alert"
            >
                {t('venue.guestList.owner.loadError', 'No pudimos cargar la lista de invitados.')}
            </p>
        ) : null;

    return (
        <Section
            id="editor-venue-guest-list"
            helpId={sectionHelpId({ vertical: 'venue', slug: 'eventos' })}
            title={title}
        >
            <div className={styles.panel}>
                <p className={styles.muted}>
                    {t(
                        'venue.guestList.owner.intro',
                        'Armá una lista por evento: tus clientes se anotan desde tu ficha y vos ves nombre y cantidad de personas, nunca el email.'
                    )}
                </p>
                {locked ? (
                    <VenueSectionLockedPanel
                        id={noticeId}
                        gate="plan"
                        locale={locale}
                        messageKey="venue.guestList.owner.locked"
                        messageFallback="La lista de invitados está disponible desde el plan {{plan}}."
                        noPlanMessageFallback="La lista de invitados está disponible en un plan superior."
                        planName={upsellPlanName}
                        preTrialMessageKey="venue.guestList.owner.lockedPreTrial"
                        preTrialMessageFallback="La lista de invitados se habilita cuando publiques tu ficha."
                        sectionLabel={title}
                        hasData={false}
                        vaciar={NO_VACIAR}
                        testId="venue-guest-list-locked"
                    >
                        {cards}
                    </VenueSectionLockedPanel>
                ) : (
                    cards
                )}
            </div>
        </Section>
    );
}
