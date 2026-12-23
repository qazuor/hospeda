/**
 * @file VenueEventNotifyButton.client.tsx
 * @description «Avisame» button of one venue agenda event (HOS-2266): the visitor
 * asks for the reminder and the change notices of that event.
 *
 * ## Independent of «Seguir» (decision 13, 18/11)
 *
 * «Avisame» is saved FIRST and never waits for, or depends on, anything else.
 * Only after it succeeded, and only when the visitor is not already following the
 * venue, the island asks inline whether they also want to follow the venue. The
 * two answers (follow / no, gracias) change nothing about the saved reminder, and
 * a failed follow leaves the reminder in place.
 *
 * While subscribed the button names the day the reminder is for. A weekly event too
 * late this week is offered for the following week (HOS-3207).
 *
 * A weekly event is reminded once for its next date; afterwards the API reports
 * the event as not subscribed and the button is «Avisame» again. This island only
 * renders the state it is given.
 *
 * The state is the ONE shared `notification-state` call of the listing
 * (`venue-notification-store.ts`). A visitor without session gets a sign-in link
 * that returns to the listing. The caller mounts this island only when the public
 * payload says `notificationsEnabled === true`. Hydration: `client:visible`.
 */

import { BellIcon } from '@repo/icons';
import { canReminderStillBeSent } from '@repo/utils';
import type { JSX } from 'react';
import { useCallback, useState } from 'react';
import { useVenueNotificationState } from '@/hooks/use-venue-notification-state';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import {
    markVenueNotificationsGuest,
    markVenueNotificationsUnavailable,
    setVenueEventSubscribed,
    setVenueFollowing
} from '@/lib/venue/venue-notification-store';
import {
    classifyVenueNotificationFailure,
    type VenueNotificationFailure,
    venueNotificationsApi
} from '@/lib/venue/venue-notifications';
import styles from './VenueEventNotifyButton.module.css';

/** Props for {@link VenueEventNotifyButton}. */
export interface VenueEventNotifyButtonProps {
    readonly venueId: string;
    readonly eventId: string;
    readonly locale: SupportedLocale;
    /**
     * The facts of the event the reminder rule needs (HOS-3207). With them the island
     * offers «Avisame» only while the reminder can still be sent.
     */
    readonly event: {
        readonly recurrence: 'once' | 'weekly';
        readonly date: string | null;
        readonly weekday: number | null;
        readonly startTime: string;
    };
    /** Sign-in URL with the return path, built by the page. */
    readonly signInHref: string;
}

type PromptState = 'closed' | 'open' | 'following' | 'followed' | 'follow-error';

/** «jueves 30/12»: weekday and day/month of a `YYYY-MM-DD` calendar day. */
function formatReminderDay({
    day,
    locale
}: {
    readonly day: string;
    readonly locale: SupportedLocale;
}): string {
    // Noon UTC keeps the calendar day whatever the visitor's zone.
    const date = new Date(`${day}T12:00:00Z`);
    const weekday = formatDate({ date, locale, options: { weekday: 'long', timeZone: 'UTC' } });
    const dayMonth = formatDate({
        date,
        locale,
        options: { day: 'numeric', month: 'numeric', timeZone: 'UTC' }
    });
    return `${weekday} ${dayMonth}`;
}

/**
 * «Avisame» control of one agenda event, with the inline follow prompt.
 *
 * @param props - See {@link VenueEventNotifyButtonProps}.
 */
export function VenueEventNotifyButton({
    venueId,
    eventId,
    locale,
    event,
    signInHref
}: VenueEventNotifyButtonProps): JSX.Element | null {
    const { t } = createTranslations(locale);
    const state = useVenueNotificationState({ venueId });
    const [pending, setPending] = useState(false);
    const [failure, setFailure] = useState<VenueNotificationFailure | null>(null);
    const [prompt, setPrompt] = useState<PromptState>('closed');
    const [refusedTooLate, setRefusedTooLate] = useState(false);

    const subscribed = state.status === 'ready' && state.subscribedEventIds.includes(eventId);
    const alreadyFollowing = state.status === 'ready' && state.following;
    const reminderDate = state.status === 'ready' ? state.reminderDates[eventId] : undefined;

    const toggle = useCallback(async () => {
        if (pending) return;
        setPending(true);
        setFailure(null);
        const result = subscribed
            ? await venueNotificationsApi.unsubscribe({ venueId, eventId })
            : await venueNotificationsApi.subscribe({ venueId, eventId });
        setPending(false);
        if (result.ok) {
            setVenueEventSubscribed({
                venueId,
                eventId,
                subscribed: !subscribed,
                reminderDate: result.data.reminderDate
            });
            // The reminder is saved. The follow question comes AFTER and is optional.
            if (!subscribed && !alreadyFollowing && state.status === 'ready') setPrompt('open');
            if (subscribed) setPrompt('closed');
            return;
        }
        const kind = classifyVenueNotificationFailure({ error: result.error });
        if (kind === 'unavailable') {
            markVenueNotificationsUnavailable({ venueId });
            return;
        }
        if (kind === 'too-late') {
            setRefusedTooLate(true);
            return;
        }
        if (kind === 'sign-in') {
            markVenueNotificationsGuest({ venueId });
            return;
        }
        setFailure(kind);
    }, [alreadyFollowing, eventId, pending, state.status, subscribed, venueId]);

    const answerFollow = useCallback(
        async ({ follow }: { readonly follow: boolean }) => {
            if (!follow) {
                setPrompt('closed');
                return;
            }
            setPrompt('following');
            const result = await venueNotificationsApi.follow({ venueId });
            if (result.ok) {
                setVenueFollowing({ venueId, following: true });
                setPrompt('followed');
                return;
            }
            setPrompt('follow-error');
        },
        [venueId]
    );

    // The server is the authority for an existing subscription (HOS-3207): a sent or still
    // pending reminder keeps "Te avisamos" and the cancel option; only an event the server
    // flags as unsendable shows the note. A new offer is judged here, after mount (never
    // during SSR), with the same predicate the API applies.
    const flaggedUnsendable =
        state.status === 'ready' && state.unsendableEventIds.includes(eventId);
    const offer =
        state.status === 'loading' || subscribed
            ? null
            : canReminderStillBeSent({
                  ...event,
                  now: new Date(),
                  notificationsEntitled: state.status !== 'unavailable'
              });
    const deliverable: { readonly sendable: false; readonly reason: string } | null =
        state.status === 'unavailable'
            ? { sendable: false, reason: 'NOTIFICATIONS_NOT_AVAILABLE' }
            : flaggedUnsendable
              ? { sendable: false, reason: 'TOO_LATE' }
              : offer && !offer.sendable
                ? offer
                : null;
    if (state.status === 'missing') return null;
    if (deliverable) {
        return (
            <div className={styles.root}>
                <p
                    className={styles.notice}
                    data-testid="venue-event-notify-disabled"
                    data-reason={deliverable.reason}
                >
                    {deliverable.reason === 'TOO_LATE'
                        ? t(
                              'venue.detail.venueEvents.notify.tooLate',
                              'Es muy tarde para recordártelo.'
                          )
                        : t(
                              'venue.detail.venueEvents.notify.unavailable',
                              'Este local ya no ofrece avisos.'
                          )}
                </p>
            </div>
        );
    }
    if (refusedTooLate) {
        return (
            <div className={styles.root}>
                <p
                    className={styles.notice}
                    data-testid="venue-event-notify-disabled"
                    data-reason="TOO_LATE"
                >
                    {t(
                        'venue.detail.venueEvents.notify.tooLate',
                        'Es muy tarde para recordártelo.'
                    )}
                </p>
            </div>
        );
    }

    if (state.status === 'guest') {
        return (
            <div className={styles.root}>
                <a
                    className={styles.button}
                    href={signInHref}
                    data-testid="venue-event-notify-sign-in"
                    title={t(
                        'venue.detail.venueEvents.notify.loginRequired',
                        'Ingresá para pedir el aviso'
                    )}
                >
                    <BellIcon
                        size={16}
                        aria-hidden="true"
                    />
                    {t('venue.detail.venueEvents.notify.cta', 'Avisame')}
                </a>
            </div>
        );
    }

    return (
        <div className={styles.root}>
            <button
                type="button"
                className={subscribed ? styles.buttonActive : styles.button}
                aria-pressed={subscribed}
                aria-busy={pending || state.status === 'loading'}
                disabled={pending || state.status === 'loading'}
                data-testid="venue-event-notify-button"
                title={
                    subscribed
                        ? t('venue.detail.venueEvents.notify.cancel', 'Cancelar el aviso')
                        : undefined
                }
                onClick={() => void toggle()}
            >
                <BellIcon
                    size={16}
                    weight={subscribed ? 'fill' : 'regular'}
                    aria-hidden="true"
                />
                {subscribed
                    ? reminderDate
                        ? t(
                              'venue.detail.venueEvents.notify.subscribedFor',
                              'Te avisamos para el {{date}}',
                              { date: formatReminderDay({ day: reminderDate, locale }) }
                          )
                        : t('venue.detail.venueEvents.notify.subscribed', 'Te avisamos')
                    : t('venue.detail.venueEvents.notify.cta', 'Avisame')}
            </button>

            {failure ? (
                <p
                    className={styles.notice}
                    role="alert"
                    data-testid="venue-event-notify-error"
                >
                    {failure === 'limit-reached'
                        ? t(
                              'venue.detail.venueEvents.notify.limitReached',
                              'Llegaste al máximo de avisos activos. Cancelá alguno para pedir otro.'
                          )
                        : failure === 'not-found'
                          ? t(
                                'venue.detail.venueEvents.notify.past',
                                'Este evento ya no está disponible.'
                            )
                          : failure === 'email-not-verified'
                            ? t(
                                  'venue.detail.venueEvents.notify.emailNotVerified',
                                  'Para pedir un aviso tenés que verificar tu email primero.'
                              )
                            : t(
                                  'venue.detail.venueEvents.notify.error',
                                  'No pudimos guardar el aviso. Probá de nuevo.'
                              )}
                </p>
            ) : null}

            {prompt === 'open' || prompt === 'following' || prompt === 'follow-error' ? (
                <div
                    className={styles.prompt}
                    data-testid="venue-follow-prompt"
                >
                    <p className={styles.promptText}>
                        {t(
                            'venue.detail.followPrompt.question',
                            '¿Querés también seguir a este local para enterarte de los eventos nuevos?'
                        )}
                    </p>
                    <div className={styles.promptActions}>
                        <button
                            type="button"
                            className={styles.button}
                            disabled={prompt === 'following'}
                            data-testid="venue-follow-prompt-yes"
                            onClick={() => void answerFollow({ follow: true })}
                        >
                            {t('venue.detail.followPrompt.yes', 'Seguir al local')}
                        </button>
                        <button
                            type="button"
                            className={styles.link}
                            disabled={prompt === 'following'}
                            data-testid="venue-follow-prompt-no"
                            onClick={() => void answerFollow({ follow: false })}
                        >
                            {t('venue.detail.followPrompt.no', 'No, gracias')}
                        </button>
                    </div>
                    {prompt === 'follow-error' ? (
                        <p
                            className={styles.notice}
                            role="alert"
                        >
                            {t(
                                'venue.detail.followPrompt.error',
                                'No pudimos seguir al local, pero tu aviso quedó guardado.'
                            )}
                        </p>
                    ) : null}
                </div>
            ) : null}
            {prompt === 'followed' ? (
                <p
                    className={styles.notice}
                    role="status"
                    data-testid="venue-follow-prompt-done"
                >
                    {t('venue.detail.followPrompt.done', 'Listo, ahora seguís a este local.')}
                </p>
            ) : null}
        </div>
    );
}
