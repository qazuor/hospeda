/**
 * @file VenueGuestListSignup.client.tsx
 * @description Public "Anotate en la lista" island of one venue agenda event
 * (HOS-2274).
 *
 * ## Why it is an island and not page markup
 *
 * The venue detail page is cached and session-blind
 * (rule `cacheable-pages-are-session-blind` of `scripts/check-web-cache-contract.ts`). Whether the list is open,
 * full or closed, and whether the visitor is signed in, are both facts that
 * change between requests, so neither can be in the HTML. The island renders
 * NOTHING during SSR: it reads the venue-zone date after mount, asks
 * `GET /public/venues/:id/events/:eventId/guest-list-status` and resolves the
 * session itself. A `404` means the event has no list, and the island stays
 * empty.
 *
 * ## States
 *
 * open (form), full, closed, sign-in required (a link, never a redirect on
 * load), email not verified (answered by the register call as
 * `EMAIL_NOT_VERIFIED`; offers a resend) and done (the short code).
 *
 * Hydration: callers MUST use `client:idle`. The island renders nothing at SSR
 * (loading state), and `client:visible` observes the island's children, so with
 * none it would never hydrate (HOS-2274).
 */

import type { VenueGuestListMyEntry, VenueGuestListPublicStatus } from '@repo/schemas';
import {
    VENUE_EVENT_TIME_ZONE,
    VENUE_GUEST_LIST_RETENTION_DAYS,
    VenueGuestEntryStatusEnum
} from '@repo/schemas';
import type { JSX } from 'react';
import { useCallback, useEffect, useState } from 'react';
import { useAccountPermissions } from '@/hooks/use-account-permissions';
import { resendVerificationEmail } from '@/lib/auth-client';
import { buildAuthContinuePath } from '@/lib/auth-continue';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import {
    classifyRegisterFailure,
    fetchMyGuestEntries,
    type GuestListEventShape,
    type GuestListRegisterFailure,
    upcomingGuestListDates,
    venueGuestListApi,
    venueToday
} from '@/lib/venue/venue-guest-list';
import { VenueGuestListRegistered } from './VenueGuestListRegistered';
import styles from './VenueGuestListSignup.module.css';

/** Props for {@link VenueGuestListSignup}. */
export interface VenueGuestListSignupProps {
    readonly venueId: string;
    readonly event: GuestListEventShape & { readonly id: string };
    readonly locale: SupportedLocale;
    /** Sign-in URL with the return path, built by the page. */
    readonly signInHref: string;
}

type PanelState =
    | { readonly kind: 'loading' }
    | { readonly kind: 'hidden' }
    | { readonly kind: 'ready'; readonly status: VenueGuestListPublicStatus }
    | { readonly kind: 'done'; readonly code: string };

/** Renders a `YYYY-MM-DD` as a short day label without the UTC-midnight off-by-one. */
function formatOccurrence({
    date,
    locale
}: {
    readonly date: string;
    readonly locale: SupportedLocale;
}): string {
    const [year, month, day] = date.split('-').map(Number);
    return formatDate({
        date: new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1),
        locale,
        options: { weekday: 'short', day: 'numeric', month: 'long' }
    });
}

/** Entry states that mean the visitor still holds a place on the list. */
const ACTIVE_ENTRY_STATUSES: readonly string[] = [
    VenueGuestEntryStatusEnum.CONFIRMED,
    VenueGuestEntryStatusEnum.CHECKED_IN
];

/** The closing time of the list as 24-hour `HH:MM` in the venue's zone. */
function formatClosesAt({
    closesAt,
    locale
}: {
    readonly closesAt: string;
    readonly locale: SupportedLocale;
}): string {
    return formatDate({
        date: new Date(closesAt),
        locale,
        options: {
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
            timeZone: VENUE_EVENT_TIME_ZONE
        }
    });
}

/**
 * Sign-up control of one event's guest list.
 *
 * @param props - See {@link VenueGuestListSignupProps}.
 */
export function VenueGuestListSignup({
    venueId,
    event,
    locale,
    signInHref
}: VenueGuestListSignupProps): JSX.Element | null {
    const { t, tPlural } = createTranslations(locale);
    const { user, isResolved } = useAccountPermissions();
    const [dates, setDates] = useState<readonly string[] | null>(null);
    const [date, setDate] = useState<string | null>(null);
    const [state, setState] = useState<PanelState>({ kind: 'loading' });
    const [companions, setCompanions] = useState(0);
    const [submitting, setSubmitting] = useState(false);
    const [failure, setFailure] = useState<GuestListRegisterFailure | null>(null);
    const [resend, setResend] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
    // The visitor's own entries; `null` until they are read.
    const [mine, setMine] = useState<readonly VenueGuestListMyEntry[] | null>(null);

    // The clock is read after mount only: the page is cached, SSR has no "today".
    useEffect(() => {
        const available = upcomingGuestListDates({ event, today: venueToday() });
        setDates(available);
        setDate(available[0] ?? null);
        if (available.length === 0) setState({ kind: 'hidden' });
    }, [event]);

    useEffect(() => {
        if (date === null) return;
        let cancelled = false;
        setState({ kind: 'loading' });
        setFailure(null);
        void (async () => {
            const result = await venueGuestListApi.getPublicStatus({
                venueId,
                eventId: event.id,
                date
            });
            if (cancelled) return;
            setState(result.ok ? { kind: 'ready', status: result.data } : { kind: 'hidden' });
            if (result.ok) setCompanions((current) => Math.min(current, result.data.maxCompanions));
        })();
        return () => {
            cancelled = true;
        };
    }, [venueId, event.id, date]);

    const hasList = state.kind === 'ready';
    const userId = user?.id;
    useEffect(() => {
        if (!userId || !hasList) return;
        let cancelled = false;
        void (async () => {
            const result = await fetchMyGuestEntries({ userId });
            // A failed read shows the form; the register call still refuses a duplicate.
            if (!cancelled) setMine(result);
        })();
        return () => {
            cancelled = true;
        };
    }, [userId, hasList]);

    const submit = useCallback(async () => {
        if (date === null || submitting) return;
        setSubmitting(true);
        setFailure(null);
        const result = await venueGuestListApi.register({
            eventId: event.id,
            date,
            companions
        });
        setSubmitting(false);
        if (result.ok) {
            setState({ kind: 'done', code: result.data.shortCode });
            return;
        }
        const reason = classifyRegisterFailure({ error: result.error });
        setFailure(reason);
        if (reason === 'full' || reason === 'closed') {
            setState((current) =>
                current.kind === 'ready'
                    ? {
                          kind: 'ready',
                          status: { ...current.status, open: false, full: reason === 'full' }
                      }
                    : current
            );
        }
    }, [companions, date, event.id, submitting]);

    const resendVerification = useCallback(async () => {
        if (!user || resend === 'sending') return;
        setResend('sending');
        try {
            const result = await resendVerificationEmail({
                email: user.email,
                // The link can be opened where nobody is signed in, and it
                // signs the person in (HOS-3226).
                callbackURL: new URL(
                    buildAuthContinuePath({
                        locale,
                        destination: {
                            kind: 'internal',
                            path: `${window.location.pathname}${window.location.search}${window.location.hash}`
                        }
                    }),
                    window.location.origin
                ).href
            });
            setResend(result.error ? 'error' : 'sent');
        } catch {
            setResend('error');
        }
    }, [locale, resend, user]);

    if (state.kind === 'loading' || state.kind === 'hidden') {
        return null;
    }

    const title = t('venue.guestList.public.title', 'Lista de invitados');

    if (state.kind === 'done') {
        return (
            <section
                className={styles.root}
                aria-label={title}
                data-testid="guest-list-done"
            >
                <p
                    className={styles.success}
                    role="status"
                >
                    {t('venue.guestList.public.success', 'Listo, estás en la lista.')}
                </p>
                <p className={styles.code}>
                    {t('venue.guestList.public.code', 'Tu código: {{code}}', { code: state.code })}
                </p>
                <a
                    className={styles.link}
                    href={buildUrl({ locale, path: 'mi-cuenta/reservas' })}
                >
                    {t('venue.guestList.public.seeMine', 'Ver mis reservas')}
                </a>
            </section>
        );
    }

    const { status } = state;
    const myEntry = mine?.find(
        (entry) =>
            entry.eventId === event.id &&
            entry.occurrenceDate === date &&
            ACTIVE_ENTRY_STATUSES.includes(entry.status)
    );
    const hasDateChoice = (dates?.length ?? 0) > 1;
    const dateSelector = hasDateChoice ? (
        <label className={styles.field}>
            <span>{t('venue.guestList.public.dateLabel', 'Fecha')}</span>
            <select
                className={styles.input}
                value={date ?? ''}
                onChange={(changeEvent) => setDate(changeEvent.target.value)}
            >
                {(dates ?? []).map((value) => (
                    <option
                        key={value}
                        value={value}
                    >
                        {formatOccurrence({ date: value, locale })}
                    </option>
                ))}
            </select>
        </label>
    ) : null;

    // Already signed up: show the place and its code instead of the form.
    if (user && myEntry) {
        return (
            <VenueGuestListRegistered
                className={styles.root}
                title={title}
                shortCode={myEntry.shortCode}
                locale={locale}
            >
                {dateSelector}
            </VenueGuestListRegistered>
        );
    }

    if (!status.open) {
        return (
            <section
                className={styles.root}
                aria-label={title}
            >
                {dateSelector}
                <p
                    className={styles.closed}
                    role="status"
                    data-testid={status.full ? 'guest-list-full' : 'guest-list-closed'}
                >
                    {status.full
                        ? t('venue.guestList.public.full', 'Lista llena')
                        : t('venue.guestList.public.closed', 'Lista cerrada')}
                </p>
            </section>
        );
    }

    const closesAtLabel = status.closesAt
        ? t('venue.guestList.public.closesAt', 'La lista cierra a las {{time}}.', {
              time: formatClosesAt({ closesAt: status.closesAt, locale })
          })
        : null;

    return (
        <section
            className={styles.root}
            aria-label={title}
        >
            <h3 className={styles.title}>{title}</h3>
            {dateSelector}
            {closesAtLabel ? <p className={styles.hint}>{closesAtLabel}</p> : null}

            {isResolved && !user ? (
                <a
                    className={styles.cta}
                    href={signInHref}
                    data-testid="guest-list-sign-in"
                >
                    {t('venue.guestList.public.signIn', 'Ingresá para anotarte')}
                </a>
            ) : null}

            {isResolved && user && mine !== null ? (
                <form
                    className={styles.form}
                    onSubmit={(submitEvent) => {
                        submitEvent.preventDefault();
                        void submit();
                    }}
                >
                    {status.maxCompanions > 0 ? (
                        <label className={styles.field}>
                            <span>
                                {t('venue.guestList.public.companionsLabel', 'Acompañantes')}
                            </span>
                            <input
                                className={styles.input}
                                type="number"
                                inputMode="numeric"
                                min={0}
                                max={status.maxCompanions}
                                value={companions}
                                onChange={(changeEvent) => {
                                    const parsed = Number.parseInt(changeEvent.target.value, 10);
                                    setCompanions(
                                        Number.isNaN(parsed)
                                            ? 0
                                            : Math.max(0, Math.min(status.maxCompanions, parsed))
                                    );
                                }}
                            />
                            <span className={styles.hint}>
                                {t(
                                    'venue.guestList.public.companionsHelp',
                                    'Hasta {{max}} acompañantes. La lista cuenta personas.',
                                    { max: status.maxCompanions }
                                )}
                            </span>
                        </label>
                    ) : null}
                    <p className={styles.privacy}>
                        {tPlural('venue.guestList.public.privacy', VENUE_GUEST_LIST_RETENTION_DAYS)}
                    </p>
                    <button
                        type="submit"
                        className={styles.cta}
                        disabled={submitting}
                    >
                        {submitting
                            ? t('venue.guestList.public.submitting', 'Anotando…')
                            : t('venue.guestList.public.submit', 'Anotarme')}
                    </button>
                </form>
            ) : null}

            {failure === 'email-not-verified' ? (
                <div
                    className={styles.notice}
                    role="alert"
                    data-testid="guest-list-email-not-verified"
                >
                    <p>
                        {t(
                            'venue.guestList.public.emailNotVerified',
                            'Para anotarte tenés que verificar tu email primero.'
                        )}
                    </p>
                    <button
                        type="button"
                        className={styles.link}
                        disabled={resend === 'sending' || resend === 'sent'}
                        onClick={() => void resendVerification()}
                    >
                        {t('venue.guestList.public.resend', 'Reenviar email de verificación')}
                    </button>
                    {resend === 'sent' ? (
                        <p role="status">
                            {t(
                                'venue.guestList.public.resendSent',
                                'Te mandamos el email de verificación.'
                            )}
                        </p>
                    ) : null}
                    {resend === 'error' ? (
                        <p role="alert">
                            {t(
                                'venue.guestList.public.resendError',
                                'No pudimos enviar el email. Probá de nuevo en un rato.'
                            )}
                        </p>
                    ) : null}
                </div>
            ) : null}
            {failure === 'already-registered' ? (
                <p
                    className={styles.notice}
                    role="alert"
                >
                    {t(
                        'venue.guestList.public.alreadyRegistered',
                        'Ya estás anotado en esta fecha.'
                    )}{' '}
                    <a
                        className={styles.link}
                        href={buildUrl({ locale, path: 'mi-cuenta/reservas' })}
                    >
                        {t('venue.guestList.public.seeMine', 'Ver mis reservas')}
                    </a>
                </p>
            ) : null}
            {failure === 'rate-limited' ? (
                <p
                    className={styles.notice}
                    role="alert"
                >
                    {t(
                        'venue.guestList.public.rateLimited',
                        'Hiciste demasiados intentos. Probá de nuevo más tarde.'
                    )}
                </p>
            ) : null}
            {failure === 'sign-in' || failure === 'error' ? (
                <p
                    className={styles.notice}
                    role="alert"
                >
                    {failure === 'sign-in' ? (
                        <a
                            className={styles.link}
                            href={signInHref}
                        >
                            {t('venue.guestList.public.signIn', 'Ingresá para anotarte')}
                        </a>
                    ) : (
                        t('venue.guestList.public.error', 'No pudimos anotarte. Probá de nuevo.')
                    )}
                </p>
            ) : null}
        </section>
    );
}
