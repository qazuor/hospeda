/**
 * HOS-3270: extras 070 keeps an issued proposal version and its PDF immutable,
 * with the erasure of US-7 as the only exception (AC-2.4, AC-7.6).
 */
import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { closeTestPool, getTestPool } from './helpers.ts';

const SETTING = 'hospeda.commercial_proposal_erasure';

const CONTENT = {
    schemaVersion: 1,
    lines: [{ vertical: 'venue', planName: 'Base' }],
    items: ['Free photo session for Ana']
};

interface Fixture {
    readonly client: PoolClient;
    readonly userId: string;
    readonly proposalId: string;
    readonly versionId: string;
}

/** Runs `run` inside a transaction that is always rolled back. */
async function inTransaction(run: (client: PoolClient) => Promise<void>): Promise<void> {
    const client = await getTestPool().connect();
    try {
        await client.query('BEGIN');
        await run(client);
    } finally {
        await client.query('ROLLBACK');
        client.release();
    }
}

async function seed(
    client: PoolClient,
    { issued, proposalId = randomUUID() }: { issued: boolean; proposalId?: string }
): Promise<Fixture> {
    const userId = randomUUID();
    await client.query(
        'INSERT INTO users (id, email, display_name, slug) VALUES ($1, $2, $3, $4)',
        [userId, `p-${userId}@example.com`, 'Staff', `staff-${userId}`]
    );
    await client.query(
        'INSERT INTO commercial_proposal (id, last_activity_at, created_by) VALUES ($1, now(), $2)',
        [proposalId, userId]
    );
    const version = await client.query(
        `INSERT INTO commercial_proposal_version
           (proposal_id, version_number, status, locale, recipient_name, recipient_email,
            recipient_company, content, amount_minor, cycle, payment_method, validity_days,
            conditions_text, created_by)
         VALUES ($1, 1, 'DRAFT', 'es', 'Ana', 'ana@example.com', 'Ana SA', $2, 250000000,
            'monthly', 'CARD', 15, 'Conditions', $3)
         RETURNING id`,
        [proposalId, JSON.stringify(CONTENT), userId]
    );
    const versionId = version.rows[0].id as string;
    if (issued) await issue({ client, userId, proposalId, versionId });
    return { client, userId, proposalId, versionId };
}

async function issue({ client, userId, versionId }: Fixture): Promise<void> {
    await client.query(
        `UPDATE commercial_proposal_version
            SET status = 'ISSUED', valid_until = '2026-03-16', issued_at = now(), issued_by = $1
          WHERE id = $2`,
        [userId, versionId]
    );
}

async function storeDocument({ client, versionId }: Fixture): Promise<void> {
    const pdf = Buffer.from('%PDF-1.7 test');
    await client.query(
        `INSERT INTO commercial_proposal_document (version_id, pdf, sha256, byte_size)
         VALUES ($1, $2, $3, $4)`,
        [versionId, pdf, createHash('sha256').update(pdf).digest('hex'), pdf.length]
    );
}

async function allowErasure(client: PoolClient, value: string): Promise<void> {
    await client.query('SELECT set_config($1, $2, true)', [SETTING, value]);
}

/** SQLSTATE and message of a refused statement, leaving the transaction usable. */
async function refusalOf(
    client: PoolClient,
    sql: string,
    params: readonly unknown[] = []
): Promise<{ code?: string; message: string } | null> {
    await client.query('SAVEPOINT refusal');
    try {
        await client.query(sql, [...params]);
    } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT refusal');
        const { code, message } = error as { code?: string; message: string };
        return { code, message };
    }
    await client.query('RELEASE SAVEPOINT refusal');
    return null;
}

const VERSION_REFUSED = {
    code: 'P0001',
    message: expect.stringContaining('commercial_proposal_version is immutable')
};
const DOCUMENT_REFUSED = {
    code: 'P0001',
    message: expect.stringContaining('commercial_proposal_document is immutable')
};

/** The erasure of US-7, with one assignment per erasable column so a test can break it. */
function erasureSql(overrides: Readonly<Record<string, string>> = {}): string {
    const assignments: Record<string, string> = {
        recipient_name: "''",
        recipient_email: "''",
        recipient_company: 'NULL',
        content: "jsonb_set(content, '{items}', '[]')",
        updated_at: "now() + interval '1 day'",
        ...overrides
    };
    const set = Object.entries(assignments)
        .map(([column, value]) => `${column} = ${value}`)
        .join(', ');
    return `UPDATE commercial_proposal_version SET ${set} WHERE id = $1`;
}

afterAll(async () => {
    await closeTestPool();
});

describe('commercial proposal immutability (HOS-3270)', () => {
    it('lets a draft be edited, issued and, while a draft, discarded', async () => {
        await inTransaction(async (client) => {
            const draft = await seed(client, { issued: false });
            const edit = 'UPDATE commercial_proposal_version SET amount_minor = 5 WHERE id = $1';
            const discard = 'DELETE FROM commercial_proposal_version WHERE id = $1';

            expect(await refusalOf(client, edit, [draft.versionId])).toBeNull();
            expect(await refusalOf(client, discard, [draft.versionId])).toBeNull();

            const other = await seed(client, { issued: false });
            await issue(other);
            const row = await client.query(
                'SELECT status FROM commercial_proposal_version WHERE id = $1',
                [other.versionId]
            );
            expect(row.rows[0].status).toBe('ISSUED');
        });
    });

    it.each([
        ['an edit', 'UPDATE commercial_proposal_version SET amount_minor = 5 WHERE id = $1'],
        [
            'an update that changes nothing',
            'UPDATE commercial_proposal_version SET amount_minor = amount_minor WHERE id = $1'
        ],
        [
            'going back to draft',
            `UPDATE commercial_proposal_version SET status = 'DRAFT', valid_until = NULL,
             issued_at = NULL, issued_by = NULL WHERE id = $1`
        ],
        ['an erasure without the setting', erasureSql()],
        ['a delete', 'DELETE FROM commercial_proposal_version WHERE id = $1']
    ])('rejects %s of an issued version', async (_name, sql) => {
        await inTransaction(async (client) => {
            const { versionId } = await seed(client, { issued: true });

            expect(await refusalOf(client, sql, [versionId])).toEqual(VERSION_REFUSED);
        });
    });

    it('rejects deleting a proposal that holds an issued version', async () => {
        await inTransaction(async (client) => {
            const { proposalId } = await seed(client, { issued: true });

            const refusal = await refusalOf(
                client,
                'DELETE FROM commercial_proposal WHERE id = $1',
                [proposalId]
            );

            expect(refusal).toEqual(VERSION_REFUSED);
        });
    });

    it('allows the erasure of the proposal the setting names, and keeps the rest', async () => {
        await inTransaction(async (client) => {
            const { versionId, proposalId } = await seed(client, { issued: true });
            await allowErasure(client, proposalId);

            const refusal = await refusalOf(client, erasureSql(), [versionId]);

            expect(refusal).toBeNull();
            const row = await client.query(
                `SELECT recipient_name, recipient_email, recipient_company, content, amount_minor
                   FROM commercial_proposal_version WHERE id = $1`,
                [versionId]
            );
            expect(row.rows[0]).toEqual({
                recipient_name: '',
                recipient_email: '',
                recipient_company: null,
                content: { ...CONTENT, items: [] },
                amount_minor: '250000000'
            });
        });
    });

    it('never allows deleting an issued version, even with the setting', async () => {
        await inTransaction(async (client) => {
            const { versionId, proposalId } = await seed(client, { issued: true });
            await allowErasure(client, proposalId);

            const refusal = await refusalOf(
                client,
                'DELETE FROM commercial_proposal_version WHERE id = $1',
                [versionId]
            );

            expect(refusal).toEqual(VERSION_REFUSED);
        });
    });

    it.each([
        ['another proposal', randomUUID()],
        ['an empty string', ''],
        ['a text that is not an id', 'all']
    ])('rejects the erasure when the setting is %s', async (_name, value) => {
        await inTransaction(async (client) => {
            const fixture = await seed(client, { issued: true });
            await storeDocument(fixture);
            await allowErasure(client, value);

            expect(await refusalOf(client, erasureSql(), [fixture.versionId])).toEqual(
                VERSION_REFUSED
            );
            expect(
                await refusalOf(
                    client,
                    'DELETE FROM commercial_proposal_document WHERE version_id = $1',
                    [fixture.versionId]
                )
            ).toEqual(DOCUMENT_REFUSED);
        });
    });

    it.each([
        ['the amount', { amount_minor: '1' }],
        ['the conditions', { conditions_text: "''" }],
        ['the validity date', { valid_until: "'2030-01-01'" }],
        ['the language', { locale: "'en'" }],
        ['the name kept', { recipient_name: 'recipient_name' }],
        ['the email kept', { recipient_email: 'recipient_email' }],
        ['the company kept', { recipient_company: 'recipient_company' }],
        ['the items kept', { content: 'content' }],
        [
            'the lines emptied too',
            { content: `jsonb_set(jsonb_set(content, '{items}', '[]'), '{lines}', '[]')` }
        ]
    ])('rejects an erasure with %s', async (_name, overrides) => {
        await inTransaction(async (client) => {
            const { versionId, proposalId } = await seed(client, { issued: true });
            await allowErasure(client, proposalId);

            const refusal = await refusalOf(client, erasureSql(overrides), [versionId]);

            expect(refusal).toEqual(VERSION_REFUSED);
        });
    });

    it('closes again once the transaction that set it ends, on the same connection', async () => {
        const client = await getTestPool().connect();
        try {
            const proposalId = randomUUID();
            await client.query('BEGIN');
            await allowErasure(client, proposalId);
            await client.query('COMMIT');

            await client.query('BEGIN');
            const fixture = await seed(client, { issued: true, proposalId });
            const leftover = await client.query('SELECT current_setting($1, true) AS v', [SETTING]);

            expect(leftover.rows[0].v).toBe('');
            expect(await refusalOf(client, erasureSql(), [fixture.versionId])).toEqual(
                VERSION_REFUSED
            );
        } finally {
            await client.query('ROLLBACK');
            client.release();
        }
    });

    it.each([
        ['a draft', false],
        ['an issued version', true]
    ])('rejects any update of the document of %s, even with the setting', async (_n, issued) => {
        await inTransaction(async (client) => {
            const fixture = await seed(client, { issued });
            await storeDocument(fixture);
            await allowErasure(client, fixture.proposalId);

            const refusal = await refusalOf(
                client,
                'UPDATE commercial_proposal_document SET pdf = pdf WHERE version_id = $1',
                [fixture.versionId]
            );

            expect(refusal).toEqual(DOCUMENT_REFUSED);
        });
    });

    it('rejects deleting a document without the setting and allows it with it', async () => {
        await inTransaction(async (client) => {
            const fixture = await seed(client, { issued: true });
            await storeDocument(fixture);
            const remove = 'DELETE FROM commercial_proposal_document WHERE version_id = $1';

            expect(await refusalOf(client, remove, [fixture.versionId])).toEqual(DOCUMENT_REFUSED);

            await allowErasure(client, fixture.proposalId);
            expect(await refusalOf(client, remove, [fixture.versionId])).toBeNull();
        });
    });
});
