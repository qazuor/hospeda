/**
 * HOS-3315 against a real database: two simultaneous sends of the same proposal
 * key call the mailer once, and a send repeated while it is still running reads
 * `unknown` (AC-3.9).
 */
import { randomUUID } from 'node:crypto';
import {
    commercialProposals,
    commercialProposalVersions,
    DirectEmailMessageModel,
    DirectEmailRecipientModel,
    type DrizzleClient,
    directEmailMessages,
    eq,
    sql,
    users
} from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { DirectEmailMailerPort } from '../../../src/services/direct-email/direct-email.ports.js';
import { DirectEmailMessageService } from '../../../src/services/direct-email/direct-email-message.service.js';
import type { Actor } from '../../../src/types/index.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';

const AT = new Date('2026-03-01T12:00:00.000Z');

const ACTOR: Actor = {
    id: '00000000-0000-4000-8000-000000000009',
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    name: 'Laura Vega',
    email: 'laura@hospeda.com.ar'
};

afterAll(async () => {
    await getServiceTestDb().execute(sql`TRUNCATE TABLE commercial_proposal CASCADE`);
    await closeServiceTestPool();
});

/** A user and one proposal version, committed so the send can reference them. */
async function seedProposalVersion(
    db: DrizzleClient
): Promise<{ userId: string; versionId: string }> {
    const userId = ACTOR.id;
    await db
        .insert(users)
        .values({
            id: userId,
            email: 'laura@hospeda.com.ar',
            displayName: 'Laura Vega',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        } as typeof users.$inferInsert)
        .onConflictDoNothing();
    const [proposal] = await db
        .insert(commercialProposals)
        .values({ createdBy: userId, lastActivityAt: AT })
        .returning();
    if (!proposal) throw new Error('proposal fixture missing');
    const [version] = await db
        .insert(commercialProposalVersions)
        .values({
            proposalId: proposal.id,
            versionNumber: 1,
            status: 'ISSUED',
            locale: 'es',
            recipientName: 'Persona',
            recipientEmail: 'persona@example.com',
            recipientCompany: null,
            content: {
                schemaVersion: 1,
                lines: [
                    {
                        vertical: 'venue' as never,
                        planId: randomUUID(),
                        planVersionId: randomUUID(),
                        planName: 'x',
                        adjusted: false,
                        entitlements: [],
                        limits: [],
                        complements: []
                    }
                ],
                items: []
            },
            amountMinor: 2500,
            cycle: 'annual',
            paymentMethod: 'CARD',
            validityDays: 15,
            conditionsText: 'c',
            validUntil: '2026-04-01',
            issuedAt: AT,
            issuedBy: userId,
            createdBy: userId
        })
        .returning();
    if (!version) throw new Error('version fixture missing');
    return { userId, versionId: version.id };
}

const buildRequest = (versionId: string, key: string) => ({
    to: 'persona@example.com',
    subject: 'Propuesta',
    bodyJson: {
        type: 'doc' as const,
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hola' }] }]
    },
    locale: 'es' as const,
    attachment: {
        filename: 'hospeda-propuesta-0042-v1.pdf',
        content: new Uint8Array([1, 2, 3]),
        contentType: 'application/pdf'
    },
    idempotencyKey: key,
    commercialProposalVersionId: versionId
});

describe('commercial proposal send key', () => {
    it('sends one email when two requests share a key, the loser reading unknown', async () => {
        const db = getServiceTestDb();
        const { versionId } = await seedProposalVersion(db);

        let entered: () => void = () => {};
        const mailerEntered = new Promise<void>((resolve) => {
            entered = resolve;
        });
        let release: () => void = () => {};
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let mailerCalls = 0;
        const mailer: DirectEmailMailerPort = {
            send: async () => {
                mailerCalls += 1;
                entered();
                await gate;
                return { success: true, messageId: '<id>' };
            },
            renderHtml: async () => '<html></html>'
        };
        const service = () =>
            new DirectEmailMessageService({}, { mailer, siteUrl: 'https://hospeda.com.ar' });

        const key = randomUUID();
        const first = service().sendWithAttachment(ACTOR, buildRequest(versionId, key));
        await mailerEntered;

        // The first send is committed up to its reserved `pending` row: the loser
        // must read `unknown`, never `failed`, and never call the mailer.
        const second = await service().sendWithAttachment(ACTOR, buildRequest(versionId, key));
        expect(second.data).toEqual({ status: 'unknown', error: null });
        expect(mailerCalls).toBe(1);

        release();
        const firstResult = await first;
        expect(firstResult.data).toEqual({ status: 'sent', error: null });
        expect(mailerCalls).toBe(1);

        const [message] = await db
            .select({ id: directEmailMessages.id })
            .from(directEmailMessages)
            .where(eq(directEmailMessages.idempotencyKey, key));
        expect(message).toBeTruthy();
    });

    it('sends one email when both requests pass the first lookup and race the insert (A19/A20/A30)', async () => {
        const db = getServiceTestDb();
        const { versionId } = await seedProposalVersion(db);

        let waiting = 0;
        let release: () => void = () => {};
        const bothEntered = new Promise<void>((resolve) => {
            release = resolve;
        });
        let mailerCalls = 0;

        // The loser of the race must read the winner's `pending` row (`unknown`),
        // not throw (A19), not send (A20), and the `ON CONFLICT DO NOTHING` (A30)
        // is what lets the second insert return null instead of aborting.
        const makeService = () => {
            const messageModel = new DirectEmailMessageModel();
            const read = messageModel.findByIdempotencyKey.bind(messageModel);
            let first = true;
            messageModel.findByIdempotencyKey = async (...args) => {
                const result = await read(...args);
                if (first) {
                    first = false;
                    waiting += 1;
                    if (waiting === 2) release();
                    await bothEntered;
                }
                return result;
            };
            const mailer: DirectEmailMailerPort = {
                send: async () => {
                    mailerCalls += 1;
                    await new Promise((resolve) => setTimeout(resolve, 200));
                    return { success: true, messageId: '<id>' };
                },
                renderHtml: async () => '<html></html>'
            };
            return new DirectEmailMessageService(
                {},
                { mailer, messageModel, siteUrl: 'https://hospeda.com.ar' }
            );
        };

        const key = randomUUID();
        const request = buildRequest(versionId, key);
        const [a, b] = await Promise.all([
            makeService().sendWithAttachment(ACTOR, request),
            makeService().sendWithAttachment(ACTOR, request)
        ]);

        expect(mailerCalls).toBe(1);
        expect([a.data?.status, b.data?.status].sort()).toEqual(['sent', 'unknown']);
    });

    /** Every line the process logs while `run` executes. */
    async function captureLogs(run: () => Promise<unknown>): Promise<string[]> {
        const lines: string[] = [];
        const keep = (...args: unknown[]) => {
            lines.push(
                args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' ')
            );
        };
        const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
            vi.spyOn(console, method).mockImplementation(keep)
        );
        try {
            await run();
        } finally {
            for (const spy of spies) spy.mockRestore();
        }
        return lines;
    }

    it.each([
        // The insert of the recipient breaks its foreign key, twice (reserve, then record).
        ['the insert fails', 'create', '23503', 'direct_email_recipient_message_id'],
        // The provider id does not fit its column, so the final update fails.
        ['the update fails', 'update', '22001', null]
    ])('never logs the opt-out token when %s, keeping the cause', async (_label, method, sqlstate, constraint) => {
        const { versionId } = await seedProposalVersion(getServiceTestDb());
        const recipientModel = new DirectEmailRecipientModel();
        const create = recipientModel.create.bind(recipientModel);
        const tokens = new Set<string>();
        recipientModel.create = async (data, tx) => {
            tokens.add(String(data.optOutToken));
            return create(method === 'create' ? { ...data, messageId: randomUUID() } : data, tx);
        };
        const mailer: DirectEmailMailerPort = {
            send: async () => ({ success: true, messageId: 'x'.repeat(5000) }),
            renderHtml: async () => '<html></html>'
        };
        const service = new DirectEmailMessageService(
            {},
            { mailer, recipientModel, siteUrl: 'https://hospeda.com.ar' }
        );

        const lines = await captureLogs(() =>
            service.sendWithAttachment(ACTOR, buildRequest(versionId, randomUUID()))
        );

        const text = lines.join('\n');
        expect(tokens.size).toBe(1);
        for (const token of tokens) expect(text).not.toContain(token);
        expect(text).toContain(`directEmailRecipients.${method} failed (SQLSTATE ${sqlstate})`);
        if (constraint) expect(text).toContain(constraint);
    });

    it('does not carry the token in the error of a failed token lookup', async () => {
        // Postgres refuses a NUL byte, so this lookup fails in the database.
        const token = `secret-token${String.fromCharCode(0)}`;

        const error = await new DirectEmailRecipientModel()
            .findByOptOutToken(token)
            .catch((caught: unknown) => caught as Error);

        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toBe(
            'directEmailRecipients.findByOptOutToken failed (SQLSTATE 22021)'
        );
        expect(JSON.stringify(error)).not.toContain('secret-token');
    });
});
