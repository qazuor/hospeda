/**
 * One-click unsubscribe token of the venue notices (HOS-2267 6.5, reused by
 * HOS-2268 and HOS-2269).
 *
 * A stable HMAC token with no expiry, so the same link can sit in every mail of a
 * subscription. It is signed with the newsletter secret
 * (`HOSPEDA_NEWSLETTER_HMAC_SECRET`, plus `_PREV` on verify for key rotation), as
 * the owner-approved decision for HOS-2267 OQ-3: no new env var. What keeps the two
 * token families apart is the payload, never the key:
 *
 * - newsletter token payload: `{ sid, ch }`
 * - venue notice token payload: `{ s, k }` where `k` is the kind
 * - re-arm token payload (HOS-2267 OQ-6): `{ s, k: 'venue_event_rearm', x }` with `x` the
 *   expiry in epoch seconds; it lives in its own verifier, so an unsubscribe route never
 *   accepts it as an unsubscribe
 *
 * so a newsletter token never verifies here (no `s`/`k`) and a venue token never
 * verifies as a newsletter one (no `sid`/`ch`).
 *
 * `s` is the `venue_event_subscription.id` when `k` is `venue_event` and the
 * `venue_follow.id` when `k` is `venue_follow`.
 *
 * @module utils/venue-notifications/unsubscribe-token
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../env';

/** What a token unsubscribes: one event reminder, or the follow of one venue. */
export type VenueNotificationTokenKind = 'venue_event' | 'venue_follow';

/** Closed list of the kinds a token may carry. */
export const VENUE_NOTIFICATION_TOKEN_KINDS: readonly VenueNotificationTokenKind[] = [
    'venue_event',
    'venue_follow'
] as const;

/** Why {@link verifyVenueNotificationToken} refused a token. */
export type VenueNotificationTokenFailure =
    | 'empty'
    | 'malformed'
    | 'bad_signature'
    | 'bad_payload'
    | 'not_configured';

/** Result of {@link verifyVenueNotificationToken}. */
export type VerifyVenueNotificationTokenResult =
    | { readonly ok: true; readonly id: string; readonly kind: VenueNotificationTokenKind }
    | { readonly ok: false; readonly reason: VenueNotificationTokenFailure };

/** Longest token accepted; real ones are well under 200 characters. */
const MAX_TOKEN_LENGTH = 1024;

const UUID_PATTERN = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

const sign = ({ secret, payload }: { secret: string; payload: string }): Buffer =>
    createHmac('sha256', secret).update(payload).digest();

/** Secrets to verify against, newest first. Empty strings are dropped. */
function resolveSecrets({
    secret,
    secretPrev
}: {
    readonly secret: string | null | undefined;
    readonly secretPrev: string | null | undefined;
}): readonly string[] {
    return [secret, secretPrev].filter((value): value is string => Boolean(value));
}

/**
 * Builds the stable unsubscribe token of a subscription or follow.
 *
 * @param input.id - `venue_event_subscription.id` or `venue_follow.id`, per `kind`
 * @param input.kind - what the token unsubscribes
 * @param input.secret - signing secret; defaults to `HOSPEDA_NEWSLETTER_HMAC_SECRET` (`null` means none)
 * @returns the `<payload>.<signature>` token (base64url, no padding)
 * @throws Error when no secret is configured or `id` is not a UUID
 */
export function createVenueNotificationToken({
    id,
    kind,
    secret: secretOverride
}: {
    readonly id: string;
    readonly kind: VenueNotificationTokenKind;
    readonly secret?: string | null;
}): string {
    const secret =
        secretOverride === undefined ? env.HOSPEDA_NEWSLETTER_HMAC_SECRET : secretOverride;
    if (!secret) throw new Error('Missing HOSPEDA_NEWSLETTER_HMAC_SECRET');
    if (!UUID_PATTERN.test(id)) throw new Error('Venue notification token id must be a UUID');
    const payload = Buffer.from(JSON.stringify({ s: id, k: kind }), 'utf8').toString('base64url');
    return `${payload}.${sign({ secret, payload }).toString('base64url')}`;
}

/** Outcome of the shared signature check of every token of this module. */
type SignedPayloadResult =
    | { readonly ok: true; readonly parsed: Record<string, unknown> }
    | { readonly ok: false; readonly reason: VenueNotificationTokenFailure };

/** Checks length, signature (current and previous secret) and JSON shape of a raw token. */
function readSignedPayload({
    token,
    secret: secretOverride,
    secretPrev: secretPrevOverride
}: {
    readonly token: string;
    readonly secret?: string | null;
    readonly secretPrev?: string | null;
}): SignedPayloadResult {
    const secret =
        secretOverride === undefined ? env.HOSPEDA_NEWSLETTER_HMAC_SECRET : secretOverride;
    const secretPrev =
        secretPrevOverride === undefined
            ? env.HOSPEDA_NEWSLETTER_HMAC_SECRET_PREV
            : secretPrevOverride;
    if (typeof token !== 'string' || token.length === 0) return { ok: false, reason: 'empty' };
    if (token.length > MAX_TOKEN_LENGTH) return { ok: false, reason: 'malformed' };
    const secrets = resolveSecrets({ secret, secretPrev });
    if (secrets.length === 0) return { ok: false, reason: 'not_configured' };

    const dot = token.indexOf('.');
    if (dot <= 0 || dot === token.length - 1) return { ok: false, reason: 'malformed' };
    const payload = token.slice(0, dot);
    const provided = Buffer.from(token.slice(dot + 1), 'base64url');

    const signatureOk = secrets.some((candidate) => {
        const expected = sign({ secret: candidate, payload });
        return provided.length === expected.length && timingSafeEqual(provided, expected);
    });
    if (!signatureOk) return { ok: false, reason: 'bad_signature' };

    let parsed: unknown;
    try {
        parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch {
        return { ok: false, reason: 'bad_payload' };
    }
    if (typeof parsed !== 'object' || parsed === null) return { ok: false, reason: 'bad_payload' };
    return { ok: true, parsed: parsed as Record<string, unknown> };
}

/**
 * Verifies a token. Never throws: any problem is a `{ ok: false, reason }`.
 * The signature is compared in constant time against the current secret and, when
 * set, the previous one. A token of the other kind family (newsletter), a re-arm
 * token (own verifier below) or an unknown kind is refused.
 *
 * @param input.token - the raw token from the link
 * @param input.secret - current secret; defaults to `HOSPEDA_NEWSLETTER_HMAC_SECRET`
 * @param input.secretPrev - previous secret; defaults to `HOSPEDA_NEWSLETTER_HMAC_SECRET_PREV`
 * (`null` means none)
 * @returns the subscription/follow id and kind, or the reason it was refused
 */
export function verifyVenueNotificationToken({
    token,
    secret,
    secretPrev
}: {
    readonly token: string;
    readonly secret?: string | null;
    readonly secretPrev?: string | null;
}): VerifyVenueNotificationTokenResult {
    const signed = readSignedPayload({ token, secret, secretPrev });
    if (!signed.ok) return signed;
    const { s, k } = signed.parsed as { s?: unknown; k?: unknown };
    if (typeof s !== 'string' || !UUID_PATTERN.test(s)) return { ok: false, reason: 'bad_payload' };
    const kind = VENUE_NOTIFICATION_TOKEN_KINDS.find((candidate) => candidate === k);
    if (!kind) return { ok: false, reason: 'bad_payload' };
    return { ok: true, id: s, kind };
}

/** `k` of the re-arm token. It is NOT in {@link VENUE_NOTIFICATION_TOKEN_KINDS}, on purpose. */
const REARM_KIND = 'venue_event_rearm';

/** Result of {@link verifyVenueEventRearmToken}. */
export type VerifyVenueEventRearmTokenResult =
    | { readonly ok: true; readonly id: string; readonly expiresAt: Date }
    | { readonly ok: false; readonly reason: VenueNotificationTokenFailure | 'expired' };

/**
 * Builds the signed link token of «Avisame para la próxima fecha» (HOS-2267 OQ-6): it
 * names ONE `venue_event_subscription` and dies at `expiresAt` (the start of the next
 * date of the event). Same key as the unsubscribe token, never interchangeable with it:
 * the kind `venue_event_rearm` is refused by {@link verifyVenueNotificationToken}, and a
 * plain unsubscribe token has no expiry, so {@link verifyVenueEventRearmToken} refuses it.
 *
 * @param input.id - `venue_event_subscription.id`
 * @param input.expiresAt - instant after which the link no longer works
 * @param input.secret - signing secret; defaults to `HOSPEDA_NEWSLETTER_HMAC_SECRET`
 * @returns the `<payload>.<signature>` token (base64url, no padding)
 * @throws Error when no secret is configured or `id` is not a UUID
 */
export function createVenueEventRearmToken({
    id,
    expiresAt,
    secret: secretOverride
}: {
    readonly id: string;
    readonly expiresAt: Date;
    readonly secret?: string | null;
}): string {
    const secret =
        secretOverride === undefined ? env.HOSPEDA_NEWSLETTER_HMAC_SECRET : secretOverride;
    if (!secret) throw new Error('Missing HOSPEDA_NEWSLETTER_HMAC_SECRET');
    if (!UUID_PATTERN.test(id)) throw new Error('Venue notification token id must be a UUID');
    const payload = Buffer.from(
        JSON.stringify({ s: id, k: REARM_KIND, x: Math.floor(expiresAt.getTime() / 1000) }),
        'utf8'
    ).toString('base64url');
    return `${payload}.${sign({ secret, payload }).toString('base64url')}`;
}

/**
 * Verifies a re-arm token and its expiry. Never throws.
 *
 * @param input.token - the raw token from the link
 * @param input.now - clock injection; the token is expired at or after its `expiresAt`
 * @param input.secret - current secret; defaults to `HOSPEDA_NEWSLETTER_HMAC_SECRET`
 * @param input.secretPrev - previous secret; defaults to `HOSPEDA_NEWSLETTER_HMAC_SECRET_PREV`
 * @returns the subscription id and expiry, or the reason it was refused
 */
export function verifyVenueEventRearmToken({
    token,
    now = new Date(),
    secret,
    secretPrev
}: {
    readonly token: string;
    readonly now?: Date;
    readonly secret?: string | null;
    readonly secretPrev?: string | null;
}): VerifyVenueEventRearmTokenResult {
    const signed = readSignedPayload({ token, secret, secretPrev });
    if (!signed.ok) return signed;
    const { s, k, x } = signed.parsed as { s?: unknown; k?: unknown; x?: unknown };
    if (typeof s !== 'string' || !UUID_PATTERN.test(s)) return { ok: false, reason: 'bad_payload' };
    if (k !== REARM_KIND || typeof x !== 'number' || !Number.isFinite(x)) {
        return { ok: false, reason: 'bad_payload' };
    }
    const expiresAt = new Date(x * 1000);
    if (now.getTime() >= expiresAt.getTime()) return { ok: false, reason: 'expired' };
    return { ok: true, id: s, expiresAt };
}
