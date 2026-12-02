/**
 * @file sandbox-tool-gate.ts
 * @description The sandbox (demo) account gate of every MCP tool call
 * (HOS-2184, `users.is_sandbox_account`).
 *
 * The HTTP write guard (`middlewares/sandbox-account-guard.ts`) cannot see MCP
 * writes: `/mcp` is one endpoint and its actor is built from the bearer token
 * inside `mcpAuthMiddleware`. This gate is its MCP twin, and it is
 * deny-by-default in the same way: for a sandbox caller, EVERY write tool is
 * refused unless it is in {@link SANDBOX_ALLOWED_WRITE_TOOLS}. A write tool
 * added tomorrow is refused without anybody remembering this file
 * (`test/lib/mcp/sandbox-tool-gate.test.ts` iterates the registry).
 *
 * The allowed tools are the ones the reviewers' test cases need and whose
 * effect stays private to the account:
 * - `create_listing`: creates a DRAFT; nothing is published and no trial
 *   starts (the trial starts on the first publish, which is refused).
 * - `update_listing_basic`, `update_listing_amenities`: edit the account's
 *   own listing, and only while it is a DRAFT
 *   (`mcp/tools/listing/sandbox-listing-guard.ts`); a draft can never be
 *   published (`listingPublicationModel.setPublicationStatus` refuses it).
 * - `reply_inquiry`: only to a conversation whose guest is itself a sandbox
 *   account (the "demo guest"), and the guest is never notified
 *   (`reply-inquiry.ts`: `isSandboxGuest` + `suppressRecipientNotification`).
 *
 * Refused tools stay VISIBLE in `tools/list`: the directory review scans the
 * list with this account, and hiding a tool would hide it from the review.
 *
 * Read tools are never gated here.
 *
 * Order: it runs before the input is validated (account state is step 2 of
 * the error contract, input shape step 4), so a malformed call from a
 * sandbox account is still refused as a sandbox call.
 */

import { ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import type { ToolDefinition } from '../../mcp/tools/tool-definition';
import { type ToolFailure, toToolFailure } from '../../mcp/tools/tool-errors';
import { isSandboxActor } from '../sandbox-account';

/**
 * Write tools a sandbox caller may run. Frozen by
 * `test/lib/mcp/sandbox-tool-gate.test.ts`: widening it is a reviewed act.
 */
export const SANDBOX_ALLOWED_WRITE_TOOLS: ReadonlySet<string> = new Set([
    'create_listing',
    'update_listing_basic',
    'update_listing_amenities',
    'reply_inquiry'
]);

/** Arguments for {@link checkSandboxToolGate}. RO-RO. */
export interface CheckSandboxToolGateArgs {
    /** The tool being called. */
    readonly definition: Pick<ToolDefinition, 'name' | 'isWrite'>;
    /** The caller. */
    readonly actor: Pick<Actor, 'isSandboxAccount'>;
}

/**
 * Runs the sandbox gate for one call.
 *
 * @param args - The tool and the caller
 * @returns `undefined` to go on, or the failure to answer with
 *
 * @example
 * ```typescript
 * const refused = checkSandboxToolGate({ definition, actor });
 * if (refused) return renderOutcome({ ok: false, failure: refused });
 * ```
 */
export function checkSandboxToolGate({
    definition,
    actor
}: CheckSandboxToolGateArgs): ToolFailure | undefined {
    if (!isSandboxActor({ actor })) return undefined;
    if (!definition.isWrite) return undefined;
    if (SANDBOX_ALLOWED_WRITE_TOOLS.has(definition.name)) return undefined;
    return toToolFailure({
        error: {
            code: ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY,
            message: `Sandbox account: ${definition.name} is disabled`
        }
    });
}
