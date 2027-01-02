/**
 * @file VenueReservationsPanel.client.tsx
 * @description The venue owner's reservation panel (HOS-2275): one service day
 * at a time, the requests grouped by arrival time, a counter of the pending ones
 * and the actions each status admits (accept, reject with an optional reason,
 * cancel, mark attended, mark no-show).
 *
 * Privacy: the panel NEVER shows the guest's email; the API does not send it.
 * The owner reaches the guest on the phone they typed. A per-guest counter of
 * earlier no-shows at this venue is shown, with no automatic consequence.
 *
 * Downgrade (spec 6.4): when the plan no longer includes reservations the
 * panel stays readable and the existing reservations stay actionable; it only
 * says that new requests are no longer accepted. The plan is read the way the
 * other owner islands read it (`useListingPlanGate`), which fails open.
 *
 * @module components/account/reservations/VenueReservationsPanel
 */

import { ChevronLeftIcon, ChevronRightIcon } from '@repo/icons';
import { EntitlementKeyEnum } from '@repo/schemas';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
    Button,
    EmptyState,
    ErrorState,
    LockedState,
    StatusPill,
    Textarea,
    TextInput
} from '@/components/account/ui';
import { useListingPlanGate } from '@/hooks/useListingPlanGate';
import { translateApiError } from '@/lib/api-errors';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { buildUrl } from '@/lib/urls';
import {
    arDateOf,
    groupByArrivalTime,
    OWNER_ACTIONS_WITH_REASON,
    type OwnerAction,
    type OwnerReservation,
    ownerActionsFor,
    RESERVATION_STATUS_TONE,
    readReservationReason,
    reservationStatusKey,
    shiftServiceDate
} from '@/lib/venue-reservations/reservation-view';
import {
    applyOwnerAction,
    listReservationDay,
    type ReservationDay
} from '@/lib/venue-reservations/reservations-api';
import { ReservationBadges } from './ReservationBadges';
import styles from './VenueReservationsPanel.module.css';

const NOTE_MAX = 300;

/** Props of {@link VenueReservationsPanel}. */
export interface VenueReservationsPanelProps {
    /** Venue listing id. */
    readonly venueId: string;
    /** Active locale. */
    readonly locale: SupportedLocale;
}

type LoadState =
    | { readonly kind: 'loading' }
    | { readonly kind: 'error' }
    | { readonly kind: 'ready'; readonly day: ReservationDay };

/** Maps an owner action to its i18n key under `venue.reservations.panel.actions`. */
const ACTION_KEY: Readonly<Record<OwnerAction, string>> = {
    accept: 'accept',
    reject: 'reject',
    cancel: 'cancel',
    'check-in': 'checkIn',
    'no-show': 'noShow'
};

/**
 * The owner's day view of reservations.
 *
 * @param props - See {@link VenueReservationsPanelProps}.
 */
export function VenueReservationsPanel({ venueId, locale }: VenueReservationsPanelProps) {
    const { t, tPlural } = createTranslations(locale);
    const dayInputId = useId();
    const { gate } = useListingPlanGate({
        vertical: 'venue',
        entitlementKey: EntitlementKeyEnum.VENUE_RESERVATIONS
    });
    const [date, setDate] = useState(() => arDateOf({ instant: new Date() }));
    // Attendance is only marked from the reservation day on (Argentina time); the API refuses it
    // earlier with `TOO_EARLY_TO_MARK`.
    const beforeServiceDay = date > arDateOf({ instant: new Date() });
    const [state, setState] = useState<LoadState>({ kind: 'loading' });
    const [busyId, setBusyId] = useState<string | null>(null);
    /** The row and action waiting for its optional reason (reject, cancel). */
    const [asking, setAsking] = useState<{ id: string; action: OwnerAction } | null>(null);
    const [reason, setReason] = useState('');
    const [feedback, setFeedback] = useState<string | null>(null);
    /** HOS-2278: show only the requests flagged as a birthday. */
    const [onlyBirthday, setOnlyBirthday] = useState(false);
    const requestRef = useRef(0);

    const load = useCallback(async () => {
        const ticket = ++requestRef.current;
        setState({ kind: 'loading' });
        const result = await listReservationDay({ venueId, date });
        if (ticket !== requestRef.current) return;
        setState(result.ok ? { kind: 'ready', day: result.data } : { kind: 'error' });
    }, [venueId, date]);

    useEffect(() => {
        void load();
    }, [load]);

    const run = useCallback(
        async ({ id, action, note }: { id: string; action: OwnerAction; note?: string }) => {
            setBusyId(id);
            setFeedback(null);
            const result = await applyOwnerAction({
                venueId,
                reservationId: id,
                action,
                note
            });
            setBusyId(null);
            setAsking(null);
            setReason('');
            if (result.ok) {
                await load();
                return;
            }
            const knownReason = readReservationReason({ error: result.error });
            setFeedback(
                translateApiError({
                    error: { ...result.error, ...(knownReason ? { reason: knownReason } : {}) },
                    locale,
                    fallback: t('venue.reservations.panel.actionFailed')
                })
            );
            // The row changed under the owner (expired, cancelled by the guest): show the truth.
            if (knownReason === 'INVALID_TRANSITION') await load();
        },
        [load, locale, t, venueId]
    );

    const onAction = (reservation: OwnerReservation, action: OwnerAction) => {
        if (OWNER_ACTIONS_WITH_REASON.includes(action)) {
            setAsking({ id: reservation.id, action });
            setReason('');
            return;
        }
        void run({ id: reservation.id, action });
    };

    // Every upcoming date, not only the selected one; `??` covers an API older than the web.
    const pendingDays = state.kind === 'ready' ? (state.day.pendingByDate ?? []) : [];
    const pendingTotal = pendingDays.reduce((sum, day) => sum + day.count, 0);

    const visibleItems =
        state.kind === 'ready'
            ? state.day.items.filter((item) => !onlyBirthday || item.isBirthday === true)
            : [];

    return (
        <div className={styles.panel}>
            {gate === 'plan' && (
                <div data-testid="reservations-read-only">
                    <LockedState
                        locale={locale}
                        reason={{
                            kind: 'plan',
                            feature: t('venue.reservations.settings.title'),
                            description: t('venue.reservations.panel.readOnly'),
                            plans: [],
                            plansHref: buildUrl({
                                locale,
                                path: PRICING_PAGE_PATH_BY_AUDIENCE.venue
                            })
                        }}
                    />
                </div>
            )}

            <div className={styles.dayBar}>
                <Button
                    size="lg"
                    variant="secondary"
                    aria-label={t('venue.reservations.panel.previousDay')}
                    onClick={() =>
                        setDate((current) => shiftServiceDate({ date: current, days: -1 }))
                    }
                >
                    <ChevronLeftIcon
                        size="sm"
                        aria-hidden="true"
                    />
                    <span className={styles.dayButtonText}>
                        {t('venue.reservations.panel.previousDay')}
                    </span>
                </Button>
                <div className={styles.dayLabel}>
                    <label htmlFor={dayInputId}>{t('venue.reservations.panel.day')}</label>
                    <TextInput
                        id={dayInputId}
                        type="date"
                        className={styles.dayInput}
                        value={date}
                        onChange={(event) => event.target.value && setDate(event.target.value)}
                    />
                </div>
                <Button
                    size="lg"
                    variant="secondary"
                    aria-label={t('venue.reservations.panel.nextDay')}
                    onClick={() =>
                        setDate((current) => shiftServiceDate({ date: current, days: 1 }))
                    }
                >
                    <span className={styles.dayButtonText}>
                        {t('venue.reservations.panel.nextDay')}
                    </span>
                    <ChevronRightIcon
                        size="sm"
                        aria-hidden="true"
                    />
                </Button>
            </div>

            <div
                role="status"
                aria-live="polite"
                className={styles.live}
            >
                {state.kind === 'ready' && (
                    <strong data-testid="reservations-pending-count">
                        {tPlural('venue.reservations.panel.pendingCount', pendingTotal)}
                    </strong>
                )}
                {feedback && <span className={styles.feedback}>{feedback}</span>}
            </div>

            {pendingDays.length > 0 && (
                <nav
                    className={styles.actions}
                    aria-label={t('venue.reservations.panel.pendingDays')}
                >
                    {pendingDays.map((day) => (
                        <Button
                            key={day.date}
                            size="sm"
                            variant={day.date === date ? 'primary' : 'secondary'}
                            aria-current={day.date === date ? 'date' : undefined}
                            onClick={() => setDate(day.date)}
                        >
                            {formatDate({
                                date: day.date,
                                locale,
                                options: {
                                    weekday: 'short',
                                    day: 'numeric',
                                    month: 'short',
                                    timeZone: 'UTC'
                                }
                            })}
                            {` (${day.count})`}
                        </Button>
                    ))}
                </nav>
            )}

            <label className={styles.filter}>
                <input
                    type="checkbox"
                    checked={onlyBirthday}
                    onChange={(event) => setOnlyBirthday(event.target.checked)}
                />{' '}
                {t('venue.birthday.panel.filter')}
            </label>

            <p className={styles.privacy}>{t('venue.reservations.panel.noEmailNote')}</p>

            {state.kind === 'loading' && <p>{t('venue.reservations.panel.loading')}</p>}
            {state.kind === 'error' && (
                <ErrorState
                    locale={locale}
                    onRetry={load}
                    title={t('venue.reservations.panel.errorTitle')}
                    description={t('venue.reservations.panel.errorDescription')}
                />
            )}
            {state.kind === 'ready' && visibleItems.length === 0 && (
                <EmptyState title={t('venue.reservations.panel.empty')} />
            )}
            {state.kind === 'ready' &&
                groupByArrivalTime({ items: visibleItems }).map((group) => (
                    <section
                        key={group.time}
                        className={styles.group}
                        aria-labelledby={`arrival-${group.time}`}
                    >
                        <h3
                            id={`arrival-${group.time}`}
                            className={styles.groupTitle}
                        >
                            {t('venue.reservations.panel.groupTime', undefined, {
                                time: group.time
                            })}
                        </h3>
                        <ul className={styles.list}>
                            {group.items.map((reservation) => {
                                const actions = ownerActionsFor({ status: reservation.status });
                                const waiting =
                                    asking?.id === reservation.id ? asking.action : null;
                                const busy = busyId === reservation.id;
                                return (
                                    <li
                                        key={reservation.id}
                                        className={styles.item}
                                        data-testid={`reservation-${reservation.id}`}
                                    >
                                        <div className={styles.itemHead}>
                                            <strong>{reservation.contactName ?? '—'}</strong>
                                            <StatusPill
                                                tone={RESERVATION_STATUS_TONE[reservation.status]}
                                            >
                                                {t(
                                                    reservationStatusKey({
                                                        status: reservation.status
                                                    })
                                                )}
                                            </StatusPill>
                                        </div>
                                        <p className={styles.meta}>
                                            {t(`venue.reservations.kinds.${reservation.kind}`)}
                                            {' · '}
                                            {tPlural(
                                                'venue.reservations.panel.people',
                                                reservation.partySize
                                            )}
                                            {' · '}
                                            {t('venue.reservations.panel.code', undefined, {
                                                code: reservation.shortCode
                                            })}
                                        </p>
                                        <ReservationBadges
                                            locale={locale}
                                            reservation={reservation}
                                        />
                                        {reservation.contactPhone && (
                                            <p className={styles.meta}>
                                                {t('venue.reservations.panel.phone')}:{' '}
                                                <a href={`tel:${reservation.contactPhone}`}>
                                                    {reservation.contactPhoneDisplay ??
                                                        reservation.contactPhone}
                                                </a>
                                            </p>
                                        )}
                                        {reservation.note && (
                                            <p className={styles.meta}>
                                                {t('venue.reservations.panel.note')}:{' '}
                                                {reservation.note}
                                            </p>
                                        )}
                                        {reservation.decisionNote && (
                                            <p className={styles.meta}>
                                                {t('venue.reservations.panel.decisionNote')}:{' '}
                                                {reservation.decisionNote}
                                            </p>
                                        )}
                                        {reservation.noShowCount > 0 && (
                                            <p className={styles.noShows}>
                                                {tPlural(
                                                    'venue.reservations.panel.noShowCount',
                                                    reservation.noShowCount
                                                )}
                                            </p>
                                        )}

                                        {waiting ? (
                                            <div className={styles.reason}>
                                                <Textarea
                                                    aria-label={t(
                                                        'venue.reservations.panel.reason.label'
                                                    )}
                                                    placeholder={t(
                                                        'venue.reservations.panel.reason.label'
                                                    )}
                                                    value={reason}
                                                    limit={NOTE_MAX}
                                                    locale={locale}
                                                    onChange={(event) =>
                                                        setReason(event.target.value)
                                                    }
                                                />
                                                <div className={styles.actions}>
                                                    <Button
                                                        size="sm"
                                                        variant="danger"
                                                        loading={busy}
                                                        onClick={() =>
                                                            void run({
                                                                id: reservation.id,
                                                                action: waiting,
                                                                note: reason.trim() || undefined
                                                            })
                                                        }
                                                    >
                                                        {waiting === 'reject'
                                                            ? t(
                                                                  'venue.reservations.panel.reason.confirmReject'
                                                              )
                                                            : t(
                                                                  'venue.reservations.panel.reason.confirmCancel'
                                                              )}
                                                    </Button>
                                                    <Button
                                                        size="sm"
                                                        variant="secondary"
                                                        disabled={busy}
                                                        onClick={() => setAsking(null)}
                                                    >
                                                        {t('venue.reservations.panel.reason.back')}
                                                    </Button>
                                                </div>
                                            </div>
                                        ) : (
                                            actions.length > 0 && (
                                                <div className={styles.actions}>
                                                    {actions.map((action) => (
                                                        <Button
                                                            key={action}
                                                            size="sm"
                                                            variant={
                                                                action === 'accept'
                                                                    ? 'primary'
                                                                    : 'secondary'
                                                            }
                                                            disabled={
                                                                busy ||
                                                                (action === 'check-in' &&
                                                                    beforeServiceDay)
                                                            }
                                                            onClick={() =>
                                                                onAction(reservation, action)
                                                            }
                                                        >
                                                            {t(
                                                                `venue.reservations.panel.actions.${ACTION_KEY[action]}`
                                                            )}
                                                        </Button>
                                                    ))}
                                                    {beforeServiceDay &&
                                                    actions.includes('check-in') ? (
                                                        <p className={styles.reason}>
                                                            {t('venue.reservations.panel.tooEarly')}
                                                        </p>
                                                    ) : null}
                                                </div>
                                            )
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    </section>
                ))}
        </div>
    );
}
