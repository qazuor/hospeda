/**
 * Linking port of the inbound processor (HOS-2185 T-029, spec 6.4 steps 3 and
 * 5, AC-5, AC-6).
 *
 * Decides, for each readable inbound message, whether linking answers it:
 *
 * - sender with an active link: not handled, the conversation takes it;
 * - sender without one that sends a link code: {@link bindFromInbound} and a
 *   reply per outcome. A fresh link is answered with the one-time Hospedín
 *   welcome built from the account's tools (HOS-2971). Past the attempt cap
 *   the reply is sent once per window, so a brute-forcing sender gets no
 *   per-attempt oracle;
 * - sender without one that sends anything else (also a revoked number): an
 *   `unlinked_notice` with the panel URL to every message, behind the shared
 *   fixed-reply brake (one per 10 min per number, HOS-2921).
 *
 * HOS-2939 (number already linked to another account):
 *
 * - a conflict answers per side: the NUMBER conflict comes with the
 *   "Pedir revisión" button (text alone if the buttons cannot be sent), the
 *   ACCOUNT conflict with its own text. Neither names the other account;
 * - a linked number that sends a VALID code of ANOTHER account (read without
 *   consuming it) is a number conflict, not a conversation message; any other
 *   message of a linked number still goes to the conversation;
 * - the button tap (`wa_link_review:request`, data-free) opens a review request
 *   for the sender; every other button is untouched;
 * - an admin's outcome the bot could not deliver (24 h window closed) is sent
 *   once with the number's next message (`requester_notified_at`, D-5).
 *
 * Failure model: a reply that fails to send is logged and never retried. The
 * code is already spent, the attempt already counted and the window slot
 * already taken, so a retry would answer the wrong thing or burn another
 * attempt. A sender number that cannot be read is dropped without a reply (no
 * valid recipient exists). Infrastructure errors (database, Redis) propagate so
 * the processor leaves the row for the recovery cron. Logs carry ids only.
 *
 * @module whatsapp/linking/linking-port
 */

import {
    type WhatsappLinkCodeModel,
    type WhatsappLinkModel,
    type WhatsappLinkReviewRequestModel,
    whatsappLinkCodeModel,
    whatsappLinkModel,
    whatsappLinkReviewRequestModel
} from '@repo/db';
import { env } from '../../utils/env';
import { apiLogger } from '../../utils/logger';
import type { OutboundKind } from '../channel/outbound-sender';
import { InvalidWhatsAppPhoneError, normalizeWhatsAppPhone } from '../channel/phone';
import {
    buildLinkReviewRejectedNotice,
    buildUnlinkedNotice,
    LINK_REVIEW_BUTTON_ID,
    WHATSAPP_COPY
} from '../copy';
import { createFixedReplyBrake, WHATSAPP_FIXED_REPLY_INTERVAL_MS } from '../gate/fixed-reply-brake';
import {
    type BuildLinkWelcomeText,
    buildLinkWelcomeOrFallback
} from '../menu/link-welcome-fallback';
import type {
    InboundProcessorDeps,
    InboundRow,
    LinkingPort
} from '../processing/inbound-processor';
import { createLinkAttempts, type LinkAttemptsPort } from './link-attempts';
import { defaultSendLinkButtons, type SendLinkButtons } from './link-buttons';

import { requestLinkReview } from './link-review';
import { createLinkReviewContext, type LinkReviewContextPort } from './link-review-context';
import {
    bindFromInbound,
    hashLinkCode,
    LINK_CODE_ATTEMPT_WINDOW_MS,
    parseLinkCode
} from './link-service';
import {
    createReplyWindow,
    type ReleasableReplyWindowPort,
    type ReplyWindowPort
} from './reply-window';

export type { SendLinkButtons } from './link-buttons';

/**
 * A deferred outcome notice older than this is stale (HOS-2939 D-5): it is
 * marked delivered without being sent, so a number that writes months later
 * does not get news about a request it forgot.
 */
export const LINK_REVIEW_NOTICE_MAX_AGE_MS = 30 * 24 * 60 * 60_000;

/** Path of the assistant panel page, appended to the site URL. */
export const PANEL_PATH = '/es/mi-cuenta/asistentes-ia/';

/** Path of the contact page, appended to the site URL (HOS-2939 rejected notice). */
export const CONTACT_PATH = '/es/contacto/';

/** Everything the linking port depends on. */
export interface LinkingPortDeps {
    /** The processor's reply sender. */
    readonly sendReply: InboundProcessorDeps['sendReply'];
    readonly bind: typeof bindFromInbound;
    readonly links: Pick<WhatsappLinkModel, 'findActiveByPhone'>;
    /** Read-only code lookup (HOS-2939 D-6): never consumes the code. */
    readonly codes: Pick<WhatsappLinkCodeModel, 'findPendingByHash'>;
    /**
     * The per-sender attempt counter `bindFromInbound` uses (spec 6.5). A
     * linked number's code lookup reserves from the SAME budget, so it is no
     * unlimited validity oracle.
     */
    readonly attempts: LinkAttemptsPort;
    /** Resolved requests whose outcome the bot still owes the number (D-5). */
    readonly reviews: Pick<
        WhatsappLinkReviewRequestModel,
        'findUnnotifiedResolvedByPhone' | 'markRequesterNotified'
    >;
    /** Remembers the code behind a number conflict for the review tap (D-6). */
    readonly reviewContext: LinkReviewContextPort;
    /** Opens a review request for a tap (HOS-2939 spec 6.2). */
    readonly requestReview: (input: {
        readonly phoneE164: string;
        readonly inboundId: string;
        readonly now: Date;
    }) => ReturnType<typeof requestLinkReview>;
    /** Sends the buttons message of a number conflict. */
    readonly sendButtons: SendLinkButtons;
    /** Absolute URL of the assistant panel page. */
    readonly panelUrl: () => string;
    /** Absolute URL of the contact page. */
    readonly contactUrl: () => string;
    readonly now: () => Date;
    /**
     * HOS-2971: the one-time welcome of a fresh link, derived from the account's
     * tools. Required and injected (normally `buildLinkWelcomeForUser`), so this
     * module never loads the actor lookup or the tool registry.
     */
    readonly buildWelcome: BuildLinkWelcomeText;
    /** Shared fixed-reply brake of the unlinked notice (10 min per number, HOS-2921). */
    readonly fixedReplyBrake?: ReleasableReplyWindowPort;
    /**
     * Gate of the review-tap acknowledgement (HOS-2939): one answer per number
     * per 10 min, so repeated taps cannot farm outbound messages. The request
     * logic still runs on every tap; only the reply is dropped.
     */
    readonly reviewTapWindow?: ReleasableReplyWindowPort;
    /** Gate of the "too many attempts" reply (same window as the cap). */
    readonly capWindow?: ReplyWindowPort;
}

const siteUrl = (): string => env.HOSPEDA_SITE_URL.replace(/\/+$/, '');
const defaultPanelUrl = (): string => `${siteUrl()}${PANEL_PATH}`;
const defaultContactUrl = (): string => `${siteUrl()}${CONTACT_PATH}`;

/**
 * Builds the linking port the inbound processor composes in.
 *
 * @param input - `sendReply` and `buildWelcome` are required; every other
 *   dependency defaults to the real one (lazily, so importing this module
 *   needs no database).
 * @returns A {@link LinkingPort}.
 */
export function createLinkingPort(
    input: Pick<LinkingPortDeps, 'sendReply' | 'buildWelcome'> & Partial<LinkingPortDeps>
): LinkingPort {
    const { sendReply } = input;
    const bind = input.bind ?? bindFromInbound;
    const links = input.links ?? whatsappLinkModel;
    const codes = input.codes ?? whatsappLinkCodeModel;
    const attempts = input.attempts ?? createLinkAttempts();
    const reviews = input.reviews ?? whatsappLinkReviewRequestModel;
    const reviewContext = input.reviewContext ?? createLinkReviewContext();
    const requestReview = input.requestReview ?? ((args) => requestLinkReview(args));
    const sendButtons = input.sendButtons ?? defaultSendLinkButtons;
    const panelUrl = input.panelUrl ?? defaultPanelUrl;
    const contactUrl = input.contactUrl ?? defaultContactUrl;
    const clock = input.now ?? (() => new Date());
    const { buildWelcome } = input;
    const fixedReplyBrake = input.fixedReplyBrake ?? createFixedReplyBrake();
    const reviewTapWindow =
        input.reviewTapWindow ??
        createReplyWindow({
            prefix: 'wa:linkreviewtap',
            windowMs: WHATSAPP_FIXED_REPLY_INTERVAL_MS
        });
    const capWindow =
        input.capWindow ??
        createReplyWindow({ prefix: 'wa:linkcap', windowMs: LINK_CODE_ATTEMPT_WINDOW_MS });

    /** Sends a reply; a failure is logged, never thrown (see module doc). */
    const sendReplyLogged = async (args: {
        readonly row: InboundRow;
        readonly toE164: string;
        readonly userId: string | null;
        readonly kind: OutboundKind;
        readonly text: string;
    }): Promise<boolean> => {
        const sent = await sendReply({
            userId: args.userId,
            toE164: args.toE164,
            inboundId: args.row.id,
            kind: args.kind,
            text: args.text
        });
        if (!sent.ok) {
            apiLogger.warn({
                message: 'WhatsApp linking reply not sent',
                inboundId: args.row.id,
                kind: args.kind,
                code: sent.code
            });
        }
        return sent.ok;
    };

    /** {@link sendReplyLogged} for callers that do not need the outcome. */
    const reply = async (args: Parameters<typeof sendReplyLogged>[0]): Promise<void> => {
        await sendReplyLogged(args);
    };

    /**
     * Number conflict (HOS-2939 6.1/6.2): remembers the code for the review tap,
     * then sends the text with the "Pedir revisión" button; the text alone when
     * the buttons cannot leave (it already says the option exists).
     */
    const replyPhoneConflict = async (args: {
        readonly row: InboundRow;
        readonly phoneE164: string;
    }): Promise<void> => {
        const { code } = parseLinkCode({ text: args.row.body ?? '' });
        if (code !== null) {
            await reviewContext.remember({
                phoneE164: args.phoneE164,
                codeHash: hashLinkCode(code)
            });
        }
        const sent = await sendButtons({
            toE164: args.phoneE164,
            inboundId: args.row.id,
            body: WHATSAPP_COPY.linkPhoneConflict,
            buttons: [{ id: LINK_REVIEW_BUTTON_ID, title: WHATSAPP_COPY.linkReviewButtonTitle }]
        });
        if (sent.ok) return;
        apiLogger.warn({
            message: 'WhatsApp link review buttons not sent; falling back to text',
            inboundId: args.row.id,
            code: sent.code
        });
        await reply({
            row: args.row,
            toE164: args.phoneE164,
            userId: null,
            kind: 'reply',
            text: WHATSAPP_COPY.linkPhoneConflict
        });
    };

    /**
     * "Pedir revisión" tap (HOS-2939 6.2): one answer for every outcome but a
     * free number, at most once per number per window (repeated taps still run
     * the request rules, they just get no extra reply).
     */
    const handleReviewTap = async (args: {
        readonly row: InboundRow;
        readonly phoneE164: string;
        readonly now: Date;
    }): Promise<void> => {
        const result = await requestReview({
            phoneE164: args.phoneE164,
            inboundId: args.row.id,
            now: args.now
        });
        // A free number is told to send a new code every time: that answer is
        // actionable and reveals nothing, so it is not braked.
        if (result.outcome === 'number_free') {
            await reply({
                row: args.row,
                toE164: args.phoneE164,
                userId: null,
                kind: 'link_review_ack',
                text: WHATSAPP_COPY.linkReviewNumberFree
            });
            return;
        }
        const slot = await reviewTapWindow.claim({ subject: args.phoneE164, now: args.now });
        if (!slot.first) return;
        let delivered = false;
        try {
            delivered = await sendReplyLogged({
                row: args.row,
                toE164: args.phoneE164,
                userId: null,
                kind: 'link_review_ack',
                text: WHATSAPP_COPY.linkReviewAck
            });
        } finally {
            // An answer that never left must not cost the number the window.
            if (!delivered) await reviewTapWindow.release({ subject: args.phoneE164 });
        }
    };

    /**
     * Delivers, once, an admin's outcome the bot still owes the number (D-5).
     * A number that is linked again only hears a rejection: if it was freed and
     * is linked now, the news is moot and is just marked delivered. A notice
     * older than {@link LINK_REVIEW_NOTICE_MAX_AGE_MS} is stale and is also
     * marked delivered without being sent.
     *
     * The caller answers the inbound with this notice ALONE (it never also goes
     * to the conversation), so one inbound never gets two replies.
     *
     * @returns `true` when a notice left.
     */
    const deliverPendingNotice = async (args: {
        readonly row: InboundRow;
        readonly phoneE164: string;
        readonly now: Date;
        readonly linked: boolean;
    }): Promise<boolean> => {
        const pending = await reviews.findUnnotifiedResolvedByPhone({ phoneE164: args.phoneE164 });
        if (!pending) return false;
        const approved = pending.status === 'REVOKED';
        const stale =
            pending.resolvedAt instanceof Date &&
            args.now.getTime() - pending.resolvedAt.getTime() > LINK_REVIEW_NOTICE_MAX_AGE_MS;
        if (stale || (approved && args.linked)) {
            await reviews.markRequesterNotified({ id: pending.id, now: args.now });
            return false;
        }
        const sent = await sendReplyLogged({
            row: args.row,
            toE164: args.phoneE164,
            userId: null,
            kind: approved ? 'link_review_resolved' : 'link_review_rejected',
            text: approved
                ? WHATSAPP_COPY.linkReviewApproved
                : buildLinkReviewRejectedNotice({ contactUrl: contactUrl() })
        });
        if (sent) await reviews.markRequesterNotified({ id: pending.id, now: args.now });
        return sent;
    };

    /**
     * Whether a code message from a LINKED number is a valid code of another
     * account. Reserves one attempt from the sender's budget BEFORE the lookup
     * (spec 6.5); with the budget spent it answers `false` without querying,
     * so the message just goes on to the conversation.
     */
    const isForeignValidCode = async (args: {
        readonly code: string;
        readonly phoneE164: string;
        readonly linkedUserId: string;
        readonly now: Date;
    }): Promise<boolean> => {
        const { allowed } = await attempts.reserve({ phoneE164: args.phoneE164, now: args.now });
        if (!allowed) return false;
        const owner = await codes.findPendingByHash({
            codeHash: hashLinkCode(args.code),
            now: args.now
        });
        return owner !== null && owner !== args.linkedUserId;
    };

    const handleCode = async (args: {
        readonly row: InboundRow;
        readonly phoneE164: string;
        readonly now: Date;
    }): Promise<void> => {
        const { row, phoneE164, now } = args;
        const result = await bind({ text: row.body ?? '', fromE164: phoneE164, now });
        const base = { row, toE164: phoneE164 };
        switch (result.status) {
            case 'linked':
                // HOS-2971: the welcome replaces the bare confirmation, once per link.
                return reply({
                    ...base,
                    userId: result.userId,
                    kind: 'link_confirmed',
                    text: await buildLinkWelcomeOrFallback({
                        build: buildWelcome,
                        userId: result.userId,
                        toE164: phoneE164,
                        inboundId: row.id
                    })
                });
            case 'conflict':
                if (result.conflictsOn === 'phone') return replyPhoneConflict({ row, phoneE164 });
                return reply({
                    ...base,
                    userId: null,
                    kind: 'reply',
                    text: WHATSAPP_COPY.linkUserConflict
                });
            case 'too_many_attempts': {
                const slot = await capWindow.claim({ subject: phoneE164, now });
                if (!slot.first) return;
                return reply({
                    ...base,
                    userId: null,
                    kind: 'reply',
                    text: WHATSAPP_COPY.linkTooManyAttempts
                });
            }
            default:
                return reply({
                    ...base,
                    userId: null,
                    kind: 'reply',
                    text: WHATSAPP_COPY.linkInvalidCode
                });
        }
    };

    const handleUnlinked = async (args: {
        readonly row: InboundRow;
        readonly phoneE164: string;
        readonly now: Date;
    }): Promise<void> => {
        const slot = await fixedReplyBrake.claim({ subject: args.phoneE164, now: args.now });
        if (!slot.first) return;
        let delivered = false;
        try {
            delivered = await sendReplyLogged({
                row: args.row,
                toE164: args.phoneE164,
                userId: null,
                kind: 'unlinked_notice',
                text: buildUnlinkedNotice({ panelUrl: panelUrl() })
            });
        } finally {
            // A notice that never left (refused or thrown) must not cost the
            // number the next 10 minutes; a throw still propagates.
            if (!delivered) await fixedReplyBrake.release({ subject: args.phoneE164 });
        }
    };

    return {
        async tryHandle({ inbound }) {
            let phoneE164: string;
            try {
                phoneE164 = normalizeWhatsAppPhone({ raw: inbound.fromPhone }).e164;
            } catch (error) {
                if (!(error instanceof InvalidWhatsAppPhoneError)) throw error;
                apiLogger.warn({
                    message: 'WhatsApp inbound sender unreadable; dropped',
                    inboundId: inbound.id
                });
                return { handled: true };
            }

            const now = clock();
            if (inbound.type === 'interactive' && inbound.buttonPayload === LINK_REVIEW_BUTTON_ID) {
                await handleReviewTap({ row: inbound, phoneE164, now });
                return { handled: true };
            }

            const code =
                inbound.type === 'text' && inbound.body !== null
                    ? parseLinkCode({ text: inbound.body }).code
                    : null;
            const active = await links.findActiveByPhone({ phoneE164 });
            if (active) {
                if (
                    code !== null &&
                    (await isForeignValidCode({
                        code,
                        phoneE164,
                        linkedUserId: active.userId,
                        now
                    }))
                ) {
                    // The number is linked, so binding could only answer a
                    // number conflict. Answer it directly: `bind` would reserve
                    // a second attempt for the same message.
                    await replyPhoneConflict({ row: inbound, phoneE164 });
                    return { handled: true };
                }
                // An owed notice answers this inbound alone; the next message
                // goes to the conversation (never two replies to one inbound).
                if (await deliverPendingNotice({ row: inbound, phoneE164, now, linked: true })) {
                    return { handled: true };
                }
                return { handled: false };
            }

            if (code !== null) await handleCode({ row: inbound, phoneE164, now });
            else if (
                !(await deliverPendingNotice({ row: inbound, phoneE164, now, linked: false }))
            ) {
                await handleUnlinked({ row: inbound, phoneE164, now });
            }
            return { handled: true };
        }
    };
}
