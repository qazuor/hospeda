/**
 * @file VenueEventsManager.client.tsx
 * @description Owner agenda editor. One whole-document PUT preserves stable ids.
 * The technical entry ceiling, the active-event plan cap and weekly recurrence
 * are separate rules; all three are evaluated against the live local draft.
 */
import {
    isUnlimitedLimit,
    UNLIMITED_LIMIT_VALUE,
    VENUE_EVENTS_MAX_ENTRIES,
    VenueEventsReplacePayloadSchema
} from '@repo/schemas';
import type { JSX } from 'react';
import { useCallback, useEffect, useId, useState } from 'react';
import { EditorSaveBar } from '@/components/account/editor-shell/EditorSaveBar';
import { Repeater } from '@/components/account/ui/Repeater';
import { Section } from '@/components/account/ui/Section';
import type { SaveOutcome } from '@/components/account/ui/use-save-bar';
import { LimitAddonOfferAlert } from '@/components/billing/LimitAddonOfferAlert.client';
import { type ListingPlanGate, useListingPlanGate } from '@/hooks/useListingPlanGate';
import { useSectionVaciar } from '@/hooks/useSectionVaciar';
import { apiClient } from '@/lib/api/client';
import { showConfirmationDialog } from '@/lib/forms/show-confirmation-dialog';
import { sectionHelpId } from '@/lib/help/section-help-id';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { buildUrl } from '@/lib/urls';
import { findInvalidRows } from '@/lib/venue/invalid-rows';
import type { VenueEventLimitPlanOption } from '@/lib/venue/section-upsell-plan';
import { boostedRemovalConfirm, entryHasLiveBoost } from '@/lib/venue/venue-event-boost';
import {
    buildAgendaPayload,
    countCurrent,
    describeAgendaSaveError,
    draftFromRow,
    EMPTY_DRAFT,
    type EventDraft,
    isCompleteEventDraft,
    isTicketUrlValid,
    movedBy,
    summarizeEvent,
    type VenueEventRow
} from '@/lib/venue/venue-event-draft';
import {
    countActiveEventDrafts,
    isActiveEventCapReached,
    resolveVenueEventActivationBlock
} from '@/lib/venue/venue-event-plan';
import {
    classifySuspensionError,
    readSuspendedDateFromResponse
} from '@/lib/venue/venue-event-suspension';
import { VenueEventEntryCard } from './VenueEventEntryCard.client';
import styles from './VenueEventsManager.module.css';
import { VenueEventsPastGroup, VenueEventsReadOnlyList } from './VenueEventsPastGroup.client';
import {
    translateUpsell,
    VenueSectionLockedPanel,
    type VenueSectionState
} from './VenueSectionLockedPanel.client';

const VENUE_EVENTS_ENTITLEMENT = 'manage_venue_events';
const VENUE_EVENTS_UPSELL_COPY = {
    key: 'venue.owner.editor.venueEventsManager.locked',
    fallback: 'Mantener una agenda de eventos está disponible desde el plan {{plan}}.',
    noPlanKey: 'venue.owner.editor.venueEventsManager.lockedNoPlan',
    noPlanFallback: 'Mantener una agenda de eventos está disponible en un plan pago.'
} as const;
const RECURRENCE_UPSELL_COPY = {
    key: 'venue.owner.editor.venueEventsManager.recurrenceLocked',
    fallback: 'Los eventos semanales están disponibles desde el plan {{plan}}.',
    noPlanKey: 'venue.owner.editor.venueEventsManager.recurrenceLockedNoPlan',
    noPlanFallback: 'Los eventos semanales están disponibles en un plan superior.'
} as const;
const RECURRENCE_DRAFT_HELP_COPY = {
    key: 'venue.owner.editor.venueEventsManager.draftByPlanHelp',
    fallback:
        'Podés editarlo o quitarlo. Para publicarlo o reactivarlo necesitás el plan {{plan}}.',
    noPlanKey: 'venue.owner.editor.venueEventsManager.draftByPlanHelpNoPlan',
    noPlanFallback: 'Podés editarlo o quitarlo, pero no publicarlo ni reactivarlo con este plan.'
} as const;

interface EventsEnvelope {
    readonly events: readonly VenueEventRow[];
    readonly limits?: {
        readonly maxActiveEvents: number;
        readonly activeCount: number;
        readonly recurrenceAllowed: boolean;
    };
}

export interface VenueEventsManagerProps {
    readonly listingId: string;
    readonly locale: SupportedLocale;
    readonly weekdayLabels: readonly string[];
    readonly sectionState?: VenueSectionState;
    readonly upsellPlanName?: string | null;
    /** Localized catalog plan that grants weekly recurrence. */
    readonly recurrenceUpsellPlanName?: string | null;
    /** Legacy SSR plan options; cap purchase actions now come from the live add-on catalog. */
    readonly activeLimitOptions?: readonly VenueEventLimitPlanOption[];
}

type PanelState = 'loading' | 'idle' | 'saving';

/** Read a public entitlement key without trusting an unknown API details value. */
function entitlementKeyOf(details: unknown): string | null {
    if (!details || typeof details !== 'object' || !('entitlementKey' in details)) return null;
    const value = (details as Record<string, unknown>).entitlementKey;
    return typeof value === 'string' ? value : null;
}

export function VenueEventsManager({
    listingId,
    locale,
    weekdayLabels,
    sectionState = 'available',
    upsellPlanName,
    recurrenceUpsellPlanName
}: VenueEventsManagerProps): JSX.Element {
    const { t, tPlural } = createTranslations(locale);
    const [entries, setEntries] = useState<EventDraft[]>([]);
    const [savedEntries, setSavedEntries] = useState<readonly EventDraft[]>([]);
    const [state, setState] = useState<PanelState>('loading');
    const [message, setMessage] = useState<string | null>(null);
    const [saveLimitDetails, setSaveLimitDetails] = useState<unknown>(null);
    const [isLocked, setIsLocked] = useState(false);
    const [focusIndex, setFocusIndex] = useState<number | null>(null);
    const [maxActiveEvents, setMaxActiveEvents] = useState<number>(UNLIMITED_LIMIT_VALUE);
    const [recurrenceAllowed, setRecurrenceAllowed] = useState(true);
    const [suspendBusy, setSuspendBusy] = useState(false);
    /** The one event open in the collapsed list, as a position among the live ones. */
    const [openPosition, setOpenPosition] = useState<number | null>(null);
    /** Live rows the last save refused; see the Repeater's `invalidRows`. */
    const [invalidRows, setInvalidRows] = useState<ReadonlySet<number>>(new Set());
    const { gate: readGate } = useListingPlanGate({
        vertical: 'venue',
        entitlementKey: VENUE_EVENTS_ENTITLEMENT
    });
    const isSectionLocked = sectionState === 'locked';
    const lockedGate: Exclude<ListingPlanGate, 'open'> = readGate === 'open' ? 'plan' : readGate;
    const planNoticeId = useId();
    const basePath = `/api/v1/protected/venues/${listingId}/events`;
    const activeCount = countActiveEventDrafts({
        entries,
        now: new Date(),
        recurrenceAllowed
    });
    const unlimited = isUnlimitedLimit({ value: maxActiveEvents });
    const atPlanCap = isActiveEventCapReached({ activeCount, maxActiveEvents });
    const atTechnicalMax = countCurrent(entries) >= VENUE_EVENTS_MAX_ENTRIES;
    const canAddEntry = !atPlanCap && !atTechnicalMax;
    const remaining = unlimited ? 0 : Math.max(0, maxActiveEvents - activeCount);
    const recurrenceDraftHelp = translateUpsell({
        t,
        planName: recurrenceUpsellPlanName,
        ...RECURRENCE_DRAFT_HELP_COPY
    });
    const recurrenceActivationNotice = recurrenceUpsellPlanName
        ? t(
              'venue.owner.editor.venueEventsManager.activationRecurrenceBlocked',
              'Tu plan no incluye eventos recurrentes. Plan: {{plan}}.',
              { plan: recurrenceUpsellPlanName }
          )
        : t(
              'venue.owner.editor.venueEventsManager.activationRecurrenceBlockedNoPlan',
              'Tu plan no incluye eventos recurrentes.'
          );
    const plansHref = buildUrl({
        locale,
        path: PRICING_PAGE_PATH_BY_AUDIENCE.venue
    });

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const result = await apiClient.getProtected<EventsEnvelope>({ path: basePath });
            if (cancelled) return;
            if (result.ok) {
                const loaded = result.data.events.map(draftFromRow);
                setEntries(loaded);
                setSavedEntries(loaded);
                if (result.data.limits) {
                    setMaxActiveEvents(result.data.limits.maxActiveEvents);
                    setRecurrenceAllowed(result.data.limits.recurrenceAllowed);
                }
            }
            setState('idle');
        })();
        return () => {
            cancelled = true;
        };
    }, [basePath]);

    const addEntry = useCallback(() => {
        if (!canAddEntry) return;
        setEntries((prev) => [...prev, { ...EMPTY_DRAFT }]);
    }, [canAddEntry]);

    const duplicateEntry = useCallback(
        (index: number) => {
            const source = entries[index];
            if (!source || !canAddEntry) return;
            const {
                id: _id,
                isPast: _isPast,
                suspendedForDate: _suspendedForDate,
                hasLiveBoost: _hasLiveBoost,
                ...rest
            } = source;
            setEntries([...entries, { ...rest, date: '', isActive: true }]);
            // The copy opens, so its date can take the focus.
            setOpenPosition(entries.filter((entry) => !entry.isPast).length);
            setFocusIndex(entries.length);
        },
        [canAddEntry, entries]
    );

    const removeAllPast = useCallback(async () => {
        const confirmed = await showConfirmationDialog({
            title: t(
                'venue.owner.editor.venueEventsManager.removeAllPastTitle',
                'Borrar eventos pasados'
            ),
            message: t(
                'venue.owner.editor.venueEventsManager.removeAllPastConfirm',
                '¿Borrar todos los eventos pasados? Se quitan al guardar la agenda.'
            ),
            confirmLabel: t(
                'venue.owner.editor.venueEventsManager.removeAllPastConfirmButton',
                'Borrar'
            ),
            cancelLabel: t('common.cancel', 'Cancelar')
        });
        if (confirmed) setEntries((prev) => prev.filter((entry) => !entry.isPast));
    }, [t]);

    useEffect(() => {
        if (focusIndex === null) return;
        document.getElementById(`venue-event-date-${focusIndex}`)?.focus();
        setFocusIndex(null);
    }, [focusIndex]);

    // The refused marks are positions: removing or moving a row invalidates them.
    const removeEntry = useCallback((index: number) => {
        setInvalidRows(new Set());
        setEntries((prev) => prev.filter((_, i) => i !== index));
    }, []);
    const moveEntry = useCallback((index: number, delta: number) => {
        setInvalidRows(new Set());
        setEntries((prev) => {
            const live = prev.flatMap((entry, i) => (entry.isPast ? [] : [i]));
            const position = live.indexOf(index);
            const target = live[position + delta];
            return position < 0 || target === undefined
                ? prev
                : movedBy(prev, index, target - index);
        });
    }, []);

    const patchEntry = useCallback(
        (index: number, patch: Partial<EventDraft>) => {
            setEntries((prev) => {
                const entry = prev[index];
                if (entry && patch.isActive === true) {
                    const block = resolveVenueEventActivationBlock({
                        entry,
                        activeCount: countActiveEventDrafts({
                            entries: prev,
                            now: new Date(),
                            recurrenceAllowed
                        }),
                        maxActiveEvents,
                        recurrenceAllowed
                    });
                    if (block) {
                        setMessage(
                            block === 'recurrence'
                                ? recurrenceActivationNotice
                                : t(
                                      'venue.owner.editor.venueEventsManager.activationLimitBlocked',
                                      'No podés activar otro evento: ya no te quedan lugares.'
                                  )
                        );
                        return prev;
                    }
                }
                setMessage(null);
                return prev.map((current, i) => {
                    if (i !== index) return current;
                    const updated = { ...current, ...patch };
                    return patch.recurrence === 'once'
                        ? { ...updated, isDraftByPlan: false }
                        : updated;
                });
            });
        },
        [maxActiveEvents, recurrenceAllowed, recurrenceActivationNotice, t]
    );

    const setRecurrence = useCallback(
        (index: number, recurrence: 'once' | 'weekly') => {
            if (recurrence === 'weekly' && !recurrenceAllowed) {
                setMessage(
                    translateUpsell({
                        t,
                        planName: recurrenceUpsellPlanName,
                        ...RECURRENCE_UPSELL_COPY
                    })
                );
                return;
            }
            patchEntry(
                index,
                recurrence === 'once' ? { recurrence, weekday: 1 } : { recurrence, date: '' }
            );
        },
        [patchEntry, recurrenceAllowed, recurrenceUpsellPlanName, t]
    );

    /**
     * Suspends or resumes a SAVED event (HOS-2269). The route is a separate call
     * from the agenda PUT, so the answer updates `suspendedForDate` on both the
     * draft and the saved snapshot: the agenda does not turn dirty and saving it
     * later does not send the field.
     */
    const changeSuspension = useCallback(
        async (index: number, action: 'suspend' | 'resume') => {
            const target = entries[index];
            if (!target?.id) return;
            const confirmed = await showConfirmationDialog({
                title:
                    action === 'suspend'
                        ? t(
                              'venue.owner.editor.venueEventsManager.suspendConfirmTitle',
                              'Suspender evento'
                          )
                        : t(
                              'venue.owner.editor.venueEventsManager.resumeConfirmTitle',
                              'Reanudar evento'
                          ),
                message:
                    action === 'suspend'
                        ? t(
                              'venue.owner.editor.venueEventsManager.suspendConfirm',
                              'Se les avisa por correo a quienes tocaron Avisame. Afecta solo a la próxima fecha; el evento vuelve solo.'
                          )
                        : t(
                              'venue.owner.editor.venueEventsManager.resumeConfirm',
                              'Se les avisa por correo a quienes tocaron Avisame que el evento vuelve.'
                          ),
                confirmLabel:
                    action === 'suspend'
                        ? t(
                              'venue.owner.editor.venueEventsManager.suspendConfirmButton',
                              'Suspender'
                          )
                        : t(
                              'venue.owner.editor.venueEventsManager.resumeConfirmButton',
                              'Reanudar'
                          ),
                cancelLabel: t('common.cancel', 'Cancelar'),
                locale
            });
            if (!confirmed) return;
            setSuspendBusy(true);
            setMessage(null);
            const result = await apiClient.postProtected<unknown>({
                path: `${basePath}/${target.id}/${action}`
            });
            setSuspendBusy(false);
            if (!result.ok) {
                const kind = classifySuspensionError(result.error.status);
                setMessage(
                    kind === 'conflict'
                        ? t(
                              'venue.owner.editor.venueEventsManager.suspendErrorConflict',
                              'Este evento ya está suspendido o cambió. Recargá la agenda.'
                          )
                        : kind === 'noNext'
                          ? t(
                                'venue.owner.editor.venueEventsManager.suspendErrorNoNext',
                                'Este evento no tiene una próxima fecha para suspender.'
                            )
                          : kind === 'forbidden'
                            ? t(
                                  'venue.owner.editor.venueEventsManager.suspendErrorForbidden',
                                  'No tenés permiso para suspender este evento.'
                              )
                            : action === 'suspend'
                              ? t(
                                    'venue.owner.editor.venueEventsManager.suspendErrorGeneric',
                                    'No se pudo suspender el evento. Probá de nuevo.'
                                )
                              : t(
                                    'venue.owner.editor.venueEventsManager.resumeErrorGeneric',
                                    'No se pudo reanudar el evento. Probá de nuevo.'
                                )
                );
                return;
            }
            const answered = readSuspendedDateFromResponse(result.data);
            const nextDate = action === 'resume' ? null : (answered ?? null);
            const apply = <T extends EventDraft>(list: readonly T[]): T[] =>
                list.map((entry) =>
                    entry.id === target.id ? { ...entry, suspendedForDate: nextDate } : entry
                );
            setEntries((prev) => apply(prev));
            setSavedEntries((prev) => apply(prev));
            setMessage(
                action === 'suspend'
                    ? t(
                          'venue.owner.editor.venueEventsManager.suspendedOk',
                          'Evento suspendido. Avisamos a quienes tocaron Avisame.'
                      )
                    : t(
                          'venue.owner.editor.venueEventsManager.resumedOk',
                          'Evento reanudado. Avisamos a quienes tocaron Avisame.'
                      )
            );
        },
        [basePath, entries, locale, t]
    );
    const suspendEntry = useCallback(
        (index: number) => changeSuspension(index, 'suspend'),
        [changeSuspension]
    );
    const resumeEntry = useCallback(
        (index: number) => changeSuspension(index, 'resume'),
        [changeSuspension]
    );

    const isDirty = JSON.stringify(entries) !== JSON.stringify(savedEntries);
    const discard = useCallback(() => {
        setEntries([...savedEntries]);
        setMessage(null);
        setInvalidRows(new Set());
    }, [savedEntries]);

    const saveEvents = useCallback(async (): Promise<SaveOutcome> => {
        const badLink = entries
            .filter((entry) => !entry.isPast)
            .findIndex((entry) => !isTicketUrlValid(entry.ticketUrl));
        if (badLink >= 0) {
            setOpenPosition(badLink);
            setMessage(
                t(
                    'venue.owner.editor.venueEventsManager.ticketUrlInvalid',
                    'El link de entradas tiene que empezar con https:// y no puede llevar usuario ni contraseña.'
                )
            );
            return { ok: false };
        }
        setState('saving');
        setMessage(null);
        setSaveLimitDetails(null);
        setInvalidRows(new Set());
        const body = buildAgendaPayload(entries);
        const result = await apiClient.put<EventsEnvelope>({ path: basePath, body });
        setState('idle');
        if (result.ok) {
            setSavedEntries(entries);
            setMessage(t('venue.owner.editor.venueEventsManager.saved', 'Agenda guardada.'));
            return { ok: true };
        }
        const refused = findInvalidRows({
            schema: VenueEventsReplacePayloadSchema,
            payload: body,
            path: ['events'],
            drafts: entries,
            isSent: isCompleteEventDraft
        });
        // The list shows the live entries only: turn entry indexes into positions.
        const live = entries.flatMap((entry, index) => (entry.isPast ? [] : [index]));
        setInvalidRows(new Set(live.flatMap((index, at) => (refused.has(index) ? [at] : []))));
        if (result.error.code === 'LIMIT_REACHED') {
            setSaveLimitDetails(
                result.error.details ?? {
                    limitKey: 'max_venue_active_events',
                    currentCount: activeCount,
                    maxAllowed: maxActiveEvents
                }
            );
            return { ok: false };
        }
        if (result.error.code === 'ENTITLEMENT_REQUIRED') {
            const entitlementKey = entitlementKeyOf(result.error.details);
            if (entitlementKey === 'venue_event_recurrence') {
                const text = translateUpsell({
                    t,
                    planName: recurrenceUpsellPlanName,
                    ...RECURRENCE_UPSELL_COPY
                });
                setMessage(text);
                return { ok: false, message: text };
            }
            setIsLocked(true);
            setMessage(
                translateUpsell({ t, planName: upsellPlanName, ...VENUE_EVENTS_UPSELL_COPY })
            );
            return { ok: false };
        }
        const specific =
            result.error.status === 400
                ? describeAgendaSaveError({ message: result.error.message, entries, t })
                : null;
        return {
            ok: false,
            message:
                specific ??
                t(
                    'venue.owner.editor.venueEventsManager.saveError',
                    'No se pudo guardar la agenda.'
                )
        };
    }, [
        activeCount,
        basePath,
        entries,
        maxActiveEvents,
        recurrenceUpsellPlanName,
        t,
        upsellPlanName
    ]);

    const clearEvents = useCallback(async (): Promise<boolean> => {
        setState('saving');
        setMessage(null);
        const result = await apiClient.put<EventsEnvelope>({
            path: basePath,
            body: { events: [] }
        });
        setState('idle');
        if (!result.ok) {
            setMessage(
                t('venue.owner.editor.lockedSection.vaciarError', 'No se pudo vaciar la sección.')
            );
            return false;
        }
        setEntries([]);
        setSavedEntries([]);
        setMessage(t('venue.owner.editor.lockedSection.vaciarSuccess', 'Se vació la sección.'));
        return true;
    }, [basePath, t]);
    const vaciar = useSectionVaciar({ clear: clearEvents });

    const liveIndexes = entries.flatMap((entry, i) => (entry.isPast ? [] : [i]));
    const pastIndexes = entries.flatMap((entry, i) => (entry.isPast ? [i] : []));
    const newEntry = t('venue.owner.editor.venueEventsManager.newEntry', 'Nuevo evento');
    const limitNotice = atTechnicalMax
        ? tPlural('venue.owner.editor.venueEventsManager.maxReached', VENUE_EVENTS_MAX_ENTRIES, {
              max: VENUE_EVENTS_MAX_ENTRIES
          })
        : null;

    return (
        <Section
            id="editor-venue-events"
            helpId={sectionHelpId({ vertical: 'venue', slug: 'eventos' })}
            title={t('venue.owner.editor.venueEventsManager.title', 'Agenda del local')}
        >
            <div className={styles.panel}>
                <p className={styles.intro}>
                    {t(
                        'venue.owner.editor.venueEventsManager.intro',
                        'Contale a tus comensales cuándo pasa algo en tu local: música en vivo, happy hour, la promo de los martes.'
                    )}
                </p>
                {isSectionLocked ? (
                    <VenueSectionLockedPanel
                        id={planNoticeId}
                        gate={lockedGate}
                        locale={locale}
                        messageKey="venue.owner.editor.venueEventsManager.locked"
                        messageFallback="Mantener una agenda de eventos está disponible desde el plan {{plan}}."
                        noPlanMessageFallback="Mantener una agenda de eventos está disponible en un plan pago."
                        planName={upsellPlanName}
                        preTrialMessageKey="venue.owner.editor.venueEventsManager.lockedPreTrial"
                        preTrialMessageFallback="La agenda de eventos se habilita cuando publiques tu ficha."
                        sectionLabel={t(
                            'venue.owner.editor.venueEventsManager.title',
                            'Agenda del local'
                        )}
                        hasData={entries.length > 0}
                        vaciar={vaciar}
                    >
                        {entries.length === 0 ? (
                            <p className={styles.intro}>
                                {t(
                                    'venue.owner.editor.lockedSection.empty',
                                    'No hay datos cargados en esta sección.'
                                )}
                            </p>
                        ) : (
                            <VenueEventsReadOnlyList
                                locale={locale}
                                entries={entries}
                                t={t}
                                weekdayLabels={weekdayLabels}
                            />
                        )}
                    </VenueSectionLockedPanel>
                ) : (
                    <>
                        <p className={styles.intro}>
                            {unlimited
                                ? t(
                                      'venue.owner.editor.venueEventsManager.activeUnlimited',
                                      'Eventos activos: {{count}} (sin tope)',
                                      { count: activeCount }
                                  )
                                : t(
                                      'venue.owner.editor.venueEventsManager.activeCount',
                                      'Eventos activos: {{count}} de {{max}}',
                                      { count: activeCount, max: maxActiveEvents }
                                  )}
                        </p>
                        {unlimited ? null : (
                            <p className={styles.intro}>
                                {tPlural(
                                    'venue.owner.editor.venueEventsManager.remaining',
                                    remaining
                                )}
                            </p>
                        )}
                        {!unlimited && atPlanCap && !saveLimitDetails ? (
                            <LimitAddonOfferAlert
                                locale={locale}
                                vertical="venue"
                                details={{
                                    limitKey: 'max_venue_active_events',
                                    currentCount: activeCount,
                                    maxAllowed: maxActiveEvents
                                }}
                            />
                        ) : null}
                        {!unlimited && activeCount > maxActiveEvents ? (
                            <p className={styles.readOnlyNote}>
                                {tPlural(
                                    'venue.owner.editor.venueEventsManager.downgradeNotice',
                                    maxActiveEvents
                                )}
                            </p>
                        ) : null}
                        <Repeater
                            locale={locale}
                            label={t(
                                'venue.owner.editor.venueEventsManager.title',
                                'Agenda del local'
                            )}
                            items={liveIndexes}
                            getKey={(entryIndex) => `event-${entryIndex}`}
                            getItemLabel={(entryIndex) => entries[entryIndex]?.title || newEntry}
                            disabled={isLocked || state === 'loading'}
                            // P-044: one event open at a time; the list stays short.
                            collapsible
                            invalidRows={invalidRows}
                            openIndex={openPosition}
                            onOpenIndexChange={setOpenPosition}
                            getItemSummary={(entryIndex) => {
                                const entry = entries[entryIndex];
                                return entry
                                    ? summarizeEvent({ entry, locale, t, weekdayLabels })
                                    : null;
                            }}
                            onMove={(position, delta) => {
                                const entryIndex = liveIndexes[position];
                                if (entryIndex !== undefined) moveEntry(entryIndex, delta);
                            }}
                            onRemove={(position) => {
                                const entryIndex = liveIndexes[position];
                                if (entryIndex !== undefined) removeEntry(entryIndex);
                            }}
                            // HOS-2288 (AC-15): an event with a live paid boost loses it, without
                            // refund, when removed: say so in the Repeater's own confirmation.
                            getRemoveConfirm={(entryIndex) =>
                                entryHasLiveBoost({ entry: entries[entryIndex] })
                                    ? boostedRemovalConfirm({ t })
                                    : undefined
                            }
                            onAdd={addEntry}
                            canAdd={canAddEntry}
                            addLabel={t(
                                'venue.owner.editor.venueEventsManager.addEntry',
                                'Agregar evento'
                            )}
                            renderItem={(entryIndex) => {
                                const entry = entries[entryIndex];
                                if (!entry) return null;
                                const block = resolveVenueEventActivationBlock({
                                    entry,
                                    activeCount,
                                    maxActiveEvents,
                                    recurrenceAllowed
                                });
                                return (
                                    <VenueEventEntryCard
                                        entry={entry}
                                        index={entryIndex}
                                        locale={locale}
                                        t={t}
                                        weekdayLabels={weekdayLabels}
                                        onPatch={patchEntry}
                                        onSetRecurrence={setRecurrence}
                                        recurrenceAllowed={recurrenceAllowed}
                                        recurrencePlanName={recurrenceUpsellPlanName}
                                        plansHref={plansHref}
                                        onSuspend={suspendEntry}
                                        onResume={resumeEntry}
                                        suspendBusy={suspendBusy}
                                        activationDisabled={block !== null}
                                        activationHint={
                                            block === 'recurrence'
                                                ? recurrenceDraftHelp
                                                : block === 'limit'
                                                  ? t(
                                                        'venue.owner.editor.venueEventsManager.activationLimitBlocked',
                                                        'No podés activar otro evento: ya no te quedan lugares.'
                                                    )
                                                  : null
                                        }
                                    />
                                );
                            }}
                        />
                        {limitNotice ? <p className={styles.intro}>{limitNotice}</p> : null}
                        <VenueEventsPastGroup
                            locale={locale}
                            entries={entries}
                            pastIndexes={pastIndexes}
                            atMax={!canAddEntry}
                            t={t}
                            tPlural={tPlural}
                            onDuplicate={duplicateEntry}
                            onRemove={removeEntry}
                            onRemoveAll={removeAllPast}
                        />
                        <EditorSaveBar
                            locale={locale}
                            isDirty={isDirty}
                            onSave={saveEvents}
                            onDiscard={discard}
                        />
                    </>
                )}
                {saveLimitDetails ? (
                    <LimitAddonOfferAlert
                        locale={locale}
                        vertical="venue"
                        tone="danger"
                        details={saveLimitDetails}
                    />
                ) : null}
                {message ? (
                    <p
                        className={styles.message}
                        role="status"
                    >
                        {message}
                    </p>
                ) : null}
            </div>
        </Section>
    );
}
