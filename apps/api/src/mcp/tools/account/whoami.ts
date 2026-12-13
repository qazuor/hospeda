/**
 * @file whoami.ts
 * @description Tool `whoami` (HOS-2790): which Hospeda account and
 * environment the connector is talking to, so a user with several
 * connections (prod and staging) can tell them apart.
 *
 * Returns the visible name, the environment and the verticals in which the
 * account has listings. The verticals come from the same rows and counting
 * rule `get_owner_summary` uses (`readMyListingRows` + `countAllListings`).
 * It never returns the email, a phone number, an id or billing data.
 */

import { z } from 'zod';
import { env } from '../../../utils/env';
import { readMyListingRows } from '../listing/list-my-listings';
import { LISTING_TOOL_VERTICALS, type ListingToolVertical } from '../listing/listing-services';
import { countAllListings } from '../summary/owner-summary-listings';
import { defineTool, type ToolHandlerResult } from '../tool-definition';
import {
    readOwnDisplayName,
    resolveWhoamiEnvironment,
    type WhoamiEnvironment
} from './whoami-reader';

/** Input schema: the tool takes no arguments. */
export const WhoamiInputSchema = z.object({}).strict();

/** Result of `whoami`. */
export interface WhoamiResult {
    /** The name the account shows; `null` when it has none. */
    readonly displayName: string | null;
    /** The deployment the connector is attached to. */
    readonly environment: WhoamiEnvironment;
    /** Verticals in which the account has at least one listing. */
    readonly verticals: readonly ListingToolVertical[];
}

/** `whoami`: read-only, `READ_OWN`, any authenticated account. */
export const whoamiTool = defineTool({
    name: 'whoami',
    title: 'Mi cuenta y entorno',
    description:
        'Tells which Hospeda account and environment this connection is attached to. Returns "displayName" (the name the account shows; null when it has none), "environment" (prod, staging, dev or unknown) and "verticals" (the verticals among accommodation, venue and experience in which the account has listings; empty when it has none). Use it when the user asks which account or environment is connected. It does not return the email or any other personal or billing data.',
    inputSchema: WhoamiInputSchema,
    isWrite: false,
    emailUnverifiedOperation: 'READ_OWN',
    handler: async ({ actor }): Promise<ToolHandlerResult<WhoamiResult>> => {
        const [displayName, read] = await Promise.all([
            readOwnDisplayName({ userId: actor.id }),
            readMyListingRows({ actor })
        ]);
        if (read.error) {
            return { error: read.error };
        }
        const counts = countAllListings({ rows: read.data });
        return {
            data: {
                displayName,
                environment: resolveWhoamiEnvironment({ deployEnv: env.HOSPEDA_DEPLOY_ENV }),
                verticals: LISTING_TOOL_VERTICALS.filter((vertical) => counts[vertical].total > 0)
            }
        };
    }
});
