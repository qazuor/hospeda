import { type DirectEmailSegmentKey, DirectEmailSegmentKeySchema } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError } from '../../utils/error.ts';
import { logError } from '../../utils/logger.ts';
import { DIRECT_EMAIL_SEGMENT_QUERIES } from './directEmailSegment.queries.ts';

/** Input of {@link DirectEmailSegmentModel.findUserIds}. */
export interface FindDirectEmailSegmentUserIdsInput {
    readonly segment: DirectEmailSegmentKey;
    /** The moment of the send. Never read from the database clock. */
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Reads who is in each group of the direct email catalogue (HOS-3815). */
export class DirectEmailSegmentModel {
    /**
     * Ids of the people in a group, each one once and in a stable order. It applies no exclusion:
     * a caller must filter out who cannot be written to.
     *
     * @param input.segment - Key of the group
     * @param input.now - The moment of the send
     * @param input.tx - Optional transaction
     * @returns The user ids
     * @throws ZodError when the key is not in the catalogue, before any query runs
     */
    async findUserIds(input: FindDirectEmailSegmentUserIdsInput): Promise<readonly string[]> {
        const segment = DirectEmailSegmentKeySchema.parse(input.segment);
        try {
            const result = await (input.tx ?? getDb()).execute(
                sql`SELECT DISTINCT user_id FROM (${DIRECT_EMAIL_SEGMENT_QUERIES[segment]({
                    now: input.now
                })}) members WHERE user_id IS NOT NULL ORDER BY user_id`
            );
            return result.rows.map((row) => String(row.user_id));
        } catch (error) {
            logError('directEmailSegment', 'findUserIds', { segment }, error as Error);
            throw new DbError(
                'directEmailSegment',
                'findUserIds',
                { segment },
                (error as Error).message
            );
        }
    }
}

/** Shared instance of {@link DirectEmailSegmentModel}. */
export const directEmailSegmentModel = new DirectEmailSegmentModel();
