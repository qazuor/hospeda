/**
 * @file MyReservationsList.client.tsx
 * @description "Mi cuenta -> Mis reservas" (HOS-2275): the guest's own table and
 * VIP reservations, each with its status (in colour AND in words), the short
 * code, the venue and a cancel control.
 *
 * The page renders the first read on the server and hands it over; this island
 * owns cancelling and re-reading. Cancelling is only offered until 2 hours before
 * the arrival (`canGuestCancel`), and the API remains the authority: a
 * `409 TOO_LATE_TO_CANCEL` closes the control on that row and says why.
 *
 * @module components/account/reservations/MyReservationsList
 */

import { type ReactNode, useCallback, useState } from 'react';
import {
    Alert,
    Button,
    DataList,
    EmptyState,
    ErrorState,
    ListRow,
    Section,
    StatusPill
} from '@/components/account/ui';
import { translateApiError } from '@/lib/api-errors';
import { formatDate } from '@/lib/format-utils';
import { parseCalendarDate } from '@/lib/host/benefit-usage-view';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import {
    canGuestCancel,
    type GuestReservation,
    isTooLateToCancel,
    RESERVATION_STATUS_TONE,
    readReservationReason,
    reservationStatusKey
} from '@/lib/venue-reservations/reservation-view';
import { cancelMyReservation, listMyReservations } from '@/lib/venue-reservations/reservations-api';
import { GroupOrganizerPanel } from './GroupOrganizerPanel';
import styles from './MyReservationsList.module.css';

/** Props of {@link MyReservationsList}. */
export interface MyReservationsListProps {
    /** Active locale. */
    readonly locale: SupportedLocale;
    /** The reservations the page read on the server. */
    readonly initialItems: readonly GuestReservation[];
    /** The server read failed: show the error state with a retry, never an empty list. */
    readonly loadFailed: boolean;
}

/**
 * Lists the guest's reservations and lets them cancel the open ones.
 *
 * @param props - See {@link MyReservationsListProps}.
 */
export function MyReservationsList({ locale, initialItems, loadFailed }: MyReservationsListProps) {
    const { t, tPlural } = createTranslations(locale);
    const [items, setItems] = useState<readonly GuestReservation[]>(initialItems);
    const [failed, setFailed] = useState(loadFailed);
    const [confirmingId, setConfirmingId] = useState<string | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);
    /** Rows the API refused to cancel because the 2 hour cutoff already passed. */
    const [closedIds, setClosedIds] = useState<ReadonlySet<string>>(new Set());
    const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
        null
    );
    const [now] = useState(() => new Date());

    const reload = useCallback(async () => {
        const result = await listMyReservations();
        if (result.ok) {
            setItems(result.data.items);
            setFailed(false);
        } else {
            setFailed(true);
        }
    }, []);

    /** The API closed a group's invite link: repaint that row without a reload. */
    const handleLinkClosed = useCallback(
        ({ reservationId }: { readonly reservationId: string }) => {
            setItems((current) =>
                current.map((entry) =>
                    entry.id === reservationId && entry.group
                        ? {
                              ...entry,
                              group: { ...entry.group, inviteToken: null, linkClosed: true }
                          }
                        : entry
                )
            );
        },
        []
    );

    const handleCancel = useCallback(
        async (reservation: GuestReservation) => {
            setBusyId(reservation.id);
            setMessage(null);
            const result = await cancelMyReservation({ id: reservation.id });
            setBusyId(null);
            setConfirmingId(null);
            if (result.ok) {
                setItems((current) =>
                    current.map((entry) =>
                        entry.id === reservation.id ? result.data.reservation : entry
                    )
                );
                setMessage({ tone: 'success', text: t('account.venueReservations.cancelledNow') });
                return;
            }
            if (isTooLateToCancel({ error: result.error })) {
                setClosedIds((current) => new Set(current).add(reservation.id));
                setMessage({ tone: 'danger', text: t('account.venueReservations.cancelClosed') });
                return;
            }
            const reason = readReservationReason({ error: result.error });
            setMessage({
                tone: 'danger',
                text: translateApiError({
                    error: { ...result.error, ...(reason ? { reason } : {}) },
                    locale,
                    fallback: t('account.venueReservations.cancelFailed')
                })
            });
        },
        [locale, t]
    );

    const frame = (children: ReactNode) => (
        <Section
            title={t('account.venueReservations.title')}
            helpId="section:account.reservations"
        >
            {children}
        </Section>
    );

    if (failed) {
        return frame(
            <ErrorState
                locale={locale}
                onRetry={reload}
                title={t('account.venueReservations.errorTitle')}
                description={t('account.venueReservations.errorDescription')}
            />
        );
    }

    if (items.length === 0) {
        return frame(
            <EmptyState
                title={t('account.venueReservations.empty')}
                description={t('account.venueReservations.emptyHint')}
                actionLink={{
                    href: buildUrl({ locale, path: 'comer-y-salir' }),
                    label: t('account.venueReservations.discover')
                }}
            />
        );
    }

    return frame(
        <div className={styles.panel}>
            {/* Live region: the outcome of a cancel is announced, not only painted. */}
            <div
                role="status"
                aria-live="polite"
            >
                {message && (
                    <Alert
                        tone={message.tone}
                        locale={locale}
                    >
                        {message.text}
                    </Alert>
                )}
            </div>

            <DataList label={t('account.venueReservations.title')}>
                {items.map((reservation) => {
                    const date = parseCalendarDate(reservation.reservationDate);
                    const dateLabel = date
                        ? formatDate({ date, locale })
                        : reservation.reservationDate;
                    const time = reservation.reservationTime.slice(0, 5);
                    const open =
                        reservation.status === 'REQUESTED' || reservation.status === 'CONFIRMED';
                    const cancellable =
                        canGuestCancel({ reservation, now }) && !closedIds.has(reservation.id);
                    const confirming = confirmingId === reservation.id;
                    const busy = busyId === reservation.id;

                    const actions = cancellable
                        ? confirming
                            ? ([
                                  <Button
                                      key="confirm"
                                      size="sm"
                                      variant="danger"
                                      loading={busy}
                                      onClick={() => void handleCancel(reservation)}
                                  >
                                      {t('account.venueReservations.cancelConfirm')}
                                  </Button>,
                                  <Button
                                      key="keep"
                                      size="sm"
                                      variant="secondary"
                                      disabled={busy}
                                      onClick={() => setConfirmingId(null)}
                                  >
                                      {t('account.venueReservations.keep')}
                                  </Button>
                              ] as const)
                            : ([
                                  <Button
                                      key="cancel"
                                      size="sm"
                                      variant="secondary"
                                      onClick={() => setConfirmingId(reservation.id)}
                                  >
                                      {t('account.venueReservations.cancel')}
                                  </Button>
                              ] as const)
                        : ([] as const);

                    const notes = [
                        reservation.status === 'REQUESTED'
                            ? t('account.venueReservations.pendingHint')
                            : null,
                        reservation.decisionNote
                            ? t('account.venueReservations.decisionNote', undefined, {
                                  note: reservation.decisionNote
                              })
                            : null,
                        reservation.isBirthday
                            ? t('account.venueReservations.birthdayNotice')
                            : null,
                        reservation.note
                            ? t('account.venueReservations.yourNote', undefined, {
                                  note: reservation.note
                              })
                            : null,
                        open && !cancellable ? t('account.venueReservations.cancelClosed') : null
                    ].filter((line): line is string => line !== null);

                    return (
                        <ListRow
                            key={reservation.id}
                            rowId={reservation.id}
                            title={reservation.venueName ?? t('account.venueReservations.title')}
                            href={
                                reservation.venueSlug
                                    ? buildUrl({
                                          locale,
                                          path: `comer-y-salir/${reservation.venueSlug}`
                                      })
                                    : undefined
                            }
                            meta={
                                <>
                                    <span>{t(`venue.reservations.kinds.${reservation.kind}`)}</span>
                                    <span aria-hidden="true"> · </span>
                                    <span>
                                        {t('account.venueReservations.when', undefined, {
                                            date: dateLabel,
                                            time
                                        })}
                                    </span>
                                    <span aria-hidden="true"> · </span>
                                    <span>
                                        {tPlural(
                                            'account.venueReservations.people',
                                            reservation.partySize
                                        )}
                                    </span>
                                    <span aria-hidden="true"> · </span>
                                    <span className={styles.code}>
                                        {t('account.venueReservations.code', undefined, {
                                            code: reservation.shortCode
                                        })}
                                    </span>
                                </>
                            }
                            description={notes.map((line) => <span key={line}>{line} </span>)}
                            wrapDescription
                            extra={
                                reservation.group ? (
                                    <GroupOrganizerPanel
                                        locale={locale}
                                        reservationId={reservation.id}
                                        group={reservation.group}
                                        onLinkClosed={handleLinkClosed}
                                    />
                                ) : undefined
                            }
                            trailing={
                                <StatusPill tone={RESERVATION_STATUS_TONE[reservation.status]}>
                                    {reservation.status === 'CANCELLED_BY_GUEST'
                                        ? t('account.venueReservations.cancelledByYou')
                                        : t(reservationStatusKey({ status: reservation.status }))}
                                </StatusPill>
                            }
                            actions={actions}
                        />
                    );
                })}
            </DataList>
        </div>
    );
}
