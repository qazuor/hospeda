/**
 * HOS-3318 against a real database: a proposal send through the direct email
 * service, with only the provider faked. The stored PDF leaves once per key, no
 * lock is held while the provider works, and a send wins over the erasure.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
    commercialProposalDocuments,
    commercialProposals,
    commercialProposalVersions,
    DirectEmailMessageModel,
    DirectEmailRecipientModel,
    eq,
    sql
} from '@repo/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import type {
    DirectEmailMailerPort,
    DirectEmailMailInput,
    DirectEmailMailOutcome
} from '../../../src/services/direct-email/direct-email.ports.js';
import { findProposalSendReplay } from '../../../src/services/direct-email/direct-email-attachment-send.js';
import { DirectEmailMessageService } from '../../../src/services/direct-email/direct-email-message.service.js';
import type { Actor } from '../../../src/types/index.js';
import { ACTOR, seedProposal, seedUser } from './commercial-proposal-list.fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';

/** Two years after the seeded activity (2026-03-01), so the erasure wants it. */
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

/** The proposal service wired to the real direct email service. */
function build({
    now = NOW,
    provider = async () => ({ success: true, messageId: '<id>' })
}: {
    readonly now?: Date;
    readonly provider?: (input: DirectEmailMailInput) => Promise<DirectEmailMailOutcome>;
} = {}) {
    const calls: DirectEmailMailInput[] = [];
    const mailer: DirectEmailMailerPort = {
        send: async (input) => {
            calls.push(input);
            return provider(input);
        },
        renderHtml: async () => '<html></html>'
    };
    const directEmail = new DirectEmailMessageService({}, { mailer });
    const unused = {} as never;
    const service = new CommercialProposalService(
        {},
        {
            catalogReader: unused,
            labelResolver: unused,
            settingsReader: unused,
            clock: () => now,
            fileName: { buildFileName: () => 'hospeda-propuesta-0001-v1.pdf' },
            proposalMailer: {
                findReplay: (input) =>
                    findProposalSendReplay({
                        ...input,
                        messageModel: new DirectEmailMessageModel(),
                        recipientModel: new DirectEmailRecipientModel(),
                        tx: undefined
                    }),
                send: async ({ actor: sender, versionId, ...email }) => {
                    const result = await directEmail.sendWithAttachment(sender, {
                        ...email,
                        commercialProposalVersionId: versionId
                    });
                    if (result.error) throw result.error;
                    return result.data;
                }
            }
        }
    );
    return { service, calls };
}

/** An issued version with its stored PDF. */
async function seedIssued(validUntil = '2028-04-10') {
    const db = getServiceTestDb();
    const { id, versionIds } = await seedProposal(db, actor.id, { versions: [{ validUntil }] });
    const versionId = versionIds[0] as string;
    await db.insert(commercialProposalDocuments).values({
        versionId,
        pdf: PDF,
        sha256: createHash('sha256').update(PDF).digest('hex'),
        byteSize: PDF.length
    });
    return { id, versionId };
}

const request = (id: string, overrides: Record<string, unknown> = {}) => ({
    actor,
    id,
    versionNumber: 1,
    to: 'ana@example.com',
    subject: 'Tu propuesta',
    bodyJson: {
        type: 'doc' as const,
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hola' }] }]
    },
    idempotencyKey: randomUUID(),
    ...overrides
});

describe('commercial proposal send', () => {
    it('emails the stored PDF with the admin as sender and reply-to (AC-3.1)', async () => {
        const { id } = await seedIssued();
        const { service, calls } = build();

        const result = await service.send(request(id));

        expect(result.data).toEqual({ status: 'sent', error: null });
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({
            to: 'ana@example.com',
            subject: 'Tu propuesta',
            fromName: 'Laura de Hospeda',
            replyTo: 'laura@hospeda.com.ar',
            locale: 'es'
        });
        const [attachment] = calls[0]?.attachments ?? [];
        expect(attachment?.filename).toBe('hospeda-propuesta-0001-v1.pdf');
        expect(Buffer.from(attachment?.content ?? []).equals(PDF)).toBe(true);
    });

    it('answers a repeated key from storage once expired, and refuses it changed (AC-3.2)', async () => {
        const { id } = await seedIssued();
        const first = request(id);
        await build().service.send(first);

        const later = build({ now: new Date('2028-05-01T12:00:00.000Z') });
        const repeated = await later.service.send(first);
        const changed = await later.service.send({ ...first, subject: 'Otro asunto' });

        expect(repeated.data).toEqual({ status: 'sent', error: null });
        expect(changed.error?.reason).toBe('PROPOSAL_SEND_KEY_CONFLICT');
        expect(later.calls).toHaveLength(0);
    });

    it('sends one email when the same key arrives twice at once', async () => {
        const { id } = await seedIssued();
        const { service, calls } = build();
        const twice = request(id);

        const results = await Promise.all([service.send(twice), service.send(twice)]);

        expect(calls).toHaveLength(1);
        expect(results.map((result) => result.error)).toEqual([undefined, undefined]);
    });

    it('keeps a doubtful outcome as unknown and never sends it again (AC-3.9)', async () => {
        const { id } = await seedIssued();
        const { service, calls } = build({
            provider: async () => ({ success: false, error: 'HTTP 503', failure: 'uncertain' })
        });
        const doubtful = request(id);

        const first = await service.send(doubtful);
        const again = await service.send(doubtful);

        expect(first.data).toEqual({ status: 'unknown', error: null });
        expect(again.data).toEqual({ status: 'unknown', error: null });
        expect(calls).toHaveLength(1);
    });

    it('holds no lock while the provider works, and wins over the erasure (AC-7.7)', async () => {
        const { id, versionId } = await seedIssued();
        let erased: number | undefined;
        const { service } = build({
            provider: async () => {
                // From another connection: the activity is committed, the row is free.
                await getServiceTestDb().execute(
                    sql`SELECT id FROM commercial_proposal WHERE id = ${id} FOR UPDATE NOWAIT`
                );
                erased = (await build().service.eraseOverdue({ now: NOW })).erased;
                return { success: true, messageId: '<id>' };
            }
        });

        const result = await service.send(request(id));

        expect(result.data).toEqual({ status: 'sent', error: null });
        expect(erased).toBe(0);
        const [proposal] = await getServiceTestDb()
            .select()
            .from(commercialProposals)
            .where(eq(commercialProposals.id, id));
        expect(proposal).toMatchObject({ lastActivityAt: NOW, erasedAt: null });
        const [version] = await getServiceTestDb()
            .select()
            .from(commercialProposalVersions)
            .where(eq(commercialProposalVersions.id, versionId));
        expect(version).toMatchObject({ status: 'ISSUED', validUntil: '2028-04-10' });
    });

    it('sends nothing from a proposal the job already erased (AC-7.7)', async () => {
        const { id } = await seedIssued();
        const { service, calls } = build();
        expect((await service.eraseOverdue({ now: NOW })).erased).toBe(1);

        const result = await service.send(request(id));

        expect(result.error?.reason).toBe('PROPOSAL_ERASED');
        expect(calls).toHaveLength(0);
    });
});
