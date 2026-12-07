/**
 * Argument parsing of `pnpm integrations:backfill` (HOS-2780 spec 7.11).
 *
 * @module services/integration/integration-backfill.args
 */

import { z } from 'zod';

const SlugSchema = z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

/** The parsed arguments: the client slug and whether to only count. */
export interface IntegrationBackfillArgs {
    readonly clientSlug: string;
    readonly dryRun: boolean;
}

/** The parse result: the arguments, or the reason they were refused. */
export type IntegrationBackfillArgsResult =
    | { readonly ok: true; readonly value: IntegrationBackfillArgs }
    | { readonly ok: false; readonly reason: string };

/** The usage line printed on refused arguments. */
export const INTEGRATION_BACKFILL_USAGE =
    'Usage: pnpm integrations:backfill --client=<slug> [--dry-run]';

/**
 * Parses `--client=<slug>` (required, once) and `--dry-run` (optional). Anything else
 * is refused, so a typo never runs a real backfill.
 *
 * @param input - The process arguments after the script path.
 * @returns The arguments, or the refusal reason with the usage line.
 */
export function parseIntegrationBackfillArgs(input: {
    readonly argv: readonly string[];
}): IntegrationBackfillArgsResult {
    let clientSlug: string | undefined;
    let dryRun = false;
    for (const arg of input.argv) {
        if (arg === '--') continue;
        if (arg === '--dry-run') {
            dryRun = true;
            continue;
        }
        const client = /^--client=(.*)$/.exec(arg);
        if (client && clientSlug === undefined) {
            const parsed = SlugSchema.safeParse(client[1]);
            if (!parsed.success) {
                return { ok: false, reason: `Invalid client slug. ${INTEGRATION_BACKFILL_USAGE}` };
            }
            clientSlug = parsed.data;
            continue;
        }
        return { ok: false, reason: `Unknown argument "${arg}". ${INTEGRATION_BACKFILL_USAGE}` };
    }
    if (clientSlug === undefined) {
        return { ok: false, reason: `Missing --client. ${INTEGRATION_BACKFILL_USAGE}` };
    }
    return { ok: true, value: { clientSlug, dryRun } };
}
