/**
 * HOS-3820 (AC-F7b-16.2, 16.7): who a group send leaves out, against real PostgreSQL. Next to
 * each person a rule leaves out there is a decoy: somebody who looks alike and must get it.
 */
import {
    type DrizzleClient,
    directEmailGroupAttempts,
    directEmailMessages,
    directEmailRecipients,
    directEmailSuppressions,
    eq,
    newsletterSubscribers,
    notificationLog,
    users
} from '@repo/db';
import {
    type DirectEmailExclusionReason,
    DirectEmailExclusionReasonSchema,
    DirectEmailSuppressionReasonEnum,
    NewsletterSubscriberStatusEnum,
    PermissionEnum,
    RoleEnum
} from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { DirectEmailAudienceService } from '../../../src/services/direct-email/direct-email-audience.service.js';
import { closeServiceTestPool, seedAccommodation, withServiceTestTransaction } from './helpers.js';

afterAll(closeServiceTestPool);

const NOW = new Date('2026-12-20T12:00:00.000Z');
const DAY_MS = 86_400_000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);
const SEGMENT = 'accommodation_published';
const fingerprintAddress = ({ address }: { readonly address: string }) =>
    `fp:${address}`.slice(0, 64);

const service = new DirectEmailAudienceService({}, { fingerprintAddress, now: () => NOW });

/** A person in the group: owner of a published accommodation, reachable unless overridden. */
async function member(
    tx: DrizzleClient,
    overrides: Partial<typeof users.$inferInsert> = {}
): Promise<{ readonly id: string; readonly email: string }> {
    const { userId: id } = await seedAccommodation(tx);
    const email = overrides.email ?? `${id}@example.test`;
    await tx
        .update(users)
        .set({ displayName: `Name ${id}`, ...overrides, email })
        .where(eq(users.id, id));
    return { id, email };
}

/** Records an attempt of an earlier group send. */
async function attempt(
    tx: DrizzleClient,
    input: {
        readonly userId: string | null;
        readonly email: string;
        readonly at: Date;
        readonly outcome: (typeof directEmailGroupAttempts.$inferInsert)['outcome'];
    }
): Promise<void> {
    const [sender] = await tx
        .insert(users)
        .values({ email: `${crypto.randomUUID()}@example.test` })
        .returning({ id: users.id });
    const [message] = await tx
        .insert(directEmailMessages)
        .values({
            subject: 'Earlier',
            bodyJson: {},
            sentBy: sender?.id as string,
            fromEmail: 'a@example.test',
            replyToEmail: 'a@example.test',
            idempotencyKey: crypto.randomUUID(),
            segmentKey: SEGMENT,
            groupStatus: 'done'
        })
        .returning({ id: directEmailMessages.id });
    const [recipient] = await tx
        .insert(directEmailRecipients)
        .values({
            messageId: message?.id as string,
            userId: input.userId,
            email: input.email,
            optOutToken: crypto.randomUUID(),
            status: 'sent'
        })
        .returning({ id: directEmailRecipients.id });
    await tx.insert(directEmailGroupAttempts).values({
        messageId: message?.id as string,
        recipientId: recipient?.id as string,
        attemptedAt: input.at,
        outcome: input.outcome
    });
}

const suppress = (tx: DrizzleClient, email: string) =>
    tx
        .insert(directEmailSuppressions)
        .values({ email, reason: DirectEmailSuppressionReasonEnum.OPT_OUT });

const logMail = (
    tx: DrizzleClient,
    values: Pick<
        typeof notificationLog.$inferInsert,
        'recipient' | 'status' | 'recipientFingerprint'
    >
) => tx.insert(notificationLog).values({ type: 't', channel: 'email', subject: 's', ...values });

/** Resolves and asserts who is reached and what each reason counts, over what was there before. */
async function expectAudience(
    tx: DrizzleClient,
    seed: () => Promise<{
        readonly reached: readonly { readonly id: string }[];
        readonly excluded: Partial<Record<DirectEmailExclusionReason, number>>;
    }>
) {
    const before = await service.resolveAudience({ segment: SEGMENT, now: NOW, tx });
    const expected = await seed();
    const after = await service.resolveAudience({ segment: SEGMENT, now: NOW, tx });
    const known = new Set(before.recipients.map(({ userId }) => userId));
    expect(
        after.recipients.filter(({ userId }) => !known.has(userId)).map(({ userId }) => userId)
    ).toEqual(expected.reached.map(({ id }) => id).sort());
    expect(
        Object.fromEntries(
            DirectEmailExclusionReasonSchema.options
                .map(
                    (reason) => [reason, after.excluded[reason] - before.excluded[reason]] as const
                )
                .filter(([, count]) => count !== 0)
        )
    ).toEqual(expected.excluded);
}

describe('direct email audience against PostgreSQL', () => {
    it('leaves out deleted, banned, internal, demo, service and unverified accounts, not an expired ban', async () => {
        await withServiceTestTransaction(async (tx) => {
            await expectAudience(tx, async () => {
                await member(tx, { deletedAt: daysAgo(1) });
                await member(tx, { banned: true });
                await member(tx, { banned: true, banExpires: daysAgo(-1) });
                await member(tx, { isInternalAccount: true });
                await member(tx, { isSandboxAccount: true });
                await member(tx, { isSystemAccount: true });
                await member(tx, { emailVerified: false });
                const expiredBan = await member(tx, { banned: true, banExpires: daysAgo(1) });
                const noFlag = await member(tx, { banned: null });
                return {
                    reached: [expiredBan, noFlag],
                    excluded: { deleted: 1, banned: 2, internal: 3, unverified: 1 }
                };
            });
        });
    });

    it('leaves out an opt-out whatever its case, and ignores the newsletter list', async () => {
        await withServiceTestTransaction(async (tx) => {
            await expectAudience(tx, async () => {
                const mixed = await member(tx, {
                    email: `Mixed-${crypto.randomUUID()}@Example.test`
                });
                await suppress(tx, mixed.email.toLowerCase());
                const stored = await member(tx);
                await suppress(tx, stored.email.toUpperCase());
                const offNewsletter = await member(tx);
                await tx.insert(newsletterSubscribers).values({
                    userId: offNewsletter.id,
                    email: offNewsletter.email,
                    status: NewsletterSubscriberStatusEnum.UNSUBSCRIBED
                });
                return { reached: [offNewsletter], excluded: { opted_out: 2 } };
            });
        });
    });

    it('leaves out a bounced address, also by the fingerprint of a closed account', async () => {
        await withServiceTestTransaction(async (tx) => {
            await expectAudience(tx, async () => {
                const bounced = await member(tx);
                await logMail(tx, { recipient: bounced.email.toUpperCase(), status: 'bounced' });
                const byFingerprint = await member(tx, { email: `${crypto.randomUUID()}@e.test` });
                await logMail(tx, {
                    recipient: '',
                    recipientFingerprint: fingerprintAddress({ address: byFingerprint.email }),
                    status: 'bounced'
                });
                const failed = await member(tx);
                await logMail(tx, { recipient: failed.email, status: 'failed' });
                const marked = await member(tx, { email: `${crypto.randomUUID()}@e.test` });
                await logMail(tx, {
                    recipient: '',
                    recipientFingerprint: fingerprintAddress({ address: marked.email }),
                    status: 'account_closed'
                });
                return { reached: [failed, marked], excluded: { bounced: 2 } };
            });
        });
    });

    it('leaves out who got a group email 6 days ago, not 8, and only if it may have arrived', async () => {
        await withServiceTestTransaction(async (tx) => {
            await expectAudience(tx, async () => {
                for (const outcome of ['accepted', 'uncertain', null] as const) {
                    const { id, email } = await member(tx);
                    await attempt(tx, { userId: id, email, at: daysAgo(6), outcome });
                }
                // The account changed its address since, and the address changed hands.
                const moved = await member(tx);
                await attempt(tx, {
                    userId: moved.id,
                    email: 'old@example.test',
                    at: daysAgo(6),
                    outcome: 'accepted'
                });
                const inherited = await member(tx);
                await attempt(tx, {
                    userId: null,
                    email: inherited.email,
                    at: daysAgo(6),
                    outcome: 'accepted'
                });
                const reached = [];
                for (const outcome of ['rejected', 'rate_limited', 'skipped'] as const) {
                    const other = await member(tx);
                    await attempt(tx, {
                        userId: other.id,
                        email: other.email,
                        at: daysAgo(6),
                        outcome
                    });
                    reached.push(other);
                }
                const old = await member(tx);
                await attempt(tx, {
                    userId: old.id,
                    email: old.email,
                    at: daysAgo(8),
                    outcome: 'accepted'
                });
                return { reached: [...reached, old], excluded: { recently_mailed: 5 } };
            });
        });
    });

    it('writes once to an address two accounts share in different case', async () => {
        await withServiceTestTransaction(async (tx) => {
            const address = `${crypto.randomUUID()}@example.test`;
            await expectAudience(tx, async () => {
                const pair = [
                    await member(tx, { email: address }),
                    await member(tx, { email: address.toUpperCase() })
                ].sort((a, b) => (a.id < b.id ? -1 : 1));
                return { reached: pair.slice(0, 1), excluded: { duplicate_address: 1 } };
            });
        });
    });

    it('counts a person once, under the first reason, as each one is lifted in turn', async () => {
        await withServiceTestTransaction(async (tx) => {
            const before = await service.resolveAudience({ segment: SEGMENT, now: NOW, tx });
            const address = `${crypto.randomUUID()}@example.test`;
            const all = await member(tx, {
                email: address,
                deletedAt: daysAgo(1),
                banned: true,
                isInternalAccount: true,
                emailVerified: false
            });
            await suppress(tx, address);
            await logMail(tx, { recipient: address, status: 'bounced' });
            await attempt(tx, {
                userId: all.id,
                email: address,
                at: daysAgo(1),
                outcome: 'accepted'
            });
            const setUser = (values: Partial<typeof users.$inferInsert>) =>
                tx.update(users).set(values).where(eq(users.id, all.id));
            const steps: ReadonlyArray<
                readonly [DirectEmailExclusionReason, () => Promise<unknown>]
            > = [
                ['deleted', () => setUser({ deletedAt: null })],
                ['banned', () => setUser({ banned: false })],
                ['internal', () => setUser({ isInternalAccount: false })],
                ['unverified', () => setUser({ emailVerified: true })],
                [
                    'opted_out',
                    () =>
                        tx
                            .delete(directEmailSuppressions)
                            .where(eq(directEmailSuppressions.email, address))
                ],
                [
                    'bounced',
                    () => tx.delete(notificationLog).where(eq(notificationLog.recipient, address))
                ],
                [
                    'recently_mailed',
                    () =>
                        tx
                            .delete(directEmailRecipients)
                            .where(eq(directEmailRecipients.userId, all.id))
                ]
            ];

            for (const [reason, lift] of steps) {
                const { excluded } = await service.resolveAudience({
                    segment: SEGMENT,
                    now: NOW,
                    tx
                });
                expect(excluded).toEqual({
                    ...before.excluded,
                    [reason]: before.excluded[reason] + 1
                });
                await lift();
            }
            const last = await service.resolveAudience({ segment: SEGMENT, now: NOW, tx });
            expect(last.recipients).toContainEqual({ userId: all.id, email: address });
        });
    });

    it('previews the audience of the send, with the name of each person of the sample', async () => {
        await withServiceTestTransaction(async (tx) => {
            // People other suites committed to this worker's database: out of the group, so out of the sample.
            await tx.update(users).set({ banned: true });
            for (let i = 0; i < 11; i++) await member(tx);
            await member(tx, { displayName: null, firstName: 'Ana', lastName: 'Paz' });
            const audience = await service.resolveAudience({ segment: SEGMENT, now: NOW, tx });

            const { data } = await service.previewAudience(
                {
                    id: crypto.randomUUID(),
                    roles: [RoleEnum.ADMIN],
                    permissions: [PermissionEnum.DIRECT_EMAIL_VIEW]
                },
                { segment: SEGMENT },
                { tx }
            );

            expect(data?.recipientCount).toBe(audience.recipients.length);
            expect(data?.audienceRevision).toBe(audience.revision);
            expect(data?.excluded).toEqual(audience.excluded);
            expect(data?.sample).toHaveLength(10);
            for (const { name, email } of data?.sample ?? []) {
                expect(['Ana Paz', `Name ${email.split('@')[0]}`]).toContain(name);
            }
        });
    });
});
