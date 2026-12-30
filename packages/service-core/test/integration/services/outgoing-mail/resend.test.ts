import { emailOutbox, notificationLog, users } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { eq, sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { resendOutgoingMail } from '../../../../src/services/outgoing-mail/outgoing-mail-resend.js';
import { getServiceTestDb } from '../helpers.js';

const actor = {
    id: crypto.randomUUID(),
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.DIRECT_EMAIL_SEND]
} as const;
const clock = { now: () => new Date('2026-12-01T12:00:00Z') };

it('reuses the winning row with simultaneous requests on two PostgreSQL connections', async () => {
    const db = getServiceTestDb();
    const id = crypto.randomUUID();
    const original = {
        id,
        recipientEmail: `${id}@example.test`,
        template: 'mail',
        payload: { marker: 'same payload' },
        dedupKey: id,
        status: 'failed'
    } as const;
    await db.insert(emailOutbox).values(original);
    const pids = new Set<number>();
    let release = () => {};
    const ready = new Promise<void>((resolve) => {
        release = resolve;
    });
    const request = {
        actor,
        db,
        clock,
        id: `outbox:${id}`,
        requestId: crypto.randomUUID(),
        bouncedAddressLog: {
            hasHardBounce: async ({ tx }: { tx?: typeof db }) => {
                if (!tx) throw new Error('Expected a transaction');
                const result = await tx.execute<{ pid: number }>(
                    sql`SELECT pg_backend_pid() AS pid`
                );
                const pid = result.rows[0]?.pid;
                if (!pid) throw new Error('Expected a backend pid');
                pids.add(pid);
                if (pids.size === 2) release();
                await ready;
                return false;
            }
        }
    };
    try {
        const outcomes = await Promise.all([
            resendOutgoingMail(request),
            resendOutgoingMail(request)
        ]);
        const copies = await db.select().from(emailOutbox).where(eq(emailOutbox.resentFromId, id));
        expect(pids.size).toBe(2);
        expect(copies).toHaveLength(1);
        expect(copies[0]).toMatchObject({
            resentFromId: id,
            recipientEmail: original.recipientEmail,
            template: original.template,
            payload: original.payload,
            status: 'pending',
            sendAfter: clock.now()
        });
        expect(outcomes).toEqual(
            expect.arrayContaining([
                { kind: 'success', id: `outbox:${copies[0]?.id}`, alreadyQueued: false },
                { kind: 'success', id: `outbox:${copies[0]?.id}`, alreadyQueued: true }
            ])
        );
        expect(
            (await db.select().from(emailOutbox).where(eq(emailOutbox.id, id)))[0]
        ).toMatchObject(original);
    } finally {
        await db.delete(emailOutbox).where(eq(emailOutbox.resentFromId, id));
        await db.delete(emailOutbox).where(eq(emailOutbox.id, id));
    }
});

it.each([
    ['bounced', true],
    ['closed', false],
    ['queued', false]
] as const)('refuses %s without enqueuing', async (kind, bounced) => {
    const db = getServiceTestDb();
    const id = crypto.randomUUID();
    const userId = crypto.randomUUID();
    const recipientEmail = `${userId}@example.test`;
    await db.insert(users).values({
        id: userId,
        email: recipientEmail,
        displayName: 'Mail test',
        deletedAt: kind === 'queued' ? null : clock.now()
    });
    try {
        await db.insert(emailOutbox).values({
            id,
            recipientEmail,
            recipientUserId: userId,
            template: 'mail',
            dedupKey: id
        });
        const result = await resendOutgoingMail({
            actor,
            db,
            clock,
            id: `outbox:${id}`,
            requestId: crypto.randomUUID(),
            bouncedAddressLog: { hasHardBounce: async () => bounced }
        });
        expect(result).toEqual({ kind });
        expect(await db.select().from(emailOutbox).where(eq(emailOutbox.resentFromId, id))).toEqual(
            []
        );
    } finally {
        await db.delete(emailOutbox).where(eq(emailOutbox.resentFromId, id));
        await db.delete(emailOutbox).where(eq(emailOutbox.id, id));
        await db.delete(users).where(eq(users.id, userId));
    }
});

it('refuses app mail before checking the recipient', async () => {
    const db = getServiceTestDb();
    const id = crypto.randomUUID();
    await db.insert(notificationLog).values({
        id,
        type: 'welcome',
        channel: 'email',
        recipient: `${id}@example.test`,
        subject: 'Welcome',
        status: 'sent',
        metadata: { source: 'app_email' }
    });
    try {
        const result = await resendOutgoingMail({
            actor,
            db,
            clock,
            id: `log:${id}`,
            requestId: crypto.randomUUID(),
            bouncedAddressLog: {
                hasHardBounce: async () => {
                    throw new Error('Should not inspect recipient');
                }
            }
        });
        expect(result).toEqual({ kind: 'not-resendable' });
    } finally {
        await db.delete(notificationLog).where(eq(notificationLog.id, id));
    }
});
