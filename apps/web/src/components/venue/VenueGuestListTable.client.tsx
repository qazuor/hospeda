// biome-ignore-all lint/a11y/noRedundantRoles: the card layout changes `display`, which drops implicit table roles
/**
 * @file VenueGuestListTable.client.tsx
 * @description The sign-ups of one date of a venue guest list, with the venue's
 * three actions per row: check in, mark no-show, cancel (HOS-2274).
 *
 * Rows carry a display name, the party size, the status and the sign-up time.
 * The API never sends an email, so there is nothing here that could show one.
 * The actions a row offers follow the service transition table
 * (`availableEntryActions`); the API stays the authority.
 *
 * On a narrow container each row turns into a card (CSS only, one DOM): the
 * venue uses this at the door with a phone. The explicit ARIA roles keep the
 * table semantics that `display: block` would otherwise drop.
 */

import type { VenueGuestListMarkAction, VenueGuestListRow } from '@repo/schemas';
import type { JSX } from 'react';
import { Button } from '@/components/account/ui';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { availableEntryActions } from '@/lib/venue/venue-guest-list';
import { arDateOf } from '@/lib/venue-reservations/reservation-view';
import styles from './VenueGuestListManager.module.css';

const ACTION_LABELS: Readonly<
    Record<VenueGuestListMarkAction, { readonly key: string; readonly fallback: string }>
> = {
    check_in: { key: 'venue.guestList.owner.checkIn', fallback: 'Marcar entrada' },
    no_show: { key: 'venue.guestList.owner.noShow', fallback: 'No vino' },
    cancel: { key: 'venue.guestList.owner.cancel', fallback: 'Cancelar' }
};

/** Props for {@link VenueGuestListTable}. */
export interface VenueGuestListTableProps {
    readonly rows: readonly VenueGuestListRow[];
    /** The event date these rows belong to (`YYYY-MM-DD`); check-in opens on it. */
    readonly date: string;
    readonly locale: SupportedLocale;
    /** Id of the row whose action is in flight; its buttons are disabled. */
    readonly busyEntryId: string | null;
    readonly onAction: (input: {
        readonly entryId: string;
        readonly action: VenueGuestListMarkAction;
    }) => void;
}

/**
 * Table of one date's sign-ups.
 *
 * @param props - See {@link VenueGuestListTableProps}.
 */
export function VenueGuestListTable({
    rows,
    date,
    locale,
    busyEntryId,
    onAction
}: VenueGuestListTableProps): JSX.Element {
    const { t } = createTranslations(locale);
    // Check-in opens on the event day (Argentina time); the API refuses it earlier.
    const beforeEventDay = date > arDateOf({ instant: new Date() });

    if (rows.length === 0) {
        return (
            <p className={styles.muted}>
                {t('venue.guestList.owner.empty', 'Todavía no hay anotados para esta fecha.')}
            </p>
        );
    }

    return (
        <div className={styles.tableWrap}>
            <table
                className={styles.table}
                role="table"
            >
                <thead role="rowgroup">
                    <tr role="row">
                        <th
                            scope="col"
                            role="columnheader"
                        >
                            {t('venue.guestList.owner.colName', 'Nombre')}
                        </th>
                        <th
                            scope="col"
                            role="columnheader"
                        >
                            {t('venue.guestList.owner.colPeople', 'Personas')}
                        </th>
                        <th
                            scope="col"
                            role="columnheader"
                        >
                            {t('venue.guestList.owner.colStatus', 'Estado')}
                        </th>
                        <th
                            scope="col"
                            role="columnheader"
                        >
                            {t('venue.guestList.owner.colRegistered', 'Anotado')}
                        </th>
                        <th
                            scope="col"
                            role="columnheader"
                        >
                            {t('venue.guestList.owner.colActions', 'Acciones')}
                        </th>
                    </tr>
                </thead>
                <tbody role="rowgroup">
                    {rows.map((row) => {
                        const actions = availableEntryActions({ status: row.status });
                        return (
                            <tr
                                key={row.id}
                                role="row"
                                data-testid="guest-list-row"
                            >
                                <td
                                    role="cell"
                                    className={styles.nameCell}
                                >
                                    {row.displayName}
                                    <span className={styles.code}> {row.shortCode}</span>
                                </td>
                                <td role="cell">
                                    <span
                                        className={styles.cellLabel}
                                        aria-hidden="true"
                                    >
                                        {t('venue.guestList.owner.colPeople', 'Personas')}:{' '}
                                    </span>
                                    {row.partySize}
                                </td>
                                <td role="cell">
                                    {t(`venue.guestList.status.${row.status}`, row.status)}
                                </td>
                                <td role="cell">
                                    <span
                                        className={styles.cellLabel}
                                        aria-hidden="true"
                                    >
                                        {t('venue.guestList.owner.colRegistered', 'Anotado')}:{' '}
                                    </span>
                                    {formatDate({
                                        date: new Date(row.registeredAt),
                                        locale,
                                        options: {
                                            day: 'numeric',
                                            month: 'short',
                                            hour: '2-digit',
                                            minute: '2-digit'
                                        }
                                    })}
                                </td>
                                <td
                                    role="cell"
                                    className={styles.actionsCell}
                                >
                                    <div className={styles.rowActions}>
                                        {actions.map((action) => (
                                            <Button
                                                key={action}
                                                variant={
                                                    action === 'cancel'
                                                        ? 'danger-ghost'
                                                        : 'secondary'
                                                }
                                                size="sm"
                                                disabled={
                                                    busyEntryId === row.id ||
                                                    (action === 'check_in' && beforeEventDay)
                                                }
                                                data-action={action}
                                                onClick={() =>
                                                    onAction({ entryId: row.id, action })
                                                }
                                            >
                                                {t(
                                                    ACTION_LABELS[action].key,
                                                    ACTION_LABELS[action].fallback
                                                )}
                                            </Button>
                                        ))}
                                    </div>
                                    {beforeEventDay && actions.includes('check_in') ? (
                                        <p className={styles.muted}>
                                            {t(
                                                'venue.guestList.owner.tooEarly',
                                                'La entrada se marca desde el día del evento.'
                                            )}
                                        </p>
                                    ) : null}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}
