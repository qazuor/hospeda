/**
 * HOS-4494 (AC-F7b-1.10): closing an account replaces its bounced address by a keyed
 * fingerprint, and the address stays suppressed.
 */
import {
    type DrizzleClient,
    emailOutbox,
    emailOutboxModel,
    eq,
    getDb,
    notificationLog,
    notificationLogModel,
    sql
} from '@repo/db';
import {
    EmailHardBounceError,
    type EmailTransport,
    processEmailOutboxBatch,
    recordProviderHardBounce
} from '@repo/notifications';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import {
    bouncedAddressLog,
    fingerprintAddress
} from '../../../src/services/email-outbox/bounced-address-log';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, createOwner } from '../listing-publication/publication-routes.helpers';

const app = initApp();

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});
beforeEach(async () => testDb.clean());
afterEach(() => vi.restoreAllMocks());
afterAll(async () => testDb.teardown());

const logRows = () => getDb().select().from(notificationLog).orderBy(notificationLog.createdAt);
const at = new Date('2026-01-01T00:00:00Z');

/** A bounce the provider's webhook reported, with the address in its idempotency key. */
const reportBounce = (recipient: string) =>
    recordProviderHardBounce({
        log: bouncedAddressLog,
        provider: 'brevo',
        recipient,
        messageId: '<m1@relay>',
        reason: `550 no mailbox ${recipient}`,
        at
    });

/** A bounce or a failure the sender saw while sending. */
const recordAttempt = (recipient: string, status: 'bounced' | 'failed') =>
    notificationLogModel.recordEmailAttempt({
        outboxId: crypto.randomUUID(),
        recipient,
        template: 'verticals.listing-purged',
        subject: `Hola ${recipient}`,
        status,
        emailClass: 'transactional',
        at,
        errorMessage: `refused ${recipient}`,
        metadata: { kind: 'attempt', attempt: 1, to: recipient }
    });

const close = async (input: { readonly userId: string; readonly permissions?: PermissionEnum[] }) =>
    app.request(`/api/v1/admin/users/${input.userId}/close-on-request`, {
        method: 'POST',
        headers: actorHeaders({
            id: (await createOwner()).id,
            role: RoleEnum.ADMIN,
            permissions: input.permissions ?? [
                PermissionEnum.ACCESS_PANEL_ADMIN,
                PermissionEnum.USER_CLOSE_ON_REQUEST
            ]
        }),
        body: JSON.stringify({ reason: 'Pidió la baja' })
    });

/** Queues a mail to an address and runs the sender once. */
const sendTo = async (
    recipientEmail: string,
    send = vi.fn<EmailTransport['send']>(async () => ({ messageId: 'm' }))
) => {
    const { row } = await emailOutboxModel.enqueue({
        recipientUserId: null,
        recipientEmail,
        template: 'verticals.listing-purged',
        dedupKey: `hos4494:${crypto.randomUUID()}`
    });
    await processEmailOutboxBatch({
        deps: {
            outbox: emailOutboxModel,
            log: bouncedAddressLog,
            isOptedOut: async () => false,
            render: () => ({ subject: 's', react: {} as ReactElement }),
            transport: { send },
            escalate: vi.fn(),
            onRowError: vi.fn(),
            onRetry: vi.fn(),
            onLeaseLost: vi.fn()
        },
        owner: 'hos-4494-it',
        now: new Date(),
        leaseMs: 300_000,
        batchSize: 100
    });
    const [after] = await getDb()
        .select()
        .from(emailOutbox)
        .where(eq(emailOutbox.id, String(row?.id)));
    return { sent: send.mock.calls.length, status: after?.status };
};

/** Runs `work` in a transaction that stays open, its writes done, until `release`. */
const holdOpen = async (work: (tx: DrizzleClient) => Promise<unknown>) => {
    let release = () => {};
    const released = new Promise<void>((resolve) => {
        release = resolve;
    });
    let finished: Promise<void> = Promise.resolve();
    await new Promise<void>((resolve, reject) => {
        finished = getDb().transaction(async (tx) => {
            await work(tx);
            resolve();
            await released;
        });
        finished.catch(reject);
    });
    return async () => {
        release();
        await finished;
    };
};

/** Waits until `other` is queued behind an advisory lock. Fails if it ends without waiting. */
const expectToWait = async (other: Promise<unknown>) => {
    let settled = false;
    const mark = () => {
        settled = true;
    };
    other.then(mark, mark);
    await vi.waitFor(
        async () => {
            const { rows } = await getDb().execute(
                sql`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
                    AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`
            );
            expect(settled || rows.length > 0).toBe(true);
        },
        { timeout: 10_000, interval: 20 }
    );
    expect(settled).toBe(false);
};

describe('the bounced address of a closed account (HOS-4494)', () => {
    it('is replaced by its fingerprint everywhere in its bounced rows, and in no other', async () => {
        const owner = await createOwner();
        const other = await createOwner();
        await reportBounce(owner.email.toUpperCase());
        await recordAttempt(owner.email, 'bounced');
        await recordAttempt(owner.email, 'failed');
        await recordAttempt(other.email, 'bounced');
        const before = await logRows();

        expect((await close({ userId: owner.id })).status).toBe(200);

        const recipientFingerprint = fingerprintAddress({ address: owner.email });
        const after = await logRows();
        const replaced = after.filter((row) => row.recipientFingerprint !== null);
        expect(replaced).toHaveLength(2);
        for (const row of replaced) {
            expect(row).toMatchObject({ recipient: '', recipientFingerprint, status: 'bounced' });
            expect(JSON.stringify(row).toLowerCase()).not.toContain(owner.email.toLowerCase());
        }
        expect(replaced.map((row) => row.metadata)).toContainEqual({
            source: 'provider_webhook',
            kind: 'provider_bounce',
            provider: 'brevo',
            messageId: '<m1@relay>'
        });
        const untouched = after.filter((row) => row.recipientFingerprint === null);
        expect(untouched).toHaveLength(2);
        for (const row of untouched) expect(before).toContainEqual(row);
    });

    it('stays suppressed after the closure, and a repeated notice does not write it again', async () => {
        const owner = await createOwner();
        await reportBounce(owner.email);
        expect((await close({ userId: owner.id })).status).toBe(200);

        expect(await sendTo(owner.email.toUpperCase())).toEqual({ sent: 0, status: 'failed' });
        expect(await sendTo('never-bounced@example.com')).toEqual({ sent: 1, status: 'sent' });
        expect(await reportBounce(owner.email)).toMatchObject({ inserted: false });
        expect((await logRows()).filter((row) => row.status === 'bounced')).toHaveLength(1);
    });

    describe('when the first bounce arrives after the closure', () => {
        const closeCleanAccount = async () => {
            const owner = await createOwner();
            expect((await close({ userId: owner.id })).status).toBe(200);
            return { ...owner, recipientFingerprint: fingerprintAddress({ address: owner.email }) };
        };
        const bounced = async () => (await logRows()).filter((row) => row.status === 'bounced');

        it('the mark of the closure suppresses nothing by itself', async () => {
            const { email, recipientFingerprint } = await closeCleanAccount();

            expect(await logRows()).toMatchObject([
                { status: 'account_closed', recipient: '', recipientFingerprint }
            ]);
            expect(await sendTo(email)).toEqual({ sent: 1, status: 'sent' });
        });

        it('the notice of the provider is recorded once, without the address', async () => {
            const { email, recipientFingerprint } = await closeCleanAccount();

            expect(await reportBounce(email.toUpperCase())).toMatchObject({ inserted: true });
            expect(await reportBounce(email)).toMatchObject({ inserted: false });

            const rows = await bounced();
            expect(rows).toMatchObject([
                { recipient: '', recipientFingerprint, errorMessage: null }
            ]);
            expect(rows[0]?.metadata).not.toHaveProperty('idempotencyKey');
            expect(JSON.stringify(await logRows()).toLowerCase()).not.toContain(email);
            expect(await sendTo(email)).toEqual({ sent: 0, status: 'failed' });
        });

        it('the bounce the sender sees is recorded without the address', async () => {
            const { email, recipientFingerprint } = await closeCleanAccount();

            const refuse = vi.fn<EmailTransport['send']>(async () => {
                throw new EmailHardBounceError(`550 no mailbox ${email}`);
            });
            expect(await sendTo(email, refuse)).toEqual({ sent: 1, status: 'failed' });

            const rows = await bounced();
            expect(rows).toMatchObject([
                { recipient: '', recipientFingerprint, errorMessage: null }
            ]);
            expect(JSON.stringify(rows)).not.toContain(email);
            expect(await sendTo(email)).toEqual({ sent: 0, status: 'failed' });
        });
    });

    describe('when the bounce and the closure run at the same time', () => {
        const recipient = 'race@example.test';
        const recipientFingerprint = 'f'.repeat(64);
        const forget = (tx: DrizzleClient) =>
            notificationLogModel.forgetClosedAccountAddress({
                recipient,
                recipientFingerprint,
                at,
                tx
            });
        const bounces = {
            'the notice of the provider': (tx?: DrizzleClient) =>
                notificationLogModel.recordProviderHardBounce({
                    recipient,
                    recipientFingerprint,
                    idempotencyKey: `brevo:${recipient}`,
                    provider: 'brevo',
                    reason: `550 no mailbox ${recipient}`,
                    at,
                    tx
                }),
            'the bounce the sender sees': (tx?: DrizzleClient) =>
                notificationLogModel.recordEmailAttempt({
                    outboxId: crypto.randomUUID(),
                    recipient,
                    recipientFingerprint,
                    template: 'verticals.listing-purged',
                    subject: 's',
                    status: 'bounced',
                    emailClass: 'transactional',
                    at,
                    tx
                })
        };
        const expectNoAddress = async () => {
            const rows = await logRows();
            expect(rows.filter((row) => row.status === 'bounced')).toMatchObject([
                { recipient: '', recipientFingerprint, errorMessage: null }
            ]);
            expect(JSON.stringify(rows)).not.toContain(recipient);
        };

        it.each(Object.entries(bounces))('%s waits for the closure', async (_name, bounce) => {
            const commit = await holdOpen(forget);
            const recorded = bounce();
            await expectToWait(recorded).finally(commit);
            await recorded;

            await expectNoAddress();
        });

        it.each(Object.entries(bounces))('the closure waits for %s', async (_name, bounce) => {
            const commit = await holdOpen(bounce);
            const forgotten = getDb().transaction(forget);
            await expectToWait(forgotten).finally(commit);

            expect(await forgotten).toEqual({ replaced: 1 });
            await expectNoAddress();
        });
    });

    it('is untouched while the account is open, also when the closure is refused', async () => {
        const owner = await createOwner();
        await reportBounce(owner.email);
        const before = await logRows();

        expect((await close({ userId: owner.id, permissions: [] })).status).toBe(403);

        expect(await logRows()).toEqual(before);
        expect(before[0]).toMatchObject({ recipient: owner.email, recipientFingerprint: null });
        expect(await sendTo(owner.email)).toEqual({ sent: 0, status: 'failed' });
    });

    it('can be repeated without failing nor duplicating', async () => {
        const owner = await createOwner();
        await reportBounce(owner.email);
        await close({ userId: owner.id });
        const after = await logRows();

        expect((await close({ userId: owner.id })).status).toBe(404);
        await expect(
            getDb().transaction((tx) =>
                notificationLogModel.forgetClosedAccountAddress({
                    recipient: owner.email,
                    recipientFingerprint: fingerprintAddress({ address: owner.email }),
                    at,
                    tx
                })
            )
        ).resolves.toEqual({ replaced: 0 });
        expect(await logRows()).toEqual(after);
    });

    it('leaves the fingerprint neither in the answer nor in the log', async () => {
        const owner = await createOwner();
        await reportBounce(owner.email);
        const printed: unknown[] = [];
        for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
            vi.spyOn(console, method).mockImplementation((...args) => {
                printed.push(...args);
            });
        }

        const response = await close({ userId: owner.id });
        const body = await response.text();
        await sendTo(owner.email);

        expect(response.status).toBe(200);
        const fingerprint = fingerprintAddress({ address: owner.email });
        expect(printed.length).toBeGreaterThan(0);
        expect(`${body} ${JSON.stringify(printed)}`).not.toContain(fingerprint);
    });
});
