/**
 * HOS-3325 (AC-7.7): the retention erasure against each action that locks the
 * proposal, in both orders and on separate connections. Every step waits for an
 * explicit barrier or for PostgreSQL to report the wait, never for time.
 */
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import {
    CommercialProposalErasureModel,
    CommercialProposalModel,
    commercialProposalDocuments,
    commercialProposals,
    commercialProposalVersions,
    eq,
    sql
} from '@repo/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CommercialProposalServiceOptions } from '../../../src/services/commercial-proposal/commercial-proposal.deps.js';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import type { Actor } from '../../../src/types/index.js';
import { ACTOR, AT, seedProposal, seedUser } from './commercial-proposal-list.fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';

/** More than two years after the seeded activity, so the erasure wants the row. */
const NOW = new Date('2028-04-10T12:00:00.000Z');
const PDF = Buffer.from('%PDF-1.7 stored proposal');

let actor: Actor;

const truncate = () => getServiceTestDb().execute(sql`TRUNCATE TABLE commercial_proposal CASCADE`);

beforeAll(async () => {
    actor = {
        ...ACTOR,
        id: await seedUser(getServiceTestDb()),
        name: 'Laura Vega',
        email: 'laura@hospeda.com.ar'
    };
});

beforeEach(truncate);

afterAll(async () => {
    await truncate();
    await closeServiceTestPool();
});

/** A point one side reaches and the other one opens. */
function barrier() {
    let reach!: () => void;
    let open!: () => void;
    const reached = new Promise<void>((resolve) => {
        reach = resolve;
    });
    const opened = new Promise<void>((resolve) => {
        open = resolve;
    });
    return {
        reached,
        open,
        /** Announces the arrival and waits to be let through. */
        stop: async () => {
            reach();
            await opened;
        }
    };
}

/** The service over a mailer that only records what it would send. */
function build(options: Partial<CommercialProposalServiceOptions> = {}) {
    const unused = {} as never;
    const emails: string[] = [];
    const service = new CommercialProposalService(
        {},
        {
            catalogReader: unused,
            labelResolver: unused,
            settingsReader: unused,
            clock: () => NOW,
            fileName: { buildFileName: () => 'hospeda-propuesta-0001-v1.pdf' },
            proposalMailer: {
                findReplay: async () => null,
                send: async ({ to }) => {
                    emails.push(to);
                    return { status: 'sent', error: null };
                }
            },
            ...options
        }
    );
    return { service, emails };
}

const eraseAll = () => build().service.eraseOverdue({ now: NOW });

/** An issued version, still valid at `NOW`, with its stored PDF. */
async function seedIssued(): Promise<string> {
    const db = getServiceTestDb();
    const { id, versionIds } = await seedProposal(db, actor.id, {
        versions: [{ validUntil: '2028-04-10' }]
    });
    await db.insert(commercialProposalDocuments).values({
        versionId: versionIds[0] as string,
        pdf: PDF,
        sha256: createHash('sha256').update(PDF).digest('hex'),
        byteSize: PDF.length
    });
    return id;
}

async function read(id: string) {
    const db = getServiceTestDb();
    const [proposal] = await db
        .select()
        .from(commercialProposals)
        .where(eq(commercialProposals.id, id));
    if (!proposal) throw new Error('proposal missing');
    const versions = await db
        .select()
        .from(commercialProposalVersions)
        .where(eq(commercialProposalVersions.proposalId, id));
    const documents = await db.select().from(commercialProposalDocuments);
    return { proposal, versions, documents };
}

/** Waits until PostgreSQL reports a connection of this database blocked on a lock. */
const waitForBlockedConnection = () =>
    expect
        .poll(async () => {
            const { rows } = await getServiceTestDb().execute(sql`
                SELECT pid FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock'
            `);
            return rows.length;
        })
        .toBe(1);

/** Every action that takes the lock of the proposal and counts as activity. */
const ACTIONS = {
    send: (service: CommercialProposalService, id: string) =>
        service.send({
            actor,
            id,
            versionNumber: 1,
            to: 'ana@example.com',
            subject: 'Tu propuesta',
            bodyJson: {
                type: 'doc',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hola' }] }]
            },
            idempotencyKey: randomUUID()
        }),
    answer: (service: CommercialProposalService, id: string) =>
        service.setOutcome({ actor, id, versionNumber: 1, outcome: 'ACCEPTED' }),
    'new version': (service: CommercialProposalService, id: string) =>
        service.createVersion({ actor, id })
} as const;

describe.each(
    Object.entries(ACTIONS)
)('commercial proposal erasure against a %s (AC-7.7)', (name, act) => {
    const emailsWhenDone = name === 'send' ? ['ana@example.com'] : [];

    async function expectKept(id: string) {
        const { proposal, versions, documents } = await read(id);
        expect(proposal).toMatchObject({ erasedAt: null, lastActivityAt: NOW });
        expect(versions.find((version) => version.versionNumber === 1)).toMatchObject({
            recipientName: 'Persona',
            recipientEmail: 'persona@example.com'
        });
        expect(documents).toHaveLength(1);
    }

    it('skips the proposal while the action holds its lock, and once it committed', async () => {
        const id = await seedIssued();
        const locked = barrier();
        const { service, emails } = build({
            proposalModel: new (class extends CommercialProposalModel {
                override async touchActivity(
                    input: Parameters<CommercialProposalModel['touchActivity']>[0]
                ) {
                    const touched = await super.touchActivity(input);
                    await locked.stop();
                    return touched;
                }
            })()
        });

        const acting = act(service, id);
        await locked.reached;
        // Still overdue for every other connection: only the lock protects it.
        expect((await read(id)).proposal.lastActivityAt).toEqual(AT);
        // An erasure that waits for the lock must fail here, not hang the run.
        const erasing = eraseAll();
        const during = await Promise.race([erasing, setTimeout(5000, 'waited for the lock')]);
        locked.open();
        const [result] = await Promise.all([acting, erasing]);
        const after = await eraseAll();

        expect(during).toEqual({ candidates: 1, erased: 0, errors: 0 });
        expect(result.error).toBeUndefined();
        expect(after).toEqual({ candidates: 0, erased: 0, errors: 0 });
        expect(emails).toEqual(emailsWhenDone);
        await expectKept(id);
    });

    it('spares a proposal selected before the action committed', async () => {
        const id = await seedIssued();
        const { service, emails } = build();
        const eraser = build({
            erasureModel: new (class extends CommercialProposalErasureModel {
                override async findCandidateIds(
                    input: Parameters<CommercialProposalErasureModel['findCandidateIds']>[0]
                ) {
                    const ids = await super.findCandidateIds(input);
                    expect((await act(service, id)).error).toBeUndefined();
                    return ids;
                }
            })()
        });

        const run = await eraser.service.eraseOverdue({ now: NOW });

        expect(run).toEqual({ candidates: 1, erased: 0, errors: 0 });
        expect(emails).toEqual(emailsWhenDone);
        await expectKept(id);
    });

    it('waits for an erasure that locked first and answers PROPOSAL_ERASED', async () => {
        const id = await seedIssued();
        const erasedUncommitted = barrier();
        const eraser = build({
            erasureModel: new (class extends CommercialProposalErasureModel {
                override async eraseProposal(
                    input: Parameters<CommercialProposalErasureModel['eraseProposal']>[0]
                ) {
                    const done = await super.eraseProposal(input);
                    await erasedUncommitted.stop();
                    return done;
                }
            })()
        });
        const { service, emails } = build();

        const erasing = eraser.service.eraseOverdue({ now: NOW });
        await erasedUncommitted.reached;
        const acting = act(service, id);
        await waitForBlockedConnection();
        erasedUncommitted.open();
        const [run, result] = await Promise.all([erasing, acting]);

        expect(run).toEqual({ candidates: 1, erased: 1, errors: 0 });
        expect(result.error?.reason).toBe('PROPOSAL_ERASED');
        expect(emails).toEqual([]);
        const { proposal, versions, documents } = await read(id);
        expect(proposal).toMatchObject({ erasedAt: NOW, outcome: null, lastActivityAt: AT });
        expect(versions).toHaveLength(1);
        expect(versions[0]).toMatchObject({ recipientName: '', recipientEmail: '' });
        expect(documents).toEqual([]);
    });
});

describe('commercial proposal erasure inside a send (AC-7.7)', () => {
    it('is no longer a candidate once the send released the lock, before the message exists', async () => {
        const id = await seedIssued();
        let run: Awaited<ReturnType<typeof eraseAll>> | undefined;
        const { service } = build({
            proposalMailer: {
                findReplay: async () => null,
                send: async () => {
                    // The row is free here: the send's transaction already closed.
                    await getServiceTestDb().execute(
                        sql`SELECT id FROM commercial_proposal WHERE id = ${id}::uuid FOR UPDATE NOWAIT`
                    );
                    run = await eraseAll();
                    return { status: 'sent', error: null };
                }
            }
        });

        const result = await ACTIONS.send(service, id);

        expect(result.data).toEqual({ status: 'sent', error: null });
        expect(run).toEqual({ candidates: 0, erased: 0, errors: 0 });
        expect((await read(id)).proposal).toMatchObject({ erasedAt: null, lastActivityAt: NOW });
    });
});
