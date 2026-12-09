/**
 * Linking port of the inbound processor (HOS-2185 T-029, spec 6.4 steps 3 and
 * 5, AC-5, AC-6).
 *
 * Decides, for each readable inbound message, whether linking answers it:
 *
 * - sender with an active link: not handled, the conversation takes it;
 * - sender without one that sends a link code: {@link bindFromInbound} and a
 *   reply per outcome. Past the attempt cap the reply is sent once per window,
 *   so a brute-forcing sender gets no per-attempt oracle;
 * - sender without one that sends anything else (also a revoked number): an
 *   `unlinked_notice` with the panel URL to every message, behind the shared
 *   fixed-reply brake (one per 10 min per number, HOS-2921).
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

import { type WhatsappLinkModel, whatsappLinkModel } from '@repo/db';
import { env } from '../../utils/env';
import { apiLogger } from '../../utils/logger';
import { InvalidWhatsAppPhoneError, normalizeWhatsAppPhone } from '../channel/phone';
import { buildUnlinkedNotice, WHATSAPP_COPY } from '../copy';
import { createFixedReplyBrake } from '../gate/fixed-reply-brake';
import type {
    InboundProcessorDeps,
    InboundRow,
    LinkingPort
} from '../processing/inbound-processor';
import { bindFromInbound, LINK_CODE_ATTEMPT_WINDOW_MS, parseLinkCode } from './link-service';
import {
    createReplyWindow,
    type ReleasableReplyWindowPort,
    type ReplyWindowPort
} from './reply-window';

/** Path of the assistant panel page, appended to the site URL. */
export const PANEL_PATH = '/es/mi-cuenta/asistentes-ia/';

/** Everything the linking port depends on. */
export interface LinkingPortDeps {
    /** The processor's reply sender. */
    readonly sendReply: InboundProcessorDeps['sendReply'];
    readonly bind: typeof bindFromInbound;
    readonly links: Pick<WhatsappLinkModel, 'findActiveByPhone'>;
    /** Absolute URL of the assistant panel page. */
    readonly panelUrl: () => string;
    readonly now: () => Date;
    /** Shared fixed-reply brake of the unlinked notice (10 min per number, HOS-2921). */
    readonly fixedReplyBrake?: ReleasableReplyWindowPort;
    /** Gate of the "too many attempts" reply (same window as the cap). */
    readonly capWindow?: ReplyWindowPort;
}

const defaultPanelUrl = (): string => `${env.HOSPEDA_SITE_URL.replace(/\/+$/, '')}${PANEL_PATH}`;

/**
 * Builds the linking port the inbound processor composes in.
 *
 * @param input - `sendReply` is required; every other dependency defaults to
 *   the real one (lazily, so importing this module needs no database).
 * @returns A {@link LinkingPort}.
 */
export function createLinkingPort(
    input: Pick<LinkingPortDeps, 'sendReply'> & Partial<LinkingPortDeps>
): LinkingPort {
    const { sendReply } = input;
    const bind = input.bind ?? bindFromInbound;
    const links = input.links ?? whatsappLinkModel;
    const panelUrl = input.panelUrl ?? defaultPanelUrl;
    const clock = input.now ?? (() => new Date());
    const fixedReplyBrake = input.fixedReplyBrake ?? createFixedReplyBrake();
    const capWindow =
        input.capWindow ??
        createReplyWindow({ prefix: 'wa:linkcap', windowMs: LINK_CODE_ATTEMPT_WINDOW_MS });

    /** Sends a reply; a failure is logged, never thrown (see module doc). */
    const sendReplyLogged = async (args: {
        readonly row: InboundRow;
        readonly toE164: string;
        readonly userId: string | null;
        readonly kind: 'link_confirmed' | 'unlinked_notice' | 'reply';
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
                return reply({
                    ...base,
                    userId: result.userId,
                    kind: 'link_confirmed',
                    text: WHATSAPP_COPY.linkConfirmed
                });
            case 'conflict':
                return reply({
                    ...base,
                    userId: null,
                    kind: 'reply',
                    text: WHATSAPP_COPY.linkConflict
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

            if (await links.findActiveByPhone({ phoneE164 })) return { handled: false };

            const now = clock();
            const looksLikeCode =
                inbound.type === 'text' &&
                inbound.body !== null &&
                parseLinkCode({ text: inbound.body }).code !== null;
            if (looksLikeCode) await handleCode({ row: inbound, phoneE164, now });
            else await handleUnlinked({ row: inbound, phoneE164, now });
            return { handled: true };
        }
    };
}
