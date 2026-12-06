/**
 * @file subscription-return.ts
 * @description Pure logic of the Mercado Pago return screen (HOS-1979, HOS-1992).
 *
 * The payer comes back from Mercado Pago to `/{lang}/mi-cuenta/suscripcion/?subscription=<id>`
 * (the API composes that `back_url`). The screen reads the REAL status of that
 * attempt and shows one of three outcomes: confirmed, processing, or rejected.
 *
 * Status spelling: this is the API's `SubscriptionRead.status` (upper-case row
 * status, e.g. `CHARGE_DECLINED`), not the domain enum of the old billing.
 */
import {
    resolveDeclaredPayerEmail,
    resolveSignupRejection,
    type SignupRejection
} from '@/lib/billing/signup-checkout';
import { resolveSafeExternalUrl } from '@/lib/safe-external-url';

/** Query parameter holding our subscription id on the return trip. */
export const RETURN_SUBSCRIPTION_PARAM = 'subscription';

/** First poll delay while the webhook has not arrived; later reads back off from here. */
export const RETURN_POLL_INTERVAL_MS = 3000;

/**
 * The read schedule after the first status read (HOS-2767): bounded, never open-ended, and
 * longer than the provider's notice. Production measured 15-35 s between paying and the notice,
 * so the old ten reads at 3 s (30 s) gave up before a normal notice and showed the card's
 * actions to someone who had already paid. Ten reads at 3 s, six at 5 s, six at 10 s: 2 minutes.
 */
const RETURN_POLL_SCHEDULE: readonly { readonly reads: number; readonly delayMs: number }[] = [
    { reads: 10, delayMs: RETURN_POLL_INTERVAL_MS },
    { reads: 6, delayMs: 5000 },
    { reads: 6, delayMs: 10_000 }
];

/** Maximum number of status reads after the first one. */
export const RETURN_POLL_MAX_ATTEMPTS = RETURN_POLL_SCHEDULE.reduce(
    (total, step) => total + step.reads,
    0
);

/** How long the screen keeps checking before it gives the actions back with a warning. */
export const RETURN_POLL_TIMEOUT_MS = RETURN_POLL_SCHEDULE.reduce(
    (total, step) => total + step.reads * step.delayMs,
    0
);

/**
 * Delay before the next status read, backing off as the check goes on.
 *
 * @param input.attempt - Reads already done after the first one.
 * @returns Milliseconds to wait; past the schedule, the last step's delay.
 */
export function returnPollDelayMs({ attempt }: { readonly attempt: number }): number {
    let remaining = attempt;
    for (const step of RETURN_POLL_SCHEDULE) {
        if (remaining < step.reads) return step.delayMs;
        remaining -= step.reads;
    }
    return RETURN_POLL_SCHEDULE.at(-1)?.delayMs ?? RETURN_POLL_INTERVAL_MS;
}

/** The outcome the screen renders. */
export type ReturnView =
    | 'confirmed'
    | 'processing'
    | 'stillProcessing'
    | 'rejected'
    | 'closed'
    | 'unknown';

const UUID_PREFIX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * Query parameter the confirmed return adds before reloading (HOS-2767). Its presence on the
 * reloaded URL is what stops a second reload, so no browser storage is involved.
 */
export const RETURN_REFRESHED_PARAM = 'refreshed';

/**
 * Whether this load already is the one reload a confirmed return makes (HOS-2767).
 *
 * @param input.search - `Astro.url.search` or `window.location.search`.
 * @returns `true` when the URL carries `refreshed=1`.
 */
export function parseReturnRefreshed({ search }: { readonly search: string }): boolean {
    return new URLSearchParams(search).get(RETURN_REFRESHED_PARAM) === '1';
}

/**
 * The URL a confirmed return reloads to: the same page, marked as already refreshed.
 *
 * @param input.href - The current `window.location.href`.
 * @returns The same URL with `refreshed=1`.
 */
export function withReturnRefreshedParam({ href }: { readonly href: string }): string {
    const url = new URL(href);
    url.searchParams.set(RETURN_REFRESHED_PARAM, '1');
    return url.toString();
}

/**
 * Read our subscription id from the return URL's query string.
 *
 * Tolerant on purpose: if the provider glued its own `?preapproval_id=` onto a
 * back_url that already had a query, the value arrives as `<uuid>?preapproval_id=...`;
 * only the leading UUID is taken.
 *
 * @param input.search - `Astro.url.search` or `window.location.search`.
 * @returns The subscription id, or `null` when absent or malformed.
 */
export function parseReturnSubscriptionId({ search }: { readonly search: string }): string | null {
    const value = new URLSearchParams(search).get(RETURN_SUBSCRIPTION_PARAM);
    const match = value ? UUID_PREFIX.exec(value) : null;
    return match ? match[0].toLowerCase() : null;
}

/**
 * Map a subscription status read to the outcome shown.
 *
 * Fail-safe direction: anything unrecognised never claims success.
 *
 * @param input.status - `SubscriptionRead.status`, or `null` when the read failed.
 * @param input.pollsExhausted - The bounded polling ended while still pending.
 */
export function resolveReturnView({
    status,
    pollsExhausted
}: {
    readonly status: string | null;
    readonly pollsExhausted: boolean;
}): ReturnView {
    switch (status) {
        case 'ACTIVE':
        case 'CANCEL_SCHEDULED':
            return 'confirmed';
        case 'PENDING_AUTHORIZATION':
            return pollsExhausted ? 'stillProcessing' : 'processing';
        case 'CHARGE_DECLINED':
            return 'rejected';
        case 'ABANDONED':
        case 'CANCELLED':
            return 'closed';
        default:
            return 'unknown';
    }
}

/**
 * Whether another status read should be scheduled.
 *
 * @param input.view - Current outcome.
 * @param input.attempt - Reads already done after the first one.
 */
export function shouldPollAgain({
    view,
    attempt
}: {
    readonly view: ReturnView;
    readonly attempt: number;
}): boolean {
    return view === 'processing' && attempt < RETURN_POLL_MAX_ATTEMPTS;
}

/**
 * Whether the retry must ask for the payer email first.
 *
 * The rejected attempt stored the email the payer declared (HOS-1890); when it is
 * present and valid the retry reuses it as is. Otherwise the same declared-email
 * field as the checkout is shown, never a silent default to the account email.
 */
export function retryNeedsEmailField({
    declaredPayerEmail
}: {
    readonly declaredPayerEmail: string | null;
}): boolean {
    return !(declaredPayerEmail && resolveDeclaredPayerEmail({ value: declaredPayerEmail }).ok);
}

/**
 * Email to send with the retry: the attempt's declared email when usable, else the
 * one typed in the field.
 */
export function resolveRetryPayerEmail({
    declaredPayerEmail,
    typed
}: {
    readonly declaredPayerEmail: string | null;
    readonly typed: string;
}): { readonly ok: true; readonly email: string } | { readonly ok: false } {
    if (!retryNeedsEmailField({ declaredPayerEmail })) {
        return resolveDeclaredPayerEmail({ value: declaredPayerEmail });
    }
    return resolveDeclaredPayerEmail({ value: typed });
}

/** Result of the one-click retry. */
export type RetryOutcome =
    | { readonly kind: 'redirect'; readonly url: string }
    | { readonly kind: 'rejected'; readonly rejection: SignupRejection };

/** Minimal slice of `billingSubscriptionApi.start` the retry depends on. */
export type StartCheckout = (input: {
    readonly billingOptionId: string;
    readonly payerEmail: string;
}) => Promise<
    | { readonly ok: true; readonly data: { readonly checkoutUrl: string } }
    | { readonly ok: false; readonly error: unknown }
>;

/**
 * Start ONE new checkout for the same billing option after a rejected attempt.
 *
 * Exactly one call, no loop and no retry on failure: Mercado Pago rate-limits
 * authorizations (HOS-1968), so a throttled answer is surfaced as a message and
 * the person decides when to press again.
 *
 * @param input.start - The start-checkout call (`billingSubscriptionApi.start`).
 * @param input.billingOptionId - Option of the rejected attempt.
 * @param input.payerEmail - Email to declare for the new authorization.
 */
export async function retryCheckout({
    start,
    billingOptionId,
    payerEmail
}: {
    readonly start: StartCheckout;
    readonly billingOptionId: string;
    readonly payerEmail: string;
}): Promise<RetryOutcome> {
    try {
        const result = await start({ billingOptionId, payerEmail });
        if (!result.ok) {
            return { kind: 'rejected', rejection: resolveSignupRejection({ error: result.error }) };
        }
        const url = resolveSafeExternalUrl(result.data.checkoutUrl);
        if (url) return { kind: 'redirect', url };
        return { kind: 'rejected', rejection: resolveSignupRejection({}) };
    } catch {
        return { kind: 'rejected', rejection: resolveSignupRejection({}) };
    }
}

/** Declined signups to mount as notices: the one the return screen already shows is left out. */
export function selectDeclinedNoticesToShow<T extends { readonly subscriptionId: string }>(input: {
    readonly declinedSignups: readonly T[];
    readonly returnSubscriptionId: string | null;
}): readonly T[] {
    return input.declinedSignups.filter(
        (notice) => notice.subscriptionId !== input.returnSubscriptionId
    );
}

/**
 * What the server renders for the card while a payer returns from Mercado Pago (HOS-2767).
 *
 * The card list is read before the return status, so a notice landing between the two leaves a
 * card that still shows the attempt before its payment («Terminar el pago», «Cancelar este
 * intento»). Those sections start hidden while the attempt is still being checked AND while it
 * is confirmed over such a stale card, because the first paint happens before hydration.
 *
 * When the protected detail read failed (`returnStatus` null) but the returning id is an owned
 * card that is still pending, the check starts from that card: the island polls with the actions
 * hidden instead of showing them under an «unknown» view that never polls.
 *
 * @param input.returnStatus - The returning attempt's status from the protected read, or null
 * @param input.cardStatus - That attempt's status in the card list snapshot, or null when absent
 * @returns The status the island starts from, `cardConfirmed` and `hideSections`
 */
export function resolveReturnCardState({
    returnStatus,
    cardStatus
}: {
    readonly returnStatus: string | null;
    readonly cardStatus: string | null;
}): {
    readonly initialStatus: string | null;
    readonly cardConfirmed: boolean;
    readonly hideSections: boolean;
} {
    const initialStatus =
        returnStatus ?? (cardStatus === 'PENDING_AUTHORIZATION' ? 'PENDING_AUTHORIZATION' : null);
    const cardConfirmed =
        resolveReturnView({ status: cardStatus, pollsExhausted: false }) === 'confirmed';
    const returnConfirmed =
        resolveReturnView({ status: initialStatus, pollsExhausted: false }) === 'confirmed';
    return {
        initialStatus,
        cardConfirmed,
        hideSections:
            initialStatus === 'PENDING_AUTHORIZATION' || (returnConfirmed && !cardConfirmed)
    };
}
