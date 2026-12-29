/**
 * @file MyGuestListEntries.client.tsx
 * @description "Mi cuenta -> Mis reservas": the session user's venue guest list
 * entries, with cancel (HOS-2274).
 *
 * The list comes from `GET /protected/me/guest-list-entries`. Each entry says
 * whether it can still be cancelled (`canCancel`, the 2 h cut-off is decided by
 * the API, never recomputed here). Cancelling asks first with the kit
 * `ConfirmDialog` and updates the row in place when the API accepts it.
 *
 * Hydration: caller MUST use `client:load`.
 */

import { CalendarIcon } from '@repo/icons';
import {
    type VenueGuestEntryStatus,
    VenueGuestEntryStatusEnum,
    type VenueGuestListMyEntry
} from '@repo/schemas';
import type { JSX, ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { venueGuestListApi } from '@/lib/venue/venue-guest-list';
import { addToast } from '@/store/toast-store';
import styles from './MyGuestListEntries.module.css';
import {
    Button,
    DataList,
    EmptyState,
    ErrorState,
    ListRow,
    Section,
    Skeleton,
    StatusPill,
    useConfirm
} from './ui';

type ViewState =
    | { readonly kind: 'loading' }
    | { readonly kind: 'error' }
    | { readonly kind: 'ready'; readonly entries: readonly VenueGuestListMyEntry[] };

/** Props for {@link MyGuestListEntries}. */
export interface MyGuestListEntriesProps {
    readonly locale: SupportedLocale;
}

const ACTIVE_STATUSES: ReadonlySet<VenueGuestEntryStatus> = new Set([
    VenueGuestEntryStatusEnum.CONFIRMED,
    VenueGuestEntryStatusEnum.CHECKED_IN
]);

/** Upcoming active entries first (soonest on top), then the rest, latest first. */
function sortEntries(entries: readonly VenueGuestListMyEntry[]): VenueGuestListMyEntry[] {
    const active = entries
        .filter((entry) => ACTIVE_STATUSES.has(entry.status))
        .sort((a, b) => a.occurrenceDate.localeCompare(b.occurrenceDate));
    const rest = entries
        .filter((entry) => !ACTIVE_STATUSES.has(entry.status))
        .sort((a, b) => b.occurrenceDate.localeCompare(a.occurrenceDate));
    return [...active, ...rest];
}

/** Status pill tone: confirmed and checked-in are positive, a no-show is a warning. */
function toneOf(status: VenueGuestEntryStatus): 'success' | 'neutral' | 'warning' {
    if (ACTIVE_STATUSES.has(status)) return 'success';
    return status === VenueGuestEntryStatusEnum.NO_SHOW ? 'warning' : 'neutral';
}

/**
 * The user's guest list entries.
 *
 * @param props - See {@link MyGuestListEntriesProps}.
 */
export function MyGuestListEntries({ locale }: MyGuestListEntriesProps): JSX.Element {
    const { t } = createTranslations(locale);
    const [view, setView] = useState<ViewState>({ kind: 'loading' });
    const { confirm: askConfirm, confirmDialog } = useConfirm({ locale });

    const load = useCallback(async () => {
        setView({ kind: 'loading' });
        const result = await venueGuestListApi.listMine();
        setView(
            result.ok
                ? { kind: 'ready', entries: sortEntries(result.data.items) }
                : { kind: 'error' }
        );
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const cancelEntry = useCallback(
        async (entry: VenueGuestListMyEntry) => {
            await askConfirm({
                title: t('account.reservations.cancelTitle', 'Cancelar la reserva'),
                description: t(
                    'account.reservations.cancelMessage',
                    'Vas a salir de la lista. El local recibe un aviso por email.'
                ),
                confirmLabel: t('account.reservations.cancelConfirm', 'Cancelar reserva'),
                cancelLabel: t('account.reservations.keep', 'Mantener'),
                onConfirm: async () => {
                    const result = await venueGuestListApi.cancelMine({ entryId: entry.id });
                    if (!result.ok) {
                        throw new Error(
                            t('account.reservations.cancelError', 'No pudimos cancelar la reserva.')
                        );
                    }
                    setView((current) =>
                        current.kind === 'ready'
                            ? {
                                  kind: 'ready',
                                  entries: sortEntries(
                                      current.entries.map((row) =>
                                          row.id === entry.id
                                              ? {
                                                    ...row,
                                                    status: VenueGuestEntryStatusEnum.CANCELLED_BY_GUEST,
                                                    canCancel: false
                                                }
                                              : row
                                      )
                                  )
                              }
                            : current
                    );
                    addToast({
                        type: 'success',
                        message: t('account.reservations.cancelled', 'Reserva cancelada.')
                    });
                }
            });
        },
        [askConfirm, t]
    );

    const heading = t('account.venueReservations.guestListHeading', 'Listas de invitados');
    const frame = (children: ReactNode) => (
        <Section
            title={heading}
            helpId="section:account.reservations"
        >
            {children}
        </Section>
    );

    if (view.kind === 'loading') {
        return frame(
            <>
                <Skeleton.Row locale={locale} />
                <Skeleton.Row locale={locale} />
            </>
        );
    }

    if (view.kind === 'error') {
        return frame(
            <ErrorState
                locale={locale}
                description={t(
                    'account.reservations.loadError',
                    'No pudimos cargar tus reservas. Probá de nuevo más tarde.'
                )}
                onRetry={() => load()}
            />
        );
    }

    if (view.entries.length === 0) {
        return frame(
            <EmptyState
                title={t('account.reservations.empty', 'Todavía no te anotaste en ninguna lista.')}
                icon={<CalendarIcon size={28} />}
            />
        );
    }

    return frame(
        <>
            <DataList label={heading}>
                {view.entries.map((entry) => {
                    const [year, month, day] = entry.occurrenceDate.split('-').map(Number);
                    const when = t('account.reservations.at', '{{date}}, {{time}}', {
                        date: formatDate({
                            date: new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1),
                            locale,
                            options: { weekday: 'short', day: 'numeric', month: 'long' }
                        }),
                        time: entry.startTime
                    });
                    const cancellable =
                        entry.canCancel && entry.status === VenueGuestEntryStatusEnum.CONFIRMED;
                    return (
                        <ListRow
                            key={entry.id}
                            rowId={entry.id}
                            title={entry.eventTitle}
                            href={buildUrl({ locale, path: `comer-y-salir/${entry.venueSlug}` })}
                            meta={`${entry.venueName} · ${when}`}
                            description={
                                <span className={styles.details}>
                                    <span>
                                        {t('account.reservations.people', 'Personas')}:{' '}
                                        {entry.partySize}
                                    </span>
                                    <span>
                                        {t('account.reservations.code', 'Código')}:{' '}
                                        <strong className={styles.code}>{entry.shortCode}</strong>
                                    </span>
                                    {entry.status === VenueGuestEntryStatusEnum.CONFIRMED &&
                                    !entry.canCancel ? (
                                        <span>
                                            {t(
                                                'account.reservations.cannotCancel',
                                                'Se puede cancelar hasta 2 horas antes del comienzo.'
                                            )}
                                        </span>
                                    ) : null}
                                </span>
                            }
                            trailing={
                                <StatusPill tone={toneOf(entry.status)}>
                                    {entry.status === VenueGuestEntryStatusEnum.CANCELLED_BY_GUEST
                                        ? t(
                                              'account.venueReservations.cancelledByYou',
                                              'Cancelada por vos'
                                          )
                                        : t(`venue.guestList.status.${entry.status}`, entry.status)}
                                </StatusPill>
                            }
                            actions={
                                cancellable
                                    ? [
                                          <Button
                                              key="cancel"
                                              variant="danger-ghost"
                                              size="sm"
                                              onClick={() => void cancelEntry(entry)}
                                              aria-label={`${t('account.reservations.cancel', 'Cancelar')}: ${entry.eventTitle}`}
                                          >
                                              {t('account.reservations.cancel', 'Cancelar')}
                                          </Button>
                                      ]
                                    : []
                            }
                        />
                    );
                })}
            </DataList>
            {confirmDialog}
        </>
    );
}
