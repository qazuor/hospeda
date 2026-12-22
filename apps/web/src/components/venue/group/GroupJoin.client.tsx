/**
 * @file GroupJoin.client.tsx
 * @description The "Confirmar que voy" island of `/{lang}/grupo/[token]/` (HOS-2277): a person
 * who got the link of a named group confirms they are going.
 *
 * The page is session-blind (it never reads the visitor), so this
 * island learns who the visitor is only from the API's answer: a `401` sends them to sign
 * in and back to this same link. The states are: ready, joining, joined, already a member,
 * full and "unavailable". Unknown, closed, past and unconfirmed links all end in the same
 * `unavailable` state, so the page never says which one it was. A confirmed member has NO
 * pass of their own (no QR): the confirmation only tells the organizer they are coming.
 *
 * Everything shown from the invite (the group and the venue name) is plain text.
 *
 * @module components/venue/group/GroupJoin
 */

import { useState } from 'react';
import { translateApiError } from '@/lib/api-errors';
import { buildLoginRedirect } from '@/lib/auth-redirect';
import { formatDate } from '@/lib/format-utils';
import { parseCalendarDate } from '@/lib/host/benefit-usage-view';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { joinGroup } from '@/lib/venue-reservations/group-api';
import {
    type GroupInvite,
    type JoinOutcome,
    joinOutcomeOf
} from '@/lib/venue-reservations/group-view';
import styles from './GroupJoin.module.css';

/** Props of {@link GroupJoin}. */
export interface GroupJoinProps {
    /** Active locale (the `/{lang}/` of the page). */
    readonly locale: SupportedLocale;
    /** The invite token of the link. */
    readonly token: string;
    /** What the public invite shows. */
    readonly invite: GroupInvite;
}

type State = 'ready' | 'joining' | JoinOutcome;

/**
 * The join card.
 *
 * @param props - See {@link GroupJoinProps}.
 */
export function GroupJoin({ locale, token, invite }: GroupJoinProps) {
    const { t } = createTranslations(locale);
    const [state, setState] = useState<State>(invite.full ? 'full' : 'ready');
    const [errorText, setErrorText] = useState<string | null>(null);

    const handleJoin = async () => {
        if (state === 'joining') return;
        setState('joining');
        setErrorText(null);
        const result = await joinGroup({ token });
        if (result.ok) {
            setState('joined');
            return;
        }
        const outcome = joinOutcomeOf({ error: result.error });
        if (outcome === 'needs_sign_in') {
            window.location.assign(
                buildLoginRedirect({
                    locale,
                    currentUrl: buildUrl({ locale, path: `grupo/${encodeURIComponent(token)}` })
                })
            );
            return;
        }
        if (outcome === 'error') {
            setErrorText(
                translateApiError({
                    error: result.error,
                    locale,
                    fallback: t('venue.group.page.error')
                })
            );
        }
        setState(outcome);
    };

    const day = parseCalendarDate(invite.date);
    // The invite carries a calendar day and a clock time; show them the way the locale writes them.
    const when = day
        ? `${formatDate({
              date: day,
              locale,
              options: { weekday: 'long', day: 'numeric', month: 'long' }
          })}, ${invite.time.slice(0, 5)}`
        : `${invite.date} ${invite.time.slice(0, 5)}`;

    return (
        <section
            className={styles.card}
            aria-labelledby="group-join-title"
            data-state={state}
        >
            <h1
                id="group-join-title"
                className={styles.title}
            >
                {invite.groupName}
            </h1>
            <p className={styles.meta}>
                {invite.venueName
                    ? t('venue.group.page.at', undefined, { venue: invite.venueName })
                    : null}
            </p>
            <p className={styles.meta}>{t('venue.group.page.when', undefined, { when })}</p>

            <div
                role="status"
                aria-live="polite"
                className={styles.feedback}
            >
                {state === 'joined' && (
                    <>
                        <p className={styles.success}>{t('venue.group.page.joined')}</p>
                        <a
                            className={styles.link}
                            href={buildUrl({ locale, path: 'mi-cuenta/reservas' })}
                        >
                            {t('venue.group.page.viewMine')}
                        </a>
                    </>
                )}
                {state === 'already_member' && (
                    <p className={styles.success}>{t('venue.group.page.alreadyMember')}</p>
                )}
                {state === 'full' && <p className={styles.notice}>{t('venue.group.page.full')}</p>}
                {state === 'unavailable' && (
                    <p className={styles.notice}>{t('venue.group.page.unavailable')}</p>
                )}
                {state === 'error' && (
                    <p
                        className={styles.error}
                        role="alert"
                    >
                        {errorText}
                    </p>
                )}
            </div>

            {(state === 'ready' || state === 'joining' || state === 'error') && (
                <>
                    <button
                        type="button"
                        className={styles.button}
                        disabled={state === 'joining'}
                        onClick={handleJoin}
                    >
                        {state === 'joining'
                            ? t('venue.group.page.joining')
                            : t('venue.group.page.confirm')}
                    </button>
                    <p className={styles.hint}>{t('venue.group.page.signInHint')}</p>
                </>
            )}
        </section>
    );
}
