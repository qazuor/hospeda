/**
 * Unit tests for `AddonInstanceModel.findActiveEventBoosts` (HOS-2288).
 *
 * The model is driven for real with a capturing client passed as `tx`; the assertions read the
 * SQL Drizzle renders from the captured clauses, so a change of operator, column or entitlement
 * key fails here without a live Postgres. Postgres' own evaluation is covered by
 * `integration/addon-instance.event-boost.integration.test.ts`.
 */
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { AddonInstanceModel } from '../src/models/addon-instance/addon-instance.model.ts';
import type { DrizzleClient } from '../src/types.ts';

const dialect = new PgDialect();

function createCapturingClient(rows: readonly { eventId: string | null }[] = []) {
    const captured: { where?: unknown; join?: unknown; calls: number } = { calls: 0 };
    const chain = {
        from: () => chain,
        innerJoin: (_table: unknown, on: unknown) => {
            captured.join = on;
            return chain;
        },
        where: (clause: unknown) => {
            captured.where = clause;
            return Promise.resolve(rows);
        }
    };
    const client = {
        selectDistinct: () => {
            captured.calls += 1;
            return chain;
        }
    } as unknown as DrizzleClient;
    return { client, captured };
}

function render(clause: unknown): string {
    // biome-ignore lint/suspicious/noExplicitAny: `sqlToQuery` takes drizzle's internal `SQL` type.
    const query = dialect.sqlToQuery(clause as any);
    return `${query.sql} -- ${JSON.stringify(query.params)}`;
}

describe('AddonInstanceModel.findActiveEventBoosts', () => {
    it('answers an empty list without querying when there are no event ids', async () => {
        // Arrange
        const { client, captured } = createCapturingClient();
        // Act
        const result = await new AddonInstanceModel().findActiveEventBoosts({
            eventIds: [],
            now: new Date(),
            tx: client
        });
        // Assert
        expect(result).toEqual([]);
        expect(captured.calls).toBe(0);
    });

    it('filters ACTIVE rows whose ends_at is strictly after now, for the given events', async () => {
        // Arrange
        const now = new Date('2026-12-20T10:00:00.000Z');
        const { client, captured } = createCapturingClient();
        // Act
        await new AddonInstanceModel().findActiveEventBoosts({
            eventIds: ['e1', 'e2'],
            now,
            tx: client
        });
        // Assert
        const where = render(captured.where);
        expect(where).toContain('"addon_instance"."event_id" in ($1, $2)');
        expect(where).toContain('"addon_instance"."status" = $3');
        expect(where).toContain('"addon_instance"."ends_at" > $4');
        expect(where).toContain('["e1","e2","ACTIVE","2026-12-20T10:00:00.000Z"]');
    });

    it('joins the entitlement table on the featured_event key only', async () => {
        // Arrange
        const { client, captured } = createCapturingClient();
        // Act
        await new AddonInstanceModel().findActiveEventBoosts({
            eventIds: ['e1'],
            now: new Date(),
            tx: client
        });
        // Assert
        const join = render(captured.join);
        expect(join).toContain(
            '"addon_version_entitlement"."addon_version_id" = "addon_instance"."addon_version_id"'
        );
        expect(join).toContain('"addon_version_entitlement"."key" = $1');
        expect(join).toContain('["featured_event"]');
    });

    it('maps rows to ids and drops a null event id', async () => {
        // Arrange
        const { client } = createCapturingClient([{ eventId: 'e1' }, { eventId: null }]);
        // Act
        const result = await new AddonInstanceModel().findActiveEventBoosts({
            eventIds: ['e1'],
            now: new Date(),
            tx: client
        });
        // Assert
        expect(result).toEqual(['e1']);
    });
});
