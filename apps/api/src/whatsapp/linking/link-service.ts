/**
 * WhatsApp phone linking service (HOS-2185 T-028, spec 6.4, AC-5).
 *
 * A panel user asks for a short single-use code, sends it from their phone,
 * and the webhook binds the sender number to that user. Only the sha256 hash of
 * a code is stored. The code is looked up by hash in the database (atomic
 * conditional UPDATE), so no app-side comparison of secrets happens.
 * Linking never writes `users.contact_info` (spec 6.4.6).
 *
 * @module whatsapp/linking/link-service
 */

import { createHash, randomInt } from 'node:crypto';
import {
    type WhatsappLinkCodeModel,
    type WhatsappLinkModel,
    whatsappLinkCodeModel,
    whatsappLinkModel
} from '@repo/db';
import { normalizeWhatsAppPhone } from '../channel/phone';
import { createLinkAttempts, type LinkAttemptsPort } from './link-attempts';

export {
    LINK_CODE_ATTEMPT_WINDOW_MS,
    LINK_CODE_MAX_FAILED_ATTEMPTS,
    type LinkAttemptsPort
} from './link-attempts';

/** Lifetime of a link code. */
export const LINK_CODE_TTL_MS = 15 * 60_000;

/**
 * Code format: `HOS-XXXX-XXXX` over an alphabet without look-alike characters
 * (no 0/O, 1/I/L): 31^8 ≈ 8.5e11 codes. The code travels prefilled in the
 * wa.me link, so the length costs the user nothing; it is what makes guessing
 * someone else's pending code impractical together with the attempt cap.
 */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const CODE_PATTERN = /^HOS([A-HJKMNP-Z2-9]{8})$/;

/**
 * Finds a code inside free text: `HOS` as its own token, then two groups of 4
 * code characters, each separated by at least one space, dot, underscore or
 * dash. The separators keep brand words ("hospeda para ...") from matching;
 * the look-arounds keep it from matching inside a longer word or number, and
 * reject a third dash-joined group ("HOS-K7PM-3QXD-JKMN"). Only the
 * whole-message path accepts a code with no separators.
 */
const EMBEDDED_CODE_PATTERN =
    /(?<![A-Z0-9])HOS[\s._-]+([A-HJKMNP-Z2-9]{4})[\s._-]+([A-HJKMNP-Z2-9]{4})(?![A-Z0-9]|[._-][A-HJKMNP-Z2-9]{4}(?![A-Z0-9]))/g;

const formatCode = (body: string): string => `HOS-${body.slice(0, 4)}-${body.slice(4)}`;

/** Ports the service needs from the persistence layer (injectable for tests). */
export interface LinkServiceDeps {
    readonly codes: Pick<
        WhatsappLinkCodeModel,
        'create' | 'consumeByHash' | 'invalidatePendingForUser'
    >;
    readonly links: Pick<
        WhatsappLinkModel,
        'findActiveByUser' | 'findActiveByPhone' | 'createActive'
    >;
    /** Attempt counter per sender (brute-force guard). */
    readonly attempts: LinkAttemptsPort;
}

/** Resolves the real models lazily so importing this module needs no DB. */
const defaultDeps = (): LinkServiceDeps => ({
    codes: whatsappLinkCodeModel,
    links: whatsappLinkModel,
    attempts: createLinkAttempts()
});

/** Thrown by {@link issueLinkCode} when the user already has an active link. */
export class WhatsappAlreadyLinkedError extends Error {
    /** Stable discriminator for route mapping. */
    public readonly code = 'WHATSAPP_ALREADY_LINKED' as const;

    constructor() {
        super('The user already has an active WhatsApp link');
        this.name = 'WhatsappAlreadyLinkedError';
    }
}

/** Result of {@link issueLinkCode}. */
export interface IssueLinkCodeResult {
    /** Plain code to show once to the user, e.g. `HOS-K7PM-3QXD`. Never persisted. */
    readonly code: string;
    readonly expiresAt: Date;
}

/** Result of {@link bindFromInbound}. */
export type BindFromInboundResult =
    | { readonly status: 'linked'; readonly userId: string; readonly phoneE164: string }
    | { readonly status: 'no_code' }
    | { readonly status: 'invalid_code' }
    | { readonly status: 'too_many_attempts' }
    | { readonly status: 'conflict'; readonly conflictsOn: 'user' | 'phone' };

/**
 * sha256 hex digest of a canonical link code: the only form a code is stored
 * or remembered in (HOS-2939 reuses it for the review context).
 *
 * @param code - Canonical `HOS-XXXX-XXXX` code.
 * @returns The hex digest.
 */
export const hashLinkCode = (code: string): string =>
    createHash('sha256').update(code).digest('hex');

const hashCode = hashLinkCode;

/**
 * Extracts a link code from an inbound text, tolerant to case, spaces, dashes
 * and surrounding punctuation. Accepts a message that is only the code, or a
 * code embedded in a sentence ("perdon, el codigo es hos-k7pm-3qxd") when
 * exactly one distinct code candidate is present. Two different candidates are
 * ambiguous and yield `null`, so one message never costs more than one attempt.
 *
 * @param input - `text`: the inbound message body.
 * @returns The canonical `HOS-XXXX-XXXX` code, or `null` when the text has none.
 *
 * @example
 * ```ts
 * parseLinkCode({ text: ' hos k7pm 3qxd ' }); // { code: 'HOS-K7PM-3QXD' }
 * parseLinkCode({ text: 'el codigo es hos-k7pm-3qxd gracias' }); // { code: 'HOS-K7PM-3QXD' }
 * ```
 */
export function parseLinkCode(input: { readonly text: string }): { readonly code: string | null } {
    const upper = input.text.toUpperCase();
    const whole = CODE_PATTERN.exec(upper.replace(/[^A-Z0-9]/g, ''));
    if (whole?.[1]) return { code: formatCode(whole[1]) };

    const candidates = new Set<string>();
    for (const match of upper.matchAll(EMBEDDED_CODE_PATTERN)) {
        candidates.add(formatCode(`${match[1]}${match[2]}`));
    }
    const [only] = candidates;
    return { code: candidates.size === 1 && only ? only : null };
}

/**
 * Issues a link code for a user, invalidating their previous pending code.
 *
 * @param input - `userId` and the current time.
 * @param deps - Persistence ports (defaults to the real models).
 * @returns The plain code and its expiry. Only its sha256 is stored.
 * @throws {WhatsappAlreadyLinkedError} When the user already has an active link.
 */
export async function issueLinkCode(
    input: { readonly userId: string; readonly now: Date },
    deps: LinkServiceDeps = defaultDeps()
): Promise<IssueLinkCodeResult> {
    if (await deps.links.findActiveByUser({ userId: input.userId })) {
        throw new WhatsappAlreadyLinkedError();
    }
    await deps.codes.invalidatePendingForUser({ userId: input.userId, now: input.now });
    let body = '';
    for (let i = 0; i < CODE_LENGTH; i += 1) {
        body += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
    }
    const code = formatCode(body);
    const expiresAt = new Date(input.now.getTime() + LINK_CODE_TTL_MS);
    await deps.codes.create({ userId: input.userId, codeHash: hashCode(code), expiresAt });
    return { code, expiresAt };
}

const isLinkConflict = (error: unknown): error is { conflictsOn: 'user' | 'phone' } =>
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'LINK_CONFLICT';

/**
 * Handles an inbound message from a number that may be sending a link code.
 *
 * A phone that is already linked is rejected BEFORE the code is consumed, so a
 * wrong-number attempt does not burn the user's code. Every code a sender
 * tries reserves one attempt BEFORE the lookup (atomic, so concurrent
 * messages cannot bypass it); past {@link LINK_CODE_MAX_FAILED_ATTEMPTS} per
 * window the sender is refused even if the code it sends now would match.
 *
 * @param input - `text`, the sender number as Meta reports it, and the time.
 * @param deps - Persistence ports (defaults to the real models).
 * @returns `linked`, `no_code` (not a code), `invalid_code` (unknown, used,
 *   expired or unreadable sender number), `too_many_attempts` or `conflict`.
 */
export async function bindFromInbound(
    input: { readonly text: string; readonly fromE164: string; readonly now: Date },
    deps: LinkServiceDeps = defaultDeps()
): Promise<BindFromInboundResult> {
    const { code } = parseLinkCode({ text: input.text });
    if (code === null) return { status: 'no_code' };

    let phoneE164: string;
    try {
        phoneE164 = normalizeWhatsAppPhone({ raw: input.fromE164 }).e164;
    } catch {
        return { status: 'invalid_code' };
    }

    const { allowed } = await deps.attempts.reserve({ phoneE164, now: input.now });
    if (!allowed) return { status: 'too_many_attempts' };
    if (await deps.links.findActiveByPhone({ phoneE164 })) {
        return { status: 'conflict', conflictsOn: 'phone' };
    }
    const userId = await deps.codes.consumeByHash({ codeHash: hashCode(code), now: input.now });
    if (userId === null) return { status: 'invalid_code' };

    try {
        await deps.links.createActive({ userId, phoneE164 });
    } catch (error) {
        if (isLinkConflict(error)) return { status: 'conflict', conflictsOn: error.conflictsOn };
        throw error;
    }
    return { status: 'linked', userId, phoneE164 };
}
