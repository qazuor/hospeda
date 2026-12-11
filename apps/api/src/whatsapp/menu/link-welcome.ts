/**
 * The real welcome builder of the linking port (HOS-2971): resolves the linked
 * account's actor exactly as the conversation does, builds the agent's tool
 * list for it, and turns that list into the welcome text.
 *
 * Kept out of `linking-port.ts` so the port's tests inject a fake and never
 * load the actor lookup or the tool registry.
 *
 * @module whatsapp/menu/link-welcome
 */

import { findActiveUserForActor } from '../../middlewares/active-user-lookup';
import { buildActorForUser } from '../../middlewares/actor';
import { apiLogger } from '../../utils/logger';
import { buildWhatsAppToolContext } from '../agent/channel-context';
import { buildAgentTools } from '../agent/tool-adapter';
import { WHATSAPP_COPY } from '../copy';
import { buildLinkWelcome } from './menu-messages';

/** Builds the welcome text for a freshly linked account. */
export type BuildLinkWelcomeText = (input: {
    readonly userId: string;
    readonly toE164: string;
    readonly inboundId: string;
}) => Promise<string>;

/**
 * Welcome text for a freshly linked account, its capabilities derived from
 * the tools the agent would get. An account that may no longer act (banned or
 * soft-deleted) gets the plain confirmation, with no capability list.
 *
 * @param input - The linked user, its number and the inbound being answered.
 * @returns The welcome text.
 * @throws When the user or the tools cannot be read (the port falls back).
 */
export const buildLinkWelcomeForUser: BuildLinkWelcomeText = async (input) => {
    const user = await findActiveUserForActor({ userId: input.userId });
    if (!user) return WHATSAPP_COPY.linkConfirmed;
    const actor = await buildActorForUser({ user });
    const tools = buildAgentTools({
        actor,
        context: buildWhatsAppToolContext({ locale: 'es' }),
        reply: { toE164: input.toE164, inboundId: input.inboundId }
    });
    return buildLinkWelcome({ enabledTools: tools.map((tool) => tool.name) });
};

/**
 * Runs a welcome builder; when it throws, logs it and returns the plain
 * confirmation, so a fresh link is always confirmed.
 *
 * @param input - The builder and its input.
 * @returns The welcome text, or `WHATSAPP_COPY.linkConfirmed`.
 */
export async function buildLinkWelcomeOrFallback(
    input: Parameters<BuildLinkWelcomeText>[0] & { readonly build: BuildLinkWelcomeText }
): Promise<string> {
    const { build, ...args } = input;
    try {
        return await build(args);
    } catch (error) {
        apiLogger.warn({
            message: 'WhatsApp link welcome not built; plain confirmation sent',
            inboundId: args.inboundId,
            error: error instanceof Error ? error.message : String(error)
        });
        return WHATSAPP_COPY.linkConfirmed;
    }
}
