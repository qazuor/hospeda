/**
 * HOS-2780 PR 1: the relay translate step against PostgreSQL, with the capture
 * trigger attached to `users` for this suite only (D-10: PR 1 attaches no table) and
 * a fake translator registry.
 *
 * - AC-1 (event side): a rolled-back change yields no event.
 * - AC-2: transaction A writes first and commits last. A translate run between the
 *   two commits translates neither A nor the already-committed B (B's txid is above
 *   the snapshot xmin that A holds back), and after A commits both get a seq larger
 *   than every event served before, A first.
 * - Translated facts are deleted; quarantined drafts are stored; natural keys dedupe.
 * - A fact of a table without a translator survives a run and is translated once a
 *   translator for its table is registered.
 * - A throwing translator marks only its fact failed; a failed fact is not re-read
 *   until `requeueFailedFacts` clears it.
 *
 * Other workers share this database and may commit captured rows or hold
 * transactions open, so: the fake translator only translates this file's rows, and
 * "eventually translated" is polled with a deadline instead of asserted once.
 */
import { randomUUID } from 'node:crypto';
import {
    type DrizzleClient,
    eq,
    integrationEvents,
    integrationFactModel,
    integrationFacts,
    sql
} from '@repo/db';
import { INTEGRATION_CAPTURED_TABLES } from '@repo/schemas';
import type { PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
    INTEGRATION_RELAY_LOCK_KEY,
    type IntegrationEventDraft,
    type IntegrationTranslator,
    translateIntegrationFacts
} from '../../../src/services/integration';
import { closeServiceTestPool, getServiceTestDb, getServiceTestPool } from './helpers';

const POLL_DEADLINE_MS = 20_000;
const POLL_INTERVAL_MS = 250;

/** Rows created by this file; the fake translator ignores everything else. */
const ownedUserIds = new Set<string>();
/** Owned users whose translation throws, and how often each was attempted. */
const throwingUserIds = new Set<string>();
const attempts = new Map<string, number>();

/**
 * Translates an owned `users` INSERT into `user.created`. Every run is restricted to
 * this file's rows (`rowIds`), so facts written by other suites are never read,
 * translated or deleted here.
 */
const usersTranslator: IntegrationTranslator<null> = async ({ fact }) => {
    if (fact.op !== 'INSERT') return [];
    attempts.set(fact.rowId, (attempts.get(fact.rowId) ?? 0) + 1);
    if (throwingUserIds.has(fact.rowId)) throw new Error(`translator bug on ${fact.rowId}`);
    const email = String(fact.new.email ?? '');
    const draft: IntegrationEventDraft = {
        type: 'user.created',
        occurredAt: fact.capturedAt,
        subject: { userId: fact.rowId, vertical: null },
        naturalKey: `user.created:${fact.rowId}`,
        data: {
            userId: fact.rowId,
            email,
            displayName: null,
            firstName: null,
            lastName: null,
            phones: { mobile: null, whatsapp: null, work: null, home: null },
            city: null,
            region: null,
            createdAt: fact.capturedAt.toISOString()
        }
    };
    return email.startsWith('quarantine-')
        ? [{ ...draft, data: { ...draft.data, email: '' } }]
        : [draft];
};

const REGISTRY = { users: usersTranslator };
const buildRead = () => null;

beforeAll(async () => {
    getServiceTestDb();
    // D-10: no table is captured in PR 1, so this suite attaches `users` with the
    // extras' own helper for its length (and detaches it in afterAll). A missing
    // helper means the extras did not apply: a red, never a skip.
    const spec = INTEGRATION_CAPTURED_TABLES.users;
    await getServiceTestPool().query('SELECT public.integration_capture_attach($1, $2, $3)', [
        'users',
        spec.keys.join(','),
        spec.watched.join(',')
    ]);
    const { rows } = await getServiceTestPool().query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'integration_capture' AND tgrelid = 'users'::regclass`
    );
    expect(rows[0]?.n).toBe(1);
});

afterAll(async () => {
    await getServiceTestPool().query('SELECT public.integration_capture_detach($1)', ['users']);
    if (ownedUserIds.size > 0) {
        await getServiceTestPool().query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
            [...ownedUserIds]
        ]);
    }
    await closeServiceTestPool();
});

/** Inserts an owned user on `client` (inside whatever transaction it has open). */
async function insertUser(client: PoolClient, emailPrefix = 'relay'): Promise<string> {
    const id = randomUUID();
    ownedUserIds.add(id);
    await client.query(
        `INSERT INTO users (id, slug, email, display_name, email_verified, lifecycle_state)
         VALUES ($1, $2, $3, 'Relay Test', true, 'ACTIVE')`,
        [id, `relay-${id}`, `${emailPrefix}-${id}@example.com`]
    );
    return id;
}

/** Runs one translate step on its own transaction. */
async function translateOnce() {
    return translateIntegrationFacts({ registry: REGISTRY, buildRead, rowIds: [...ownedUserIds] });
}

async function eventOf(userId: string) {
    const [row] = await getServiceTestDb()
        .select({
            seq: integrationEvents.seq,
            quarantinedAt: integrationEvents.quarantinedAt
        })
        .from(integrationEvents)
        .where(eq(integrationEvents.naturalKey, `user.created:${userId}`));
    return row ?? null;
}

async function factOf(userId: string) {
    const [row] = await getServiceTestDb()
        .select({
            id: integrationFacts.id,
            failedAt: integrationFacts.failedAt,
            failureReason: integrationFacts.failureReason
        })
        .from(integrationFacts)
        .where(eq(integrationFacts.rowId, userId));
    return row ?? null;
}

async function factCount(db: DrizzleClient, userId: string): Promise<number> {
    const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(integrationFacts)
        .where(eq(integrationFacts.rowId, userId));
    return row?.n ?? 0;
}

/** Translates until every user has an event, or fails at the deadline. */
async function translateUntilEvents(userIds: readonly string[]) {
    const deadline = Date.now() + POLL_DEADLINE_MS;
    for (;;) {
        await translateOnce();
        const events = await Promise.all(userIds.map((id) => eventOf(id)));
        if (events.every((event) => event !== null)) {
            return events as ReadonlyArray<NonNullable<(typeof events)[number]>>;
        }
        if (Date.now() > deadline) {
            throw new Error(
                `facts not translated within ${POLL_DEADLINE_MS}ms (a long transaction elsewhere may hold the xmin back)`
            );
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
}

async function withClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await getServiceTestPool().connect();
    try {
        return await fn(client);
    } finally {
        client.release();
    }
}

describe('AC-2 commit-safe ordering', () => {
    it('never serves a late-committing transaction below an already served seq', async () => {
        // Arrange: one event already served (the reader's cursor sits on it).
        const servedId = await withClient((client) => insertUser(client));
        const [served] = await translateUntilEvents([servedId]);
        const cursor = served?.seq ?? 0;

        const clientA = await getServiceTestPool().connect();
        const clientB = await getServiceTestPool().connect();
        try {
            // A writes first and stays open.
            await clientA.query('BEGIN');
            const userA = await insertUser(clientA);
            // B writes after A and commits first.
            await clientB.query('BEGIN');
            const userB = await insertUser(clientB);
            await clientB.query('COMMIT');

            // Act 1: a run between the two commits.
            const between = await translateOnce();

            // Assert 1: neither is translated; B waits behind A's txid; nothing is lost.
            expect(await eventOf(userA)).toBeNull();
            expect(await eventOf(userB)).toBeNull();
            expect(await factCount(getServiceTestDb(), userB)).toBe(1);
            expect(between.facts).toBe(0);

            // Act 2: A commits last.
            await clientA.query('COMMIT');
            const [eventA, eventB] = await translateUntilEvents([userA, userB]);

            // Assert 2: both above the cursor, in commit-safe (txid) order.
            expect(eventA?.seq).toBeGreaterThan(cursor);
            expect(eventB?.seq).toBeGreaterThan(cursor);
            expect(eventA?.seq ?? 0).toBeLessThan(eventB?.seq ?? 0);
            expect(await factCount(getServiceTestDb(), userA)).toBe(0);
            expect(await factCount(getServiceTestDb(), userB)).toBe(0);
        } finally {
            await clientA.query('ROLLBACK').catch(() => undefined);
            await clientB.query('ROLLBACK').catch(() => undefined);
            clientA.release();
            clientB.release();
        }
    });
});

describe('AC-1 rollback yields no event', () => {
    it('leaves neither a fact nor an event for a rolled-back insert', async () => {
        // Arrange / Act
        const rolledBack = await withClient(async (client) => {
            await client.query('BEGIN');
            const id = await insertUser(client);
            await client.query('ROLLBACK');
            return id;
        });
        const committed = await withClient((client) => insertUser(client));
        await translateUntilEvents([committed]);

        // Assert
        expect(await factCount(getServiceTestDb(), rolledBack)).toBe(0);
        expect(await eventOf(rolledBack)).toBeNull();
    });
});

describe('translate step writes', () => {
    it('stores an invalid draft as quarantined and never translates the same fact twice', async () => {
        // Arrange
        const id = await withClient((client) => insertUser(client, 'quarantine'));

        // Act
        const [event] = await translateUntilEvents([id]);
        await translateOnce();

        // Assert
        expect(event?.quarantinedAt).not.toBeNull();
        const { rows } = await getServiceTestPool().query<{ n: number }>(
            'SELECT count(*)::int AS n FROM integration_event WHERE natural_key = $1',
            [`user.created:${id}`]
        );
        expect(rows[0]?.n).toBe(1);
        expect(await factCount(getServiceTestDb(), id)).toBe(0);
    });
});

describe('facts of a table without a translator', () => {
    it('survive a run and are translated once their table is registered', async () => {
        // Arrange: a committed, readable fact.
        const id = await withClient((client) => insertUser(client));

        // Act 1: the empty PR 1 registry.
        const empty = await translateIntegrationFacts({ registry: {}, buildRead, rowIds: [id] });

        // Assert 1: nothing read, the fact is still there.
        expect(empty.facts).toBe(0);
        expect(await factCount(getServiceTestDb(), id)).toBe(1);

        // Act 2: the users translator is registered.
        await translateUntilEvents([id]);

        // Assert 2
        expect(await eventOf(id)).not.toBeNull();
        expect(await factCount(getServiceTestDb(), id)).toBe(0);
    });
});

describe('a throwing translator', () => {
    it('fails only its fact, which is not re-read until requeued', async () => {
        // Arrange
        const bad = await withClient((client) => insertUser(client));
        const good = await withClient((client) => insertUser(client));
        throwingUserIds.add(bad);

        // Act 1: translate until the good one lands (the bad one fails on the way).
        await translateUntilEvents([good]);

        // Assert 1: the bad fact is kept, marked failed, with a value-free reason.
        const failed = await factOf(bad);
        expect(failed?.failedAt).not.toBeNull();
        expect(failed?.failureReason).toBe('Error');
        expect(await eventOf(bad)).toBeNull();
        const attemptsBefore = attempts.get(bad);

        // Act 2: more runs do not read it again.
        await translateOnce();
        await translateOnce();

        // Assert 2
        expect(attempts.get(bad)).toBe(attemptsBefore);

        // Act 3: requeue, with the translator fixed.
        throwingUserIds.delete(bad);
        const requeued = await integrationFactModel.requeueFailedFacts({
            ids: [failed?.id ?? -1]
        });
        await translateUntilEvents([bad]);

        // Assert 3
        expect(requeued.requeued).toBe(1);
        expect(await eventOf(bad)).not.toBeNull();
        expect(await factCount(getServiceTestDb(), bad)).toBe(0);
    });
});

describe('relay lock', () => {
    it('skips the run, without waiting, while another transaction holds the relay lock', async () => {
        // Arrange
        const id = await withClient((client) => insertUser(client));
        const holder = await getServiceTestPool().connect();
        try {
            await holder.query('BEGIN');
            await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
                INTEGRATION_RELAY_LOCK_KEY
            ]);

            // Act
            const result = await translateOnce();

            // Assert
            expect(result.skippedReason).toBe('lock_held');
            expect(await factCount(getServiceTestDb(), id)).toBe(1);
        } finally {
            await holder.query('ROLLBACK');
            holder.release();
        }
        await translateUntilEvents([id]);
    });
});
