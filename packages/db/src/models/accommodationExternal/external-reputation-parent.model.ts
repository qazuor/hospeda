import type { ReputationVertical } from '@repo/schemas';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { getDb } from '../../client.js';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.js';
import { experiences } from '../../schemas/experience/experiences.dbschema.js';
import { venues } from '../../schemas/venue/venue.dbschema.js';
import type { DrizzleClient } from '../../types.js';

const tables = {
    accommodation: accommodations,
    venue: venues,
    experience: experiences
} satisfies Record<ReputationVertical, unknown>;

/** Parent lookup and visibility writes for the shared external reputation pipeline. */
export class ExternalReputationParentModel {
    constructor(private readonly vertical: ReputationVertical) {}

    /** Read only the fields consumed by external reputation. */
    async findById(id: string, tx?: DrizzleClient) {
        const table = tables[this.vertical];
        const [row] = await (tx ?? getDb())
            .select({
                ownerId: table.ownerId,
                deletedAt: table.deletedAt,
                publicationStatus: table.publicationStatus,
                showExternalReputation: table.showExternalReputation,
                externalReputationToggleDecidedAt: table.externalReputationToggleDecidedAt,
                externalReputationAutoEnabledAt: table.externalReputationAutoEnabledAt
            })
            .from(table)
            .where(eq(table.id, id))
            .limit(1);
        return row ?? null;
    }

    /** Persist the owner's explicit choice. */
    async update(
        { id }: { id: string },
        data: {
            showExternalReputation: boolean;
            externalReputationToggleDecidedAt: Date;
            updatedById: string;
        },
        tx?: DrizzleClient
    ) {
        const table = tables[this.vertical];
        await (tx ?? getDb())
            .update(table)
            .set({ ...data, updatedAt: sql`now()` })
            .where(and(eq(table.id, id), isNull(table.deletedAt)));
    }

    /** First useful data may enable the block, but never override an explicit choice. */
    async autoEnableExternalReputationIfUndecided({ id }: { id: string }, tx?: DrizzleClient) {
        const table = tables[this.vertical];
        const [updated] = await (tx ?? getDb())
            .update(table)
            .set({
                showExternalReputation: true,
                externalReputationToggleDecidedAt: sql`now()`,
                externalReputationAutoEnabledAt: sql`now()`,
                updatedAt: sql`now()`
            })
            .where(
                and(
                    eq(table.id, id),
                    eq(table.showExternalReputation, false),
                    isNull(table.externalReputationToggleDecidedAt),
                    isNull(table.deletedAt)
                )
            )
            .returning({ id: table.id });
        return { enabled: Boolean(updated) };
    }
}
