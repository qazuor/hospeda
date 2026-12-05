/**
 * HOS-2780 PR 1: the relay translate step and the integration_event writer, over a
 * fake transaction and a fake translator registry. The real ordering and locking
 * are proven against PostgreSQL in
 * `test/integration/services/integration-relay-translate.test.ts`.
 */
import type { DrizzleClient } from '@repo/db';
import { describe, expect, it } from 'vitest';
import {
    createIntegrationTranslatorRegistry,
    type IntegrationEventDraft,
    IntegrationEventDraftError,
    type IntegrationFact,
    IntegrationTranslationError,
    type IntegrationTranslator,
    insertIntegrationEvents,
    translateIntegrationFacts
} from '../../../src/services/integration';

const USER_ID = '6f1c2b9e-1111-4222-8333-444455556666';
const NOW = new Date('2026-12-05T10:00:00.000Z');

type InsertedRow = { readonly naturalKey: string; readonly quarantinedAt: Date | null };

/** A transaction double that records the order of the relay's statements. */
function fakeTx(input: {
    readonly facts?: readonly IntegrationFact[];
    readonly existingKeys?: readonly string[];
}) {
    const calls: string[] = [];
    const inserted: InsertedRow[] = [];
    const existing = new Set(input.existingKeys ?? []);
    const tx = {
        execute: async () => {
            calls.push('lock');
            return { rows: [] };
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
        delete: () => ({
            where: async () => {
                calls.push('delete');
            }
        })
    };
    return { tx: tx as unknown as DrizzleClient, calls, inserted };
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

describe('translateIntegrationFacts', () => {
    it('locks, reads, inserts and deletes in that order, passing later facts of the batch', async () => {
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
            read: null,
            tx,
            now: NOW
        });

        // Assert
        expect(calls).toEqual(['lock', 'select:1000', 'lock', 'insert:3', 'delete']);
        expect(seen).toEqual([
            { id: 1, later: [2, 3] },
            { id: 2, later: [3] },
            { id: 3, later: [] }
        ]);
        expect(result).toMatchObject({
            facts: 3,
            untranslated: 0,
            drafts: 3,
            inserted: 3,
            skipped: 0
        });
    });

    it('consumes facts of a table without a translator and writes no event (the empty PR 1 registry)', async () => {
        // Arrange
        const { registry, read } = createIntegrationTranslatorRegistry();
        const { tx, calls, inserted } = fakeTx({
            facts: [fact(), fact({ id: 2, tableName: 'subscription' })]
        });

        // Act
        const result = await translateIntegrationFacts({ registry, read, tx, now: NOW });

        // Assert
        expect(registry).toEqual({});
        expect(result).toMatchObject({ facts: 2, untranslated: 2, drafts: 0, inserted: 0 });
        expect(inserted).toEqual([]);
        expect(calls).toContain('delete');
        expect(calls).not.toContain('insert:0');
    });

    it('does nothing past the read when no committed fact is visible', async () => {
        const { tx, calls } = fakeTx({ facts: [] });
        const result = await translateIntegrationFacts({
            registry: {},
            read: null,
            tx,
            batchSize: 5
        });
        expect(calls).toEqual(['lock', 'select:5']);
        expect(result.facts).toBe(0);
    });

    it('rolls the run back with a typed error when a translator throws', async () => {
        // Arrange
        const { tx, calls } = fakeTx({ facts: [fact({ id: 7, tableName: 'trial' })] });
        const failing: IntegrationTranslator<null> = async () => {
            throw new Error('boom');
        };

        // Act
        const run = translateIntegrationFacts({ registry: { trial: failing }, read: null, tx });

        // Assert
        await expect(run).rejects.toBeInstanceOf(IntegrationTranslationError);
        await expect(run).rejects.toMatchObject({ factId: 7, tableName: 'trial' });
        expect(calls).not.toContain('delete');
    });

    it('ignores a fact whose table name is an inherited object key', async () => {
        const { tx } = fakeTx({ facts: [fact({ tableName: 'constructor' })] });
        const result = await translateIntegrationFacts({ registry: {}, read: null, tx });
        expect(result.untranslated).toBe(1);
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
        expect(result.quarantined[0]?.reason).toContain('subject');
        expect(inserted.map((row) => row.quarantinedAt)).toEqual([NOW, null]);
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
        expect(result.quarantined[1]?.reason).toContain('bytes');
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
