/**
 * @file ExperienceReservationsPanel.client.tsx
 * @description The owner's departure reservations of one experience (HOS-1040),
 * grouped by departure, requests to answer first. Confirm, reject and cancel; a
 * departure that already started is read-only. Readable after a downgrade.
 *
 * @module components/experience/ExperienceReservationsPanel
 */

import type { ExperienceReservationOwner } from '@repo/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, EmptyState, ErrorState, StatusPill, Textarea } from '@/components/account/ui';
import { DEPARTURE_TIME_ZONE } from '@/lib/api/experience-departures';
import {
    type ExperienceOwnerAction,
    experienceReservationsApi
} from '@/lib/api/experience-reservations';
import { translateApiError } from '@/lib/api-errors';
import {
    EXPERIENCE_RESERVATION_TONE,
    experienceOwnerActions,
    groupByDeparture,
    hasDepartureStarted,
    readDepartureReason
} from '@/lib/experience/departure-view';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from '../account/reservations/VenueReservationsPanel.module.css';

/** Longest reason the API accepts. */
const NOTE_MAX = 300;

type State =
    | { readonly kind: 'loading' }
    | { readonly kind: 'error' }
    | { readonly kind: 'ready'; readonly items: readonly ExperienceReservationOwner[] };

/**
 * Renders the reservations of one experience.
 *
 * @param props.experienceId - The experience listing.
 * @param props.locale - Active locale.
 */
export function ExperienceReservationsPanel({
    experienceId,
    locale
}: {
    readonly experienceId: string;
    readonly locale: SupportedLocale;
}) {
    const { t, tPlural } = createTranslations(locale);
    const [state, setState] = useState<State>({ kind: 'loading' });
    const [busyId, setBusyId] = useState<string | null>(null);
    const [asking, setAsking] = useState<{ id: string; action: 'reject' | 'cancel' } | null>(null);
    const [reason, setReason] = useState('');
    const [feedback, setFeedback] = useState('');
    const reasonRef = useRef<HTMLTextAreaElement>(null);
    /** Where «Volver» hands the focus back: the opener, or else its row. */
    const returnTo = useRef<{ id: string; action: 'reject' | 'cancel' } | null>(null);
    // The focused control is gone on open and on «Volver»: hand the focus over.
    useEffect(() => {
        if (asking) {
            reasonRef.current?.focus();
        } else if (returnTo.current) {
            const { id, action } = returnTo.current;
            // The opener is gone if the departure started meanwhile.
            (
                document.querySelector<HTMLElement>(`[data-opener="${action}-${id}"]`) ??
                document.querySelector<HTMLElement>(`[data-row="${id}"]`)
            )?.focus();
            returnTo.current = null;
        }
    }, [asking]);

    /** Opens or closes the reason box; a reason never carries over. */
    function ask(next: { id: string; action: 'reject' | 'cancel' } | null) {
        setReason('');
        setAsking(next);
    }
    const formatter = new Intl.DateTimeFormat(locale, {
        dateStyle: 'full',
        timeStyle: 'short',
        timeZone: DEPARTURE_TIME_ZONE
    });

    const load = useCallback(async () => {
        const result = await experienceReservationsApi.listForOwner({ experienceId });
        setState(result.ok ? { kind: 'ready', items: result.data.items } : { kind: 'error' });
    }, [experienceId]);
    useEffect(() => {
        void load();
    }, [load]);

    async function decide(id: string, action: ExperienceOwnerAction, note?: string) {
        setBusyId(id);
        setFeedback('');
        const result = await experienceReservationsApi.decide({
            experienceId,
            reservationId: id,
            action,
            note
        });
        setBusyId(null);
        ask(null);
        if (!result.ok) {
            const code = readDepartureReason({ error: result.error });
            setFeedback(
                code
                    ? t(`listing.departures.reasons.${code}`)
                    : translateApiError({ error: result.error, locale })
            );
        }
        await load();
    }

    if (state.kind === 'loading') return <p role="status">{t('listing.departures.loading')}</p>;
    if (state.kind === 'error') {
        return (
            <ErrorState
                locale={locale}
                onRetry={load}
                title={t('listing.departures.panel.errorTitle')}
                description={t('listing.departures.panel.errorDescription')}
            />
        );
    }
    const now = Date.now();
    const pending = state.items.filter((item) => item.status === 'REQUESTED').length;
    return (
        <div className={styles.panel}>
            <div
                role="status"
                aria-live="polite"
                className={styles.live}
            >
                <strong>{tPlural('listing.departures.pendingRequests', pending)}</strong>
                {feedback && <span className={styles.feedback}>{feedback}</span>}
            </div>
            <p className={styles.privacy}>{t('listing.departures.panel.noEmailNote')}</p>
            {state.items.length === 0 && <EmptyState title={t('listing.departures.panel.empty')} />}
            {groupByDeparture({ items: state.items, now }).map((group) => (
                <section
                    key={group.departureId}
                    className={styles.group}
                    aria-labelledby={`departure-${group.departureId}`}
                >
                    <h3
                        id={`departure-${group.departureId}`}
                        className={styles.groupTitle}
                    >
                        {formatter.format(new Date(group.startsAt))}
                        {hasDepartureStarted({ startsAt: group.startsAt, now }) &&
                            ` · ${t('listing.departures.done')}`}
                    </h3>
                    <ul className={styles.list}>
                        {group.items.map((item) => {
                            const actions = experienceOwnerActions({
                                status: item.status,
                                startsAt: item.startsAt,
                                now
                            });
                            const busy = busyId === item.id;
                            const waiting = asking?.id === item.id ? asking.action : null;
                            return (
                                <li
                                    key={item.id}
                                    className={styles.item}
                                    data-row={item.id}
                                    tabIndex={-1}
                                    data-testid={`reservation-${item.id}`}
                                >
                                    <div className={styles.itemHead}>
                                        <strong>{item.contactName ?? '—'}</strong>
                                        <StatusPill tone={EXPERIENCE_RESERVATION_TONE[item.status]}>
                                            {t(
                                                `listing.departures.reservationStatus.${item.status}`
                                            )}
                                        </StatusPill>
                                    </div>
                                    <p className={styles.meta}>
                                        {tPlural('listing.departures.people', item.partySize)}
                                        {' · '}
                                        {t('listing.departures.code', undefined, {
                                            code: item.shortCode
                                        })}
                                    </p>
                                    {item.contactPhone && (
                                        <p className={styles.meta}>
                                            {t('listing.departures.panel.phone')}:{' '}
                                            <a href={`tel:${item.contactPhone}`}>
                                                {item.contactPhoneDisplay ?? item.contactPhone}
                                            </a>
                                        </p>
                                    )}
                                    {item.note && (
                                        <p className={styles.meta}>
                                            {t('listing.departures.panel.note')}: {item.note}
                                        </p>
                                    )}
                                    {item.decisionNote && (
                                        <p className={styles.meta}>
                                            {t('listing.departures.reason', undefined, {
                                                note: item.decisionNote
                                            })}
                                        </p>
                                    )}
                                    {waiting ? (
                                        <div>
                                            <Textarea
                                                ref={reasonRef}
                                                aria-label={t('listing.departures.panel.reason')}
                                                placeholder={t('listing.departures.panel.reason')}
                                                value={reason}
                                                limit={NOTE_MAX}
                                                locale={locale}
                                                onChange={(event) => setReason(event.target.value)}
                                            />
                                            <div className={styles.actions}>
                                                <Button
                                                    size="sm"
                                                    variant="danger"
                                                    loading={busy}
                                                    onClick={() =>
                                                        void decide(
                                                            item.id,
                                                            waiting,
                                                            reason.trim() || undefined
                                                        )
                                                    }
                                                >
                                                    {t(
                                                        `listing.departures.panel.confirm.${waiting}`
                                                    )}
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="secondary"
                                                    disabled={busy}
                                                    onClick={() => {
                                                        returnTo.current = {
                                                            id: item.id,
                                                            action: waiting
                                                        };
                                                        ask(null);
                                                    }}
                                                >
                                                    {t('listing.departures.panel.back')}
                                                </Button>
                                            </div>
                                        </div>
                                    ) : (
                                        actions.length > 0 && (
                                            <div className={styles.actions}>
                                                {actions.map((action) => (
                                                    <Button
                                                        key={action}
                                                        data-opener={`${action}-${item.id}`}
                                                        size="sm"
                                                        variant={
                                                            action === 'accept'
                                                                ? 'primary'
                                                                : 'secondary'
                                                        }
                                                        disabled={busy}
                                                        onClick={() =>
                                                            action === 'accept'
                                                                ? void decide(item.id, action)
                                                                : ask({ id: item.id, action })
                                                        }
                                                    >
                                                        {t(
                                                            `listing.departures.panel.actions.${action}`
                                                        )}
                                                    </Button>
                                                ))}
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
