/**
 * @file VenueFollowButton.client.tsx
 * @description «Seguir» button of the venue detail header (HOS-2266): the visitor
 * follows the venue to hear about its new events.
 *
 * ## Independent of favourites and of «Avisame»
 *
 * Following is its own action with its own state. It does not touch the
 * favourite heart and it does not depend on (or imply) the per-event «Avisame».
 *
 * ## Session-blind page
 *
 * The page is cached, so the button state is resolved after mount from the ONE
 * shared `notification-state` call (`venue-notification-store.ts`). A visitor
 * without session sees a «Seguir» link to the login that returns to the listing
 * (never a redirect on load). A 422 `NOTIFICATIONS_NOT_AVAILABLE` (the venue plan
 * changed under a cached page) hides the button.
 *
 * The caller mounts this island only when the public payload says
 * `notificationsEnabled === true`. Hydration: `client:visible`.
 */

import { BellIcon } from '@repo/icons';
import type { JSX } from 'react';
import { useCallback, useState } from 'react';
import { useVenueNotificationState } from '@/hooks/use-venue-notification-state';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import {
    markVenueNotificationsGuest,
    markVenueNotificationsUnavailable,
    setVenueFollowing
} from '@/lib/venue/venue-notification-store';
import {
    classifyVenueNotificationFailure,
    type VenueNotificationFailure,
    venueNotificationsApi
} from '@/lib/venue/venue-notifications';
import styles from './VenueFollowButton.module.css';

/** Props for {@link VenueFollowButton}. */
export interface VenueFollowButtonProps {
    readonly venueId: string;
    readonly locale: SupportedLocale;
    /** Sign-in URL with the return path, built by the page. */
    readonly signInHref: string;
}

/**
 * Follow / unfollow control of one venue.
 *
 * @param props - See {@link VenueFollowButtonProps}.
 */
export function VenueFollowButton({
    venueId,
    locale,
    signInHref
}: VenueFollowButtonProps): JSX.Element | null {
    const { t } = createTranslations(locale);
    const state = useVenueNotificationState({ venueId });
    const [pending, setPending] = useState(false);
    const [failure, setFailure] = useState<VenueNotificationFailure | null>(null);

    const following = state.status === 'ready' && state.following;

    const toggle = useCallback(async () => {
        if (pending) return;
        setPending(true);
        setFailure(null);
        const result = following
            ? await venueNotificationsApi.unfollow({ venueId })
            : await venueNotificationsApi.follow({ venueId });
        setPending(false);
        if (result.ok) {
            setVenueFollowing({ venueId, following: !following });
            return;
        }
        const kind = classifyVenueNotificationFailure({ error: result.error });
        if (kind === 'unavailable') {
            markVenueNotificationsUnavailable({ venueId });
            return;
        }
        if (kind === 'sign-in') {
            markVenueNotificationsGuest({ venueId });
            return;
        }
        setFailure(kind);
    }, [following, pending, venueId]);

    if (state.status === 'unavailable' || state.status === 'missing') return null;

    const label = t('venue.detail.follow.follow', 'Seguir');

    if (state.status === 'guest') {
        return (
            <div className={styles.root}>
                <a
                    className={styles.button}
                    href={signInHref}
                    data-testid="venue-follow-sign-in"
                    title={t('venue.detail.follow.loginRequired', 'Ingresá para seguir este local')}
                >
                    <BellIcon
                        size={16}
                        aria-hidden="true"
                    />
                    {label}
                </a>
            </div>
        );
    }

    return (
        <div className={styles.root}>
            <button
                type="button"
                className={following ? styles.buttonActive : styles.button}
                aria-pressed={following}
                aria-busy={pending || state.status === 'loading'}
                disabled={pending || state.status === 'loading'}
                data-testid="venue-follow-button"
                title={
                    following
                        ? t('venue.detail.follow.unfollow', 'Dejar de seguir')
                        : t(
                              'venue.detail.follow.hint',
                              'Te avisamos por email cuando este local sume eventos nuevos.'
                          )
                }
                onClick={() => void toggle()}
            >
                <BellIcon
                    size={16}
                    weight={following ? 'fill' : 'regular'}
                    aria-hidden="true"
                />
                {following ? t('venue.detail.follow.following', 'Siguiendo') : label}
            </button>
            {failure ? (
                <p
                    className={styles.notice}
                    role="alert"
                    data-testid="venue-follow-error"
                >
                    {failure === 'limit-reached'
                        ? t(
                              'venue.detail.follow.limitReached',
                              'Llegaste al máximo de locales que podés seguir. Dejá de seguir alguno para sumar otro.'
                          )
                        : failure === 'email-not-verified'
                          ? t(
                                'venue.detail.follow.emailNotVerified',
                                'Para seguir un local tenés que verificar tu email primero.'
                            )
                          : t(
                                'venue.detail.follow.error',
                                'No pudimos guardar el cambio. Probá de nuevo.'
                            )}
                </p>
            ) : null}
        </div>
    );
}
