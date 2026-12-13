/**
 * The light half of the link welcome (HOS-2971): the builder type and the
 * fallback runner the linking port imports. It loads no actor lookup and no
 * tool registry, so importing the port stays cheap.
 *
 * @module whatsapp/menu/link-welcome-fallback
 */

import { apiLogger } from '../../utils/logger';
import { WHATSAPP_COPY } from '../copy';

/** Builds the welcome text for a freshly linked account. */
export type BuildLinkWelcomeText = (input: {
    readonly userId: string;
    readonly toE164: string;
    readonly inboundId: string;
}) => Promise<string>;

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
