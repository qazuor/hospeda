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

/** Lifetime of a link code. */
export const LINK_CODE_TTL_MS = 15 * 60_000;

/** Code format: `HOS-` followed by 6 digits. */
const CODE_PREFIX = 'HOS-';
const CODE_DIGITS = 6;
const CODE_PATTERN = /^\W*HOS[\s-]*(\d{6})\W*$/i;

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
}

/** Resolves the real models lazily so importing this module needs no DB. */
const defaultDeps = (): LinkServiceDeps => ({
    codes: whatsappLinkCodeModel,
    links: whatsappLinkModel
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
    /** Plain code to show once to the user, e.g. `HOS-482913`. Never persisted. */
    readonly code: string;
    readonly expiresAt: Date;
}

/** Result of {@link bindFromInbound}. */
export type BindFromInboundResult =
    | { readonly status: 'linked'; readonly userId: string; readonly phoneE164: string }
    | { readonly status: 'no_code' }
    | { readonly status: 'invalid_code' }
    | { readonly status: 'conflict'; readonly conflictsOn: 'user' | 'phone' };

const hashCode = (code: string): string => createHash('sha256').update(code).digest('hex');

/**
 * Extracts a link code from an inbound text, tolerant to case, spaces and a
 * missing dash. The whole message must be the code.
 *
 * @param input - `text`: the inbound message body.
 * @returns The canonical `HOS-NNNNNN` code, or `null` when the text is not one.
 *
 * @example
 * ```ts
 * parseLinkCode({ text: ' hos 482913 ' }); // { code: 'HOS-482913' }
 * ```
 */
export function parseLinkCode(input: { readonly text: string }): { readonly code: string | null } {
    const match = CODE_PATTERN.exec(input.text.trim());
    return { code: match?.[1] ? `${CODE_PREFIX}${match[1]}` : null };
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
    const code = `${CODE_PREFIX}${String(randomInt(0, 10 ** CODE_DIGITS)).padStart(CODE_DIGITS, '0')}`;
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
 * wrong-number attempt does not burn the user's code.
 *
 * @param input - `text`, the sender number as Meta reports it, and the time.
 * @param deps - Persistence ports (defaults to the real models).
 * @returns `linked`, `no_code` (not a code), `invalid_code` (unknown, used,
 *   expired or unreadable sender number) or `conflict`.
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
