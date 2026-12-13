/**
 * The real welcome builder of the linking port (HOS-2971): resolves the linked
 * account's actor exactly as the conversation does, builds the agent's tool
 * list for it, and turns that list into the welcome text.
 *
 * Never imported by `linking-port.ts`: the inbound processor injects it, so
 * importing the port (even for `PANEL_PATH`) never loads the actor lookup or
 * the tool registry.
 *
 * @module whatsapp/menu/link-welcome
 */

import type { Actor } from '@repo/service-core';
import type { ToolDefinition } from '../../mcp/tools/tool-definition';
import { findActiveUserForActor } from '../../middlewares/active-user-lookup';
import { type ActorSourceUser, buildActorForUser } from '../../middlewares/actor';
import { env } from '../../utils/env';
import { buildWhatsAppToolContext } from '../agent/channel-context';
import { buildAgentTools } from '../agent/tool-adapter';
import { WHATSAPP_COPY } from '../copy';
import { isInWhatsAppPilot } from '../gate/pilot-allowlist';
import type { BuildLinkWelcomeText } from './link-welcome-fallback';
import { buildLinkWelcome } from './menu-messages';

export type { BuildLinkWelcomeText } from './link-welcome-fallback';

/** Ports of {@link createLinkWelcomeBuilder}; the real ones when omitted. */
export interface LinkWelcomeBuilderDeps {
    readonly findUser?: typeof findActiveUserForActor;
    readonly buildActor?: (input: { readonly user: ActorSourceUser }) => Promise<Actor>;
    /** Tool registry override (tests); the agent's real registry when omitted. */
    readonly definitions?: readonly ToolDefinition[];
    /** Pilot allowlist (`HOSPEDA_WHATSAPP_PILOT_USER_IDS`). */
    readonly pilotUserIds?: () => readonly string[] | undefined;
}

/**
 * Builds the welcome builder. Its capabilities come from the tools the agent
 * would get for the account (`buildAgentTools`, permission-filtered). An account
 * that may no longer act (banned or soft-deleted) gets the plain confirmation;
 * one outside the pilot allowlist gets a confirmation that promises nothing
 * (no Hospedín, no «menu»), because the assistant stays silent for it.
 *
 * @param deps - Optional ports.
 * @returns A {@link BuildLinkWelcomeText}; it throws when the user or the tools
 *   cannot be read (the port falls back).
 */
export function createLinkWelcomeBuilder(deps: LinkWelcomeBuilderDeps = {}): BuildLinkWelcomeText {
    const findUser = deps.findUser ?? findActiveUserForActor;
    const buildActor = deps.buildActor ?? ((args) => buildActorForUser(args));
    // Read lazily: `env` is a live binding.
    const pilotUserIds = deps.pilotUserIds ?? (() => env?.HOSPEDA_WHATSAPP_PILOT_USER_IDS);
    return async (input) => {
        if (!isInWhatsAppPilot({ userId: input.userId, pilotUserIds: pilotUserIds() })) {
            return WHATSAPP_COPY.linkConfirmedOutsidePilot;
        }
        const user = await findUser({ userId: input.userId });
        if (!user) return WHATSAPP_COPY.linkConfirmed;
        const actor = await buildActor({ user });
        const tools = buildAgentTools({
            actor,
            context: buildWhatsAppToolContext({ locale: 'es' }),
            reply: { toE164: input.toE164, inboundId: input.inboundId },
            ...(deps.definitions ? { definitions: deps.definitions } : {})
        });
        return buildLinkWelcome({ enabledTools: tools.map((tool) => tool.name) });
    };
}

/** The real welcome builder of the linking port. */
export const buildLinkWelcomeForUser: BuildLinkWelcomeText = createLinkWelcomeBuilder();
