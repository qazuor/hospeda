/**
 * HOS-3322 against a real database: the retention erasure blanks the personal
 * data of proposals whose last activity is more than 24 months old (AC-7.1),
 * leaves active proposals untouched (AC-7.4), is idempotent, and reports a
 * per-proposal failure without stopping the rest (AC-7.5).
 */
import { randomUUID } from 'node:crypto';
import {
    agreements,
    CommercialProposalErasureModel,
    commercialProposalDocuments,
    commercialProposals,
    commercialProposalVersions,
    count,
    directEmailMessages,
    directEmailRecipients,
    eq,
    inArray,
    schema,
    sql,
    users
} from '@repo/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import { closeServiceTestPool, getServiceTestDb, getServiceTestPool } from './helpers.js';

const NOW = new Date('2026-12-26T00:00:00.000Z');
/** NOW minus 24 months (the rule the service applies). */
const CUTOFF = new Date('2024-12-26T00:00:00.000Z');

let staffId: string;

beforeAll(async () => {
    staffId = randomUUID();
    await getServiceTestDb()
        .insert(users)
        .values({
            id: staffId,
            email: 'staff@example.com',
            displayName: 'Staff',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        } as typeof users.$inferInsert);
});

beforeEach(async () => {
    await getServiceTestDb().execute(sql`TRUNCATE TABLE commercial_proposal CASCADE`);
});

afterAll(async () => {
    await getServiceTestDb().execute(sql`TRUNCATE TABLE commercial_proposal CASCADE`);
    await closeServiceTestPool();
});

const unused = {} as never;
const service = (overrides: Record<string, unknown> = {}) =>
    new CommercialProposalService(
        {},
        {
            renderer: unused,
            catalogReader: unused,
            labelResolver: unused,
            settingsReader: unused,
            ...overrides
        }
    );

const content = (items: readonly string[]) => ({
    schemaVersion: 1 as const,
    lines: [
        {
            vertical: 'venue' as never,
            planId: randomUUID(),
            planVersionId: randomUUID(),
            planName: 'Plan',
            adjusted: false,
            entitlements: [],
            limits: [],
            complements: []
        }
    ],
    items: [...items]
});

interface SeedVersion {
    readonly status?: 'DRAFT' | 'ISSUED';
    readonly items?: readonly string[];
}

async function seedProposal(input: {
    readonly lastActivityAt: Date;
    readonly linkedUserId?: string | null;
    readonly outcome?: 'ACCEPTED' | 'REJECTED';
    readonly outcomeNote?: string | null;
    readonly versions?: readonly SeedVersion[];
    readonly withDocument?: boolean;
    readonly withSend?: boolean;
}) {
    const db = getServiceTestDb();
    const [proposal] = await db
        .insert(commercialProposals)
        .values({
            createdBy: staffId,
            lastActivityAt: input.lastActivityAt,
            linkedUserId: input.linkedUserId ?? null
        })
        .returning();
    if (!proposal) throw new Error('proposal fixture missing');
    const versionIds: string[] = [];
    for (const [index, version] of (input.versions ?? []).entries()) {
        const isIssued = version.status === 'ISSUED';
        const [row] = await db
            .insert(commercialProposalVersions)
            .values({
                proposalId: proposal.id,
                versionNumber: index + 1,
                status: version.status ?? 'DRAFT',
                locale: 'es',
                recipientName: 'Ana García',
                recipientEmail: 'ana@example.com',
                recipientCompany: 'ACME',
                content: content(version.items ?? ['nota personal']),
                amountMinor: 2500,
                cycle: 'annual',
                paymentMethod: 'CARD',
                validityDays: 15,
                conditionsText: 'condiciones',
                validUntil: isIssued ? '2024-02-01' : null,
                issuedAt: isIssued ? new Date('2023-02-01T00:00:00.000Z') : null,
                issuedBy: isIssued ? staffId : null,
                createdBy: staffId
            })
            .returning();
        if (!row) throw new Error('version fixture missing');
        versionIds.push(row.id);
        if (input.withDocument) {
            const pdf = Buffer.from('stored proposal pdf with Ana García');
            await db.insert(commercialProposalDocuments).values({
                versionId: row.id,
                pdf,
                sha256: 'a'.repeat(64),
                byteSize: pdf.length
            });
        }
        if (input.withSend) {
            const [message] = await db
                .insert(directEmailMessages)
                .values({
                    subject: 'Propuesta para Ana García',
                    bodyJson: { type: 'doc', content: [{ text: 'Ana García' }] },
                    sentBy: staffId,
                    fromEmail: 'from@example.com',
                    replyToEmail: 'reply@example.com',
                    idempotencyKey: randomUUID(),
                    commercialProposalVersionId: row.id
                })
                .returning();
            if (!message) throw new Error('message fixture missing');
            await db.insert(directEmailRecipients).values({
                messageId: message.id,
                email: 'ana@example.com',
                optOutToken: randomUUID(),
                status: 'sent'
            });
        }
    }
    if (input.outcome) {
        await db
            .update(commercialProposals)
            .set({
                outcome: input.outcome,
                outcomeVersionId: versionIds.at(-1),
                outcomeNote: input.outcomeNote ?? null,
                outcomeAt: new Date('2023-02-01T00:00:00.000Z'),
                outcomeBy: staffId
            })
            .where(eq(commercialProposals.id, proposal.id));
    }
    return { id: proposal.id, versionIds };
}

const versionsOf = async (proposalId: string) =>
    getServiceTestDb()
        .select()
        .from(commercialProposalVersions)
        .where(eq(commercialProposalVersions.proposalId, proposalId))
        .orderBy(commercialProposalVersions.versionNumber);

describe('commercial proposal erasure', () => {
    it('erases a proposal whose last activity is an instant before the cutoff', async () => {
        const { id } = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1000),
            linkedUserId: staffId,
            outcome: 'ACCEPTED',
            outcomeNote: 'el cliente aceptó',
            versions: [{ status: 'ISSUED', items: ['nota personal'] }],
            withDocument: true,
            withSend: true
        });

        const result = await service().eraseOverdue({ now: NOW });

        expect(result).toEqual({ candidates: 1, erased: 1, errors: 0 });
        const [proposal] = await getServiceTestDb()
            .select()
            .from(commercialProposals)
            .where(eq(commercialProposals.id, id));
        expect(proposal).toMatchObject({ linkedUserId: null, outcomeNote: null, erasedAt: NOW });
        const [version] = await versionsOf(id);
        expect(version).toMatchObject({
            recipientName: '',
            recipientEmail: '',
            recipientCompany: null
        });
        expect(version?.content.items).toEqual([]);
        expect(version?.content.lines).toHaveLength(1);
        expect(version?.amountMinor).toBe(2500);
        expect(version?.conditionsText).toBe('condiciones');
        expect(await getServiceTestDb().select().from(commercialProposalDocuments)).toEqual([]);
        expect(await getServiceTestDb().select().from(directEmailMessages)).toEqual([]);
        expect(await getServiceTestDb().select().from(directEmailRecipients)).toEqual([]);
    });

    it('keeps a proposal whose last activity is an instant after the cutoff', async () => {
        const { id } = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() + 1000),
            versions: [{ status: 'ISSUED' }],
            withDocument: true
        });

        const result = await service().eraseOverdue({ now: NOW });

        expect(result).toEqual({ candidates: 0, erased: 0, errors: 0 });
        const [version] = await versionsOf(id);
        expect(version).toMatchObject({
            recipientName: 'Ana García',
            recipientEmail: 'ana@example.com'
        });
    });

    it('erases draft-only and accepted proposals alike', async () => {
        const draft = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'DRAFT' }]
        });
        const accepted = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            outcome: 'ACCEPTED',
            outcomeNote: 'sí',
            versions: [{ status: 'ISSUED' }]
        });

        const result = await service().eraseOverdue({ now: NOW });

        expect(result).toEqual({ candidates: 2, erased: 2, errors: 0 });
        expect((await versionsOf(draft.id))[0]?.recipientName).toBe('');
        expect((await versionsOf(accepted.id))[0]?.recipientName).toBe('');
        const [acceptedRow] = await getServiceTestDb()
            .select()
            .from(commercialProposals)
            .where(eq(commercialProposals.id, accepted.id));
        expect(acceptedRow?.outcome).toBe('ACCEPTED');
        expect(acceptedRow?.outcomeNote).toBeNull();
    });

    it('blanks every version of a proposal and drops its documents and sends', async () => {
        const { id, versionIds } = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [
                { status: 'ISSUED', items: ['primera'] },
                { status: 'ISSUED', items: ['segunda'] },
                { status: 'DRAFT', items: ['borrador'] }
            ],
            withDocument: true,
            withSend: true
        });

        const result = await service().eraseOverdue({ now: NOW });

        expect(result).toEqual({ candidates: 1, erased: 1, errors: 0 });
        const versions = await versionsOf(id);
        expect(versions.map((v) => v.recipientName)).toEqual(['', '', '']);
        expect(versions.map((v) => v.content.items)).toEqual([[], [], []]);
        const [docs] = await Promise.all([
            getServiceTestDb()
                .select()
                .from(commercialProposalDocuments)
                .where(inArray(commercialProposalDocuments.versionId, [...versionIds]))
        ]);
        expect(docs).toEqual([]);
        const [messages] = await Promise.all([
            getServiceTestDb()
                .select()
                .from(directEmailMessages)
                .where(inArray(directEmailMessages.commercialProposalVersionId, [...versionIds]))
        ]);
        expect(messages).toEqual([]);
    });

    it('changes nothing on a second run', async () => {
        const { id } = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }]
        });

        await service().eraseOverdue({ now: NOW });
        const second = await service().eraseOverdue({ now: NOW });

        expect(second).toEqual({ candidates: 0, erased: 0, errors: 0 });
        const [proposal] = await getServiceTestDb()
            .select()
            .from(commercialProposals)
            .where(eq(commercialProposals.id, id));
        expect(proposal?.erasedAt).toEqual(NOW);
    });

    it('keeps one failing proposal and reports the error while erasing the rest', async () => {
        const failing = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }]
        });
        const healthy = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 2),
            versions: [{ status: 'ISSUED' }]
        });

        const real = new CommercialProposalErasureModel();
        const originalErase = real.eraseProposal.bind(real);
        real.eraseProposal = async (input) => {
            if (input.id === failing.id) throw new Error('boom');
            return originalErase(input);
        };

        const result = await service({ erasureModel: real }).eraseOverdue({ now: NOW });

        expect(result).toEqual({ candidates: 2, erased: 1, errors: 1 });
        expect((await versionsOf(failing.id))[0]?.recipientName).toBe('Ana García');
        expect((await versionsOf(healthy.id))[0]?.recipientName).toBe('');
    });

    it('counts candidates and writes nothing on a dry run', async () => {
        const { id } = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }]
        });

        const result = await service().eraseOverdue({ now: NOW, dryRun: true });

        expect(result).toEqual({ candidates: 1, erased: 0, errors: 0 });
        expect((await versionsOf(id))[0]?.recipientName).toBe('Ana García');
        const [proposal] = await getServiceTestDb()
            .select()
            .from(commercialProposals)
            .where(eq(commercialProposals.id, id));
        expect(proposal?.erasedAt).toBeNull();
    });

    it('leaves no recipient data behind in any proposal or direct email table', async () => {
        await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }],
            withDocument: true,
            withSend: true
        });

        await service().eraseOverdue({ now: NOW });

        const db = getServiceTestDb();
        const [name, email, company, recipient] = await Promise.all([
            db
                .select({ n: count() })
                .from(commercialProposalVersions)
                .where(eq(commercialProposalVersions.recipientName, 'Ana García')),
            db
                .select({ n: count() })
                .from(commercialProposalVersions)
                .where(eq(commercialProposalVersions.recipientEmail, 'ana@example.com')),
            db
                .select({ n: count() })
                .from(commercialProposalVersions)
                .where(eq(commercialProposalVersions.recipientCompany, 'ACME')),
            db
                .select({ n: count() })
                .from(directEmailRecipients)
                .where(eq(directEmailRecipients.email, 'ana@example.com'))
        ]);
        expect(name[0]?.n).toBe(0);
        expect(email[0]?.n).toBe(0);
        expect(company[0]?.n).toBe(0);
        expect(recipient[0]?.n).toBe(0);
    });

    it('keeps a proposal whose last activity is exactly the cutoff (strictly less)', async () => {
        const { id } = await seedProposal({
            lastActivityAt: CUTOFF,
            versions: [{ status: 'ISSUED' }]
        });

        const result = await service().eraseOverdue({ now: NOW });

        expect(result).toEqual({ candidates: 0, erased: 0, errors: 0 });
        const [version] = await versionsOf(id);
        expect(version?.recipientName).toBe('Ana García');
    });

    it('erases the oldest proposal first and respects the limit', async () => {
        const older = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 9999),
            versions: [{ status: 'ISSUED' }]
        });
        const newer = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }]
        });

        const result = await service().eraseOverdue({ now: NOW, limit: 1 });

        expect(result).toEqual({ candidates: 1, erased: 1, errors: 0 });
        expect((await versionsOf(older.id))[0]?.recipientName).toBe('');
        expect((await versionsOf(newer.id))[0]?.recipientName).toBe('Ana García');
    });

    it('sets the erasure flag transaction-locally (not on the session)', async () => {
        const { id } = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }]
        });
        const client = await getServiceTestPool().connect();
        try {
            await client.query('BEGIN');
            const tx = drizzle(client, { schema }) as never;
            const done = await new CommercialProposalErasureModel().eraseProposal({
                id,
                cutoff: CUTOFF,
                now: NOW,
                tx
            });
            expect(done).toBe(true);
            await client.query('COMMIT');

            const leftover = await client.query(
                "SELECT current_setting('hospeda.commercial_proposal_erasure', true) AS v"
            );
            expect(leftover.rows[0].v ?? '').toBe('');
        } finally {
            await client.query('ROLLBACK');
            client.release();
        }
    });

    it('skips a proposal that was erased between the selection and the erase (re-check)', async () => {
        const { id } = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }]
        });
        const real = new CommercialProposalErasureModel();
        const find = real.findCandidateIds.bind(real);
        real.findCandidateIds = async (input) => {
            const ids = await find(input);
            await service().eraseOverdue({ now: NOW });
            return ids;
        };

        const result = await service({ erasureModel: real }).eraseOverdue({ now: NOW });

        expect(result).toEqual({ candidates: 1, erased: 0, errors: 0 });
        const [proposal] = await getServiceTestDb()
            .select()
            .from(commercialProposals)
            .where(eq(commercialProposals.id, id));
        expect(proposal?.erasedAt).toEqual(NOW);
    });

    it('skips a proposal whose activity moved after the selection (re-check)', async () => {
        const { id } = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }]
        });
        const real = new CommercialProposalErasureModel();
        const find = real.findCandidateIds.bind(real);
        real.findCandidateIds = async (input) => {
            const ids = await find(input);
            await getServiceTestDb()
                .update(commercialProposals)
                .set({ lastActivityAt: NOW })
                .where(eq(commercialProposals.id, id));
            return ids;
        };

        const result = await service({ erasureModel: real }).eraseOverdue({ now: NOW });

        expect(result).toEqual({ candidates: 1, erased: 0, errors: 0 });
        expect((await versionsOf(id))[0]?.recipientName).toBe('Ana García');
    });

    it('skips a proposal locked by another connection instead of waiting (SKIP LOCKED)', async () => {
        const a = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }]
        });
        const b = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }]
        });
        const holder = await getServiceTestPool().connect();
        await holder.query('BEGIN');
        await holder.query('SELECT 1 FROM commercial_proposal WHERE id = $1 FOR UPDATE', [a.id]);

        const result = await Promise.race([
            service().eraseOverdue({ now: NOW }),
            new Promise((resolve) => setTimeout(() => resolve('WAITED'), 4000))
        ]);

        await holder.query('COMMIT');
        holder.release();

        expect(result).toEqual({ candidates: 2, erased: 1, errors: 0 });
        expect((await versionsOf(a.id))[0]?.recipientName).toBe('Ana García');
        expect((await versionsOf(b.id))[0]?.recipientName).toBe('');
    });

    it('erases a batch of permanently failing rows without starving the healthy ones', async () => {
        const bad = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 9999),
            versions: [{ status: 'ISSUED' }]
        });
        const ok = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }]
        });
        const real = new CommercialProposalErasureModel();
        const erase = real.eraseProposal.bind(real);
        real.eraseProposal = async (input) => {
            if (input.id === bad.id) throw new Error('always fails');
            return erase(input);
        };

        const result = await service({ erasureModel: real }).eraseOverdue({ now: NOW, limit: 1 });

        expect(result).toEqual({ candidates: 2, erased: 1, errors: 1 });
        expect((await versionsOf(bad.id))[0]?.recipientName).toBe('Ana García');
        expect((await versionsOf(ok.id))[0]?.recipientName).toBe('');
    });

    it('does not blank the draft of another proposal (B16)', async () => {
        await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }]
        });
        const other = await seedProposal({
            lastActivityAt: NOW,
            versions: [{ status: 'DRAFT' }]
        });

        await service().eraseOverdue({ now: NOW });

        expect((await versionsOf(other.id))[0]?.recipientName).toBe('Ana García');
    });

    it('does not delete a common direct email message (B19)', async () => {
        await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }],
            withSend: true
        });
        const common = await getServiceTestDb()
            .insert(directEmailMessages)
            .values({
                subject: 'Common email',
                bodyJson: { type: 'doc', content: [] },
                sentBy: staffId,
                fromEmail: 'from@example.com',
                replyToEmail: 'reply@example.com',
                idempotencyKey: randomUUID(),
                commercialProposalVersionId: null
            })
            .returning();
        if (!common[0]) throw new Error('common message fixture missing');

        await service().eraseOverdue({ now: NOW });

        const rows = await getServiceTestDb()
            .select()
            .from(directEmailMessages)
            .where(eq(directEmailMessages.id, common[0].id));
        expect(rows).toHaveLength(1);
        // The proposal's send is gone: only the common message remains.
        const all = await getServiceTestDb().select().from(directEmailMessages);
        expect(all.map((row) => row.id)).toEqual([common[0].id]);
    });

    it('caps one run at the default batch limit of 100', async () => {
        const db = getServiceTestDb();
        for (let i = 0; i < 101; i += 1) {
            await db.insert(commercialProposals).values({
                createdBy: staffId,
                lastActivityAt: new Date(CUTOFF.getTime() - 1 - i)
            });
        }

        const result = await service().eraseOverdue({ now: NOW });

        expect(result.erased).toBe(100);
        const remaining = await db
            .select({ n: count() })
            .from(commercialProposals)
            .where(sql`${commercialProposals.erasedAt} IS NULL`);
        expect(remaining[0]?.n).toBe(1);
    });

    it('does not count a skipped proposal as erased (C5)', async () => {
        const { id } = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }]
        });
        const real = new CommercialProposalErasureModel();
        const erase = real.eraseProposal.bind(real);
        real.eraseProposal = async (input) => {
            if (input.id === id) return false;
            return erase(input);
        };

        const result = await service({ erasureModel: real }).eraseOverdue({ now: NOW });

        expect(result).toEqual({ candidates: 1, erased: 0, errors: 0 });
        expect((await versionsOf(id))[0]?.recipientName).toBe('Ana García');
    });

    /** A model whose erase always fails for `failing`, counting its selections. */
    const failingModel = (failing: ReadonlySet<string>) => {
        const model = new CommercialProposalErasureModel();
        const erase = model.eraseProposal.bind(model);
        const find = model.findCandidateIds.bind(model);
        const calls = { selections: 0 };
        model.eraseProposal = async (input) => {
            if (failing.has(input.id)) throw new Error('always fails');
            return erase(input);
        };
        model.findCandidateIds = async (input) => {
            calls.selections += 1;
            return find(input);
        };
        return { model, calls };
    };

    it('stops at the round cap when every selected proposal keeps failing', async () => {
        const failing: string[] = [];
        for (let i = 0; i < 8; i += 1) {
            const { id } = await seedProposal({
                lastActivityAt: new Date(CUTOFF.getTime() - 9999 + i),
                versions: [{ status: 'ISSUED' }]
            });
            failing.push(id);
        }
        const { model, calls } = failingModel(new Set(failing));

        const result = await service({ erasureModel: model }).eraseOverdue({ now: NOW, limit: 1 });

        // The first selection plus five re-selections.
        expect(calls.selections).toBe(6);
        expect(result).toEqual({ candidates: 6, erased: 0, errors: 6 });
    });

    it('counts a locked proposal once and stops when only locked ones are left', async () => {
        const locked = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 2),
            versions: [{ status: 'ISSUED' }]
        });
        const bad = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }]
        });
        const { model, calls } = failingModel(new Set([bad.id]));
        const holder = await getServiceTestPool().connect();
        try {
            await holder.query('BEGIN');
            await holder.query('SELECT 1 FROM commercial_proposal WHERE id = $1 FOR UPDATE', [
                locked.id
            ]);

            const result = await service({ erasureModel: model }).eraseOverdue({ now: NOW });

            expect(result).toEqual({ candidates: 2, erased: 0, errors: 1 });
            expect(calls.selections).toBe(2);
        } finally {
            await holder.query('ROLLBACK');
            holder.release();
        }
    });

    it('reports what it erased and the error when a re-selection fails', async () => {
        const ok = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 2),
            versions: [{ status: 'ISSUED' }]
        });
        const bad = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1),
            versions: [{ status: 'ISSUED' }]
        });
        const { model, calls } = failingModel(new Set([bad.id]));
        const find = model.findCandidateIds;
        model.findCandidateIds = async (input) => {
            if (calls.selections > 0) throw new Error('db down');
            return find(input);
        };

        const result = await service({ erasureModel: model }).eraseOverdue({ now: NOW });

        expect(result).toEqual({ candidates: 2, erased: 1, errors: 2 });
        expect((await versionsOf(ok.id))[0]?.recipientName).toBe('');
    });

    it('clamps the cutoff to February 28 when it runs on February 29 (C7)', async () => {
        const leapDay = new Date('2028-02-29T12:00:00.000Z');
        await seedProposal({
            lastActivityAt: new Date('2026-02-28T11:00:00.000Z'),
            versions: [{ status: 'ISSUED' }]
        });
        await seedProposal({
            lastActivityAt: new Date('2026-02-28T13:00:00.000Z'),
            versions: [{ status: 'ISSUED' }]
        });

        const result = await service().eraseOverdue({ now: leapDay, dryRun: true });

        expect(result.candidates).toBe(1);
    });

    it('keeps a converted proposal of any age untouched (AC-7.4)', async () => {
        const db = getServiceTestDb();
        const [agreement] = await db
            .insert(agreements)
            .values({
                customerUserId: staffId,
                tradeName: 'Acuerdo convertido',
                status: 'ACTIVE',
                createdBy: staffId
            })
            .returning();
        if (!agreement) throw new Error('agreement fixture missing');

        const { id } = await seedProposal({
            lastActivityAt: new Date(CUTOFF.getTime() - 1000),
            versions: [{ status: 'ISSUED' }]
        });
        await db
            .update(commercialProposals)
            .set({
                agreementId: agreement.id,
                convertedAt: new Date('2023-01-01T00:00:00.000Z'),
                convertedBy: staffId
            })
            .where(eq(commercialProposals.id, id));

        const result = await service().eraseOverdue({ now: NOW });

        expect(result).toEqual({ candidates: 0, erased: 0, errors: 0 });
        const [proposal] = await db
            .select()
            .from(commercialProposals)
            .where(eq(commercialProposals.id, id));
        expect(proposal?.erasedAt).toBeNull();
        expect((await versionsOf(id))[0]?.recipientName).toBe('Ana García');

        // Converted after it was selected: the second check, under the lock, stops it.
        const erased = await getServiceTestDb().transaction((tx) =>
            new CommercialProposalErasureModel().eraseProposal({ id, cutoff: CUTOFF, now: NOW, tx })
        );
        expect(erased).toBe(false);
        expect((await versionsOf(id))[0]?.recipientName).toBe('Ana García');
    });
});
