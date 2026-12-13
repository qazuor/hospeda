/**
 * Tool context for the WhatsApp channel (HOS-2185 spec §6.5, OQ-5).
 *
 * WhatsApp tool calls run through the same `executeTool` as MCP, with
 * `channel: 'whatsapp'`. Tools that bind something to the caller's client id
 * (`reply_inquiry`'s confirmation token) get a fixed reserved id: it is not a
 * URL, so it can never collide with an MCP OAuth client id (those are URLs of
 * client metadata documents), and a token bound to it cannot be consumed from
 * MCP.
 *
 * @module whatsapp/agent/channel-context
 */

import type { ToolContext } from '../../mcp/tools/tool-definition';

/** Reserved client id for tool calls from the WhatsApp channel. */
export const WHATSAPP_TOOL_CLIENT_ID = 'channel:whatsapp' as const;

/**
 * Builds the tool context for one WhatsApp tool call.
 *
 * @param input - The linked user's web locale (portal links use it as prefix).
 * @returns The context to pass to `executeTool`.
 */
export function buildWhatsAppToolContext(input: {
    readonly locale: NonNullable<ToolContext['locale']>;
}): ToolContext {
    return { channel: 'whatsapp', clientId: WHATSAPP_TOOL_CLIENT_ID, locale: input.locale };
}
