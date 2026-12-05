/**
 * HOS-2780 PR 1: the relay translate step and the integration_event writer, over a
 * fake transaction and a fake translator registry. The real ordering and locking
 * are proven against PostgreSQL in
 * `test/integration/services/integration-relay-translate.test.ts`.
 */
import type { DrizzleClient } from '@repo/db';
import { INTEGRATION_ACTIVE_CAPTURE_TABLES } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    createIntegrationTranslatorRegistry,
    type IntegrationEventDraft,
    IntegrationEventDraftError,
    type IntegrationFact,
    type IntegrationTranslator,
    insertIntegrationEvents,
    registeredIntegrationTables,
    translateIntegrationFacts
} from '../../../src/services/integration';

const USER_ID = '6f1c2b9e-1111-4222-8333-444455556666';
const NOW = new Date('2026-12-05T10:00:00.000Z');

type InsertedRow = {
    readonly naturalKey: string;
    readonly quarantinedAt: Date | null;
    readonly quarantineReason: string | null;
};

/**
 * A transaction double that records the order of the relay's statements. A nested
 * `transaction` (a savepoint) runs on the same double and rethrows, as drizzle does.
 */
function fakeTx(input: {
    readonly facts?: readonly IntegrationFact[];
    readonly existingKeys?: readonly string[];
    /** `pg_try_advisory_xact_lock` answer. Defaults to true. */
    readonly lockFree?: boolean;
    /** A natural key whose INSERT fails like a database CHECK would. */
    readonly failingKey?: string;
}) {
    const calls: string[] = [];
    const inserted: InsertedRow[] = [];
    const updates: Array<Record<string, unknown>> = [];
    const existing = new Set(input.existingKeys ?? []);
    const tx: Record<string, unknown> = {
        execute: async () => {
            calls.push('lock');
            return { rows: [{ locked: input.lockFree ?? true }] };
        },
        select: () => ({
            from: () => ({
                where: () => ({
                    orderBy: () => ({
                        limit: async (limit: number) => {
                            calls.push(`select:${limit}`);
                            return (input.facts ?? []).slice(0, limit);
                        }
                    })
                })
            })
        }),
        insert: () => ({
            values: (rows: readonly InsertedRow[]) => {
                calls.push(`insert:${rows.length}`);
                if (rows.some((row) => row.naturalKey === input.failingKey)) {
                    throw Object.assign(new Error('violates check constraint'), {
                        code: '23514'
                    });
                }
                return {
                    onConflictDoNothing: () => ({
                        returning: async () => {
                            const written = rows.filter((row) => !existing.has(row.naturalKey));
                            for (const row of written) existing.add(row.naturalKey);
                            inserted.push(...written);
                            return written.map((row) => ({ naturalKey: row.naturalKey }));
                        }
                    })
                };
            }
        }),
        update: () => ({
            set: (values: Record<string, unknown>) => ({
                where: async () => {
                    calls.push('mark-failed');
                    updates.push(values);
                }
            })
        }),
        delete: () => ({
            where: async () => {
                calls.push('delete');
            }
        })
    };
    tx.transaction = async (fn: (savepoint: unknown) => Promise<unknown>) => {
        calls.push('savepoint');
        return fn(tx);
    };
    return { tx: tx as unknown as DrizzleClient, calls, inserted, updates };
}

function fact(overrides: Partial<IntegrationFact> = {}): IntegrationFact {
    return {
        id: 1,
        txid: '1000',
        tableName: 'users',
        op: 'INSERT',
        rowId: USER_ID,
        old: null,
        new: { id: USER_ID, email: 'ana@example.com' },
        capturedAt: NOW,
        ...overrides
    };
}

function accountClosed(naturalKey: string, userId = USER_ID): IntegrationEventDraft {
    return {
        type: 'account.closed',
        occurredAt: NOW,
        subject: { userId, vertical: null },
        naturalKey,
        data: { userId }
    };
}

const noRead = () => null;

describe('translateIntegrationFacts', () => {
    it('try-locks, reads, then translates and writes each fact in its savepoint, then deletes', async () => {
        // Arrange
        const facts = [
            fact({ id: 1 }),
            fact({ id: 2, txid: '1001' }),
            fact({ id: 3, txid: '1002' })
        ];
        const { tx, calls } = fakeTx({ facts });
        const seen: Array<{ readonly id: number; readonly later: readonly number[] }> = [];
        const translator: IntegrationTranslator<null> = async ({ fact: current, laterFacts }) => {
            seen.push({ id: current.id, later: laterFacts.map((later) => later.id) });
            return [accountClosed(`account.closed:${current.id}`)];
        };

        // Act
        const result = await translateIntegrationFacts({
            registry: { users: translator },
            buildRead: noRead,
            tx,
            now: NOW
        });

        // Assert
        expect(calls).toEqual([
            'lock',
            'select:1000',
            'savepoint',
            'insert:1',
            'savepoint',
            'insert:1',
            'savepoint',
            'insert:1',
            'delete'
        ]);
        expect(seen).toEqual([
            { id: 1, later: [2, 3] },
            { id: 2, later: [3] },
            { id: 3, later: [] }
        ]);
        expect(result).toMatchObject({
            skippedReason: null,
            stoppedEarly: false,
            facts: 3,
            translated: 3,
            drafts: 3,
            inserted: 3,
            skipped: 0,
            failed: [],
            registeredTables: ['users']
        });
    });

    it('skips the run without reading when another run holds the lock', async () => {
        const { tx, calls } = fakeTx({ facts: [fact()], lockFree: false });
        const translator = vi.fn(async () => []);
        const result = await translateIntegrationFacts({
            registry: { users: translator },
            buildRead: noRead,
            tx
        });
        expect(result).toMatchObject({ skippedReason: 'lock_held', facts: 0 });
        expect(calls).toEqual(['lock']);
        expect(translator).not.toHaveBeenCalled();
    });

    it('stops picking facts once the signal aborts, and commits what is done', async () => {
        // Arrange
        const controller = new AbortController();
        const { tx, calls } = fakeTx({
            facts: [fact({ id: 1 }), fact({ id: 2 }), fact({ id: 3 })]
        });
        const translator: IntegrationTranslator<null> = async ({ fact: current }) => {
            if (current.id === 1) controller.abort();
            return [accountClosed(`account.closed:${current.id}`)];
        };

        // Act
        const result = await translateIntegrationFacts({
            registry: { users: translator },
            buildRead: noRead,
            tx,
            signal: controller.signal
        });

        // Assert
        expect(result).toMatchObject({ stoppedEarly: true, facts: 3, translated: 1, inserted: 1 });
        expect(calls).toEqual(['lock', 'select:1000', 'savepoint', 'insert:1', 'delete']);
    });

    it('stops before the first fact when the deadline has passed', async () => {
        const { tx } = fakeTx({ facts: [fact()] });
        const result = await translateIntegrationFacts({
            registry: { users: async () => [] },
            buildRead: noRead,
            tx,
            deadlineAt: new Date(Date.now() - 1000)
        });
        expect(result).toMatchObject({ stoppedEarly: true, translated: 0 });
    });

    it('marks only its fact failed when the database rejects its events', async () => {
        // Arrange
        const { tx, updates } = fakeTx({
            facts: [fact({ id: 1 }), fact({ id: 2 })],
            failingKey: 'account.closed:1'
        });

        // Act
        const result = await translateIntegrationFacts({
            registry: {
                users: async ({ fact: current }) => [accountClosed(`account.closed:${current.id}`)]
            },
            buildRead: noRead,
            tx,
            now: NOW
        });

        // Assert
        expect(result.failed).toEqual([{ factId: 1, tableName: 'users', reason: 'Error:23514' }]);
        expect(result).toMatchObject({ translated: 1, inserted: 1 });
        expect(updates).toEqual([{ failedAt: NOW, failureReason: 'Error:23514' }]);
    });

    it('marks its fact failed when a translator yields an array as data', async () => {
        const { tx, calls } = fakeTx({ facts: [fact({ id: 5 })] });
        const arrayData = {
            ...accountClosed('account.closed:5'),
            data: [USER_ID]
        } as unknown as IntegrationEventDraft;
        const result = await translateIntegrationFacts({
            registry: { users: async () => [arrayData] },
            buildRead: noRead,
            tx
        });
        expect(result.failed).toEqual([
            {
                factId: 5,
                tableName: 'users',
                reason: 'IntegrationEventDraftError:data is not a JSON object'
            }
        ]);
        expect(calls).not.toContain('insert:1');
    });

    it('reads nothing with the empty PR 1 registry and never deletes an untranslated fact', async () => {
        // Arrange
        const { registry, buildRead } = createIntegrationTranslatorRegistry();
        const { tx, calls } = fakeTx({ facts: [fact()] });

        // Act
        const result = await translateIntegrationFacts({ registry, buildRead, tx, now: NOW });

        // Assert
        expect(registry).toEqual({});
        expect(calls).toEqual([]);
        expect(result).toMatchObject({ facts: 0, translated: 0, registeredTables: [] });
    });

    it('does nothing past the read when no readable fact is visible', async () => {
        const { tx, calls } = fakeTx({ facts: [] });
        const result = await translateIntegrationFacts({
            registry: { users: async () => [] },
            buildRead: noRead,
            tx,
            batchSize: 5
        });
        expect(calls).toEqual(['lock', 'select:5']);
        expect(result.facts).toBe(0);
    });

    it('marks a throwing fact failed and translates the rest of the batch', async () => {
        // Arrange
        const facts = [fact({ id: 1 }), fact({ id: 2 }), fact({ id: 3 })];
        const { tx, calls, updates } = fakeTx({ facts });
        const translator: IntegrationTranslator<null> = async ({ fact: current }) => {
            if (current.id === 2) throw new Error('boom with ana@example.com');
            return [accountClosed(`account.closed:${current.id}`)];
        };

        // Act
        const result = await translateIntegrationFacts({
            registry: { users: translator },
            buildRead: noRead,
            tx,
            now: NOW
        });

        // Assert
        expect(result.failed).toEqual([{ factId: 2, tableName: 'users', reason: 'Error' }]);
        expect(result).toMatchObject({ facts: 3, translated: 2, inserted: 2 });
        expect(updates).toEqual([{ failedAt: NOW, failureReason: 'Error' }]);
        expect(calls).toEqual([
            'lock',
            'select:1000',
            'savepoint',
            'insert:1',
            'savepoint',
            'mark-failed',
            'savepoint',
            'insert:1',
            'delete'
        ]);
    });

    it('stores an error code, never the message, as the failure reason', async () => {
        const { tx } = fakeTx({ facts: [fact()] });
        const pgError = Object.assign(new Error('duplicate key (email)=(ana@example.com)'), {
            code: '23505'
        });
        const result = await translateIntegrationFacts({
            registry: {
                users: async () => {
                    throw pgError;
                }
            },
            buildRead: noRead,
            tx
        });
        expect(result.failed[0]?.reason).toBe('Error:23505');
    });

    it('fails only its fact when a translator returns a draft that cannot be stored', async () => {
        const { tx, calls } = fakeTx({ facts: [fact({ id: 9 })] });
        const unknownType = {
            ...accountClosed('x:1'),
            type: 'user.deleted'
        } as unknown as IntegrationEventDraft;
        const result = await translateIntegrationFacts({
            registry: { users: async () => [unknownType] },
            buildRead: noRead,
            tx
        });
        expect(result.failed).toEqual([
            {
                factId: 9,
                tableName: 'users',
                reason: 'IntegrationEventDraftError:type is outside INTEGRATION_EVENT_TYPES'
            }
        ]);
        expect(calls).not.toContain('delete');
        expect(calls).not.toContain('insert:1');
    });

    it('builds the read port per fact, bound to that fact savepoint', async () => {
        const { tx } = fakeTx({ facts: [fact({ id: 1 }), fact({ id: 2 })] });
        const buildRead = vi.fn(() => 'port');
        const reads: unknown[] = [];
        await translateIntegrationFacts({
            registry: {
                users: async ({ read }) => {
                    reads.push(read);
                    return [];
                }
            },
            buildRead,
            tx
        });
        expect(buildRead).toHaveBeenCalledTimes(2);
        expect(buildRead).toHaveBeenCalledWith({ tx });
        expect(reads).toEqual(['port', 'port']);
    });

    it('ignores an inherited object key as a registered table', async () => {
        const { tx, calls } = fakeTx({ facts: [fact({ tableName: 'constructor' })] });
        const result = await translateIntegrationFacts({ registry: {}, buildRead: noRead, tx });
        expect(result.registeredTables).toEqual([]);
        expect(calls).toEqual([]);
    });
});

describe('insertIntegrationEvents', () => {
    it('stores an invalid draft with quarantined_at and reports why', async () => {
        // Arrange: catalog.changed must have no user.
        const { tx, inserted } = fakeTx({});
        const invalid = {
            type: 'catalog.changed',
            occurredAt: NOW,
            subject: { userId: USER_ID, vertical: null },
            naturalKey: 'catalog.changed:price_set:x:1',
            data: { reason: 'price_set' }
        } as const satisfies IntegrationEventDraft;

        // Act
        const result = await insertIntegrationEvents({
            tx,
            drafts: [invalid, accountClosed('account.closed:ok')],
            now: NOW
        });

        // Assert
        expect(result.inserted).toBe(2);
        expect(result.quarantined).toHaveLength(1);
        expect(result.quarantined[0]?.naturalKey).toBe('catalog.changed:price_set:x:1');
        expect(result.quarantined[0]?.reason).toMatch(/^subject[.\w]*:\w+/);
        expect(inserted.map((row) => row.quarantinedAt)).toEqual([NOW, null]);
        expect(inserted.map((row) => row.quarantineReason)).toEqual([
            result.quarantined[0]?.reason,
            null
        ]);
    });

    it('quarantines an undeclared data field (strict) and an oversized envelope', async () => {
        const { tx } = fakeTx({});
        const leaked = {
            ...accountClosed('account.closed:leak'),
            data: { userId: USER_ID, email: 'x@y.z' }
        } as unknown as IntegrationEventDraft;
        const huge = {
            type: 'catalog.changed',
            occurredAt: NOW,
            subject: { userId: null, vertical: null },
            naturalKey: `catalog.changed:${'x'.repeat(300 * 1024)}`,
            data: { reason: 'price_set' }
        } as const satisfies IntegrationEventDraft;

        const result = await insertIntegrationEvents({ tx, drafts: [leaked, huge], now: NOW });

        expect(result.quarantined.map((entry) => entry.naturalKey.slice(0, 20))).toEqual([
            'account.closed:leak',
            'catalog.changed:xxxx'
        ]);
        expect(result.quarantined[0]?.reason).toBe('data:unrecognized_keys');
        expect(result.quarantined[0]?.reason).not.toContain('x@y.z');
        expect(result.quarantined[1]?.reason).toBe('oversized');
    });

    it('skips a natural key that already exists and takes the lock before inserting', async () => {
        const { tx, calls } = fakeTx({ existingKeys: ['account.closed:dup'] });
        const result = await insertIntegrationEvents({
            tx,
            drafts: [accountClosed('account.closed:dup'), accountClosed('account.closed:new')]
        });
        expect(result).toEqual({ inserted: 1, skipped: 1, quarantined: [] });
        expect(calls).toEqual(['lock', 'insert:2']);
    });

    it('inserts in chunks of 500 rows, in the given order', async () => {
        const { tx, calls, inserted } = fakeTx({});
        const drafts = Array.from({ length: 1001 }, (_, index) =>
            accountClosed(`account.closed:${String(index).padStart(4, '0')}`)
        );
        const result = await insertIntegrationEvents({ tx, drafts });
        expect(calls).toEqual(['lock', 'insert:500', 'insert:500', 'insert:1']);
        expect(result.inserted).toBe(1001);
        expect(inserted[0]?.naturalKey).toBe('account.closed:0000');
        expect(inserted[1000]?.naturalKey).toBe('account.closed:1000');
    });

    it('dedupes drafts by natural key, so quarantine is reported for the row written', async () => {
        // Arrange: the first draft is valid; a second with the same key is invalid.
        const { tx, inserted } = fakeTx({});
        const valid = accountClosed('account.closed:same');
        const invalid = {
            ...valid,
            data: { userId: USER_ID, email: 'x@y.z' }
        } as unknown as IntegrationEventDraft;

        // Act
        const result = await insertIntegrationEvents({ tx, drafts: [valid, invalid], now: NOW });

        // Assert
        expect(inserted).toHaveLength(1);
        expect(inserted[0]?.quarantinedAt).toBeNull();
        expect(result).toEqual({ inserted: 1, skipped: 1, quarantined: [] });
    });

    it('writes nothing and takes no lock for an empty list', async () => {
        const { tx, calls } = fakeTx({});
        expect(await insertIntegrationEvents({ tx, drafts: [] })).toEqual({
            inserted: 0,
            skipped: 0,
            quarantined: []
        });
        expect(calls).toEqual([]);
    });

    it('throws a typed error for a draft that cannot be stored even as quarantined', async () => {
        const { tx, calls } = fakeTx({});
        const unknownType = {
            ...accountClosed('x:1'),
            type: 'user.deleted'
        } as unknown as IntegrationEventDraft;
        const badInstant = { ...accountClosed('x:2'), occurredAt: new Date('nope') };
        await expect(insertIntegrationEvents({ tx, drafts: [unknownType] })).rejects.toBeInstanceOf(
            IntegrationEventDraftError
        );
        await expect(insertIntegrationEvents({ tx, drafts: [badInstant] })).rejects.toBeInstanceOf(
            IntegrationEventDraftError
        );
        expect(calls).toEqual([]);
    });
});

describe('D-10 capture set', () => {
    it('captures exactly the tables the production registry translates', () => {
        const { registry } = createIntegrationTranslatorRegistry();
        expect(registeredIntegrationTables({ registry })).toEqual(
            [...INTEGRATION_ACTIVE_CAPTURE_TABLES].sort()
        );
    });
});
