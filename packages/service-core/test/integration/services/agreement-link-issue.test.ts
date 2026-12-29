/**
 * HOS-3351 (AC-4.1, AC-4.3, AC-4.7, AC-4.9, AC-4.11, AC-4.16, AC-4.19) — the
 * agreement link service: it stores only the SHA-256 of the token, revokes with
 * `REGENERATED` / `STAFF_REVOKED` and serializes two concurrent issues on the
 * agreement -> version locks.
 */

import { createHash } from 'node:crypto';
import {
    agreementLinks,
    agreements,
    agreementVersions,
    eq,
    platformSettings,
    users
} from '@repo/db';
import { AGREEMENT_DEFAULTS, PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
    issueAgreementLink,
    revokeAgreementLinks,
    revokeAgreementLinksByStaff
} from '../../../src/services/billing/agreement/agreement-link.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';

// The setting is committed, and other files of this worker insert it or read the default.
afterEach(async () => {
    await getServiceTestDb()
        .delete(platformSettings)
        .where(eq(platformSettings.key, 'billing.agreementDefaults'));
});
afterAll(closeServiceTestPool);

const SITE_URL = 'https://hospeda.com.ar';
const NOW = new Date('2026-12-26T12:00:00.000Z');
const DAY_MS = 86_400_000;

const actorOf = (id: string) => ({
    id,
    roles: [],
    permissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS] as const
});

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const tokenFrom = (url: string) => {
    const fragment = url.split('#t=')[1];
    if (!fragment) throw new Error('No token fragment in the URL');
    return fragment;
};

const linkRowsOf = (versionId: string) =>
    getServiceTestDb()
        .select()
        .from(agreementLinks)
        .where(eq(agreementLinks.agreementVersionId, versionId));

/** Seeds a committed OFFERED agreement plus a staff actor, returns their ids. */
async function seedOffered() {
    const staffId = crypto.randomUUID();
    return getServiceTestDb().transaction(async (tx) => {
        await tx
            .insert(users)
            .values({ id: staffId, slug: staffId, email: `${staffId}@example.test` });
        const fixture = await seedAgreement({ tx, state: 'PENDING' });
        return { ...fixture, staffId };
    });
}

/** Marks a link as consumed by the version's payer, as a LINK authorize would. */
async function markConsumed(linkId: string, payerId: string) {
    await getServiceTestDb()
        .update(agreementLinks)
        .set({ consumedAt: NOW, consumedSubscriptionId: payerId })
        .where(eq(agreementLinks.id, linkId));
}

/** Inserts a link row directly, open or consumed, bypassing `issue`. */
async function seedLink(input: {
    readonly versionId: string;
    readonly customerUserId: string;
    readonly staffId: string;
    readonly consumed?: boolean;
    readonly payerId?: string;
}) {
    const id = crypto.randomUUID();
    await getServiceTestDb()
        .insert(agreementLinks)
        .values({
            id,
            tokenHash: sha256(crypto.randomUUID()),
            customerUserId: input.customerUserId,
            agreementVersionId: input.versionId,
            expiresAt: new Date(NOW.getTime() + DAY_MS),
            locale: 'es',
            createdBy: input.staffId,
            ...(input.consumed ? { consumedAt: NOW, consumedSubscriptionId: input.payerId } : {})
        });
    return id;
}

describe('issueAgreementLink (HOS-3351)', () => {
    it('stores only the SHA-256 of the token, and returns the URL exactly once', async () => {
        const { agreementId, versionId, userId, staffId } = await seedOffered();

        const { url } = await issueAgreementLink({
            actor: actorOf(staffId),
            agreementId,
            now: NOW,
            siteUrl: SITE_URL
        });

        const token = tokenFrom(url);
        expect(url).toBe(`${SITE_URL}/es/acuerdo/#t=${token}`);
        const [row] = await linkRowsOf(versionId);
        expect(row?.tokenHash).toBe(sha256(token));
        expect(row?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
        // The plaintext token never reaches the row.
        expect(JSON.stringify(row)).not.toContain(token);
        // 32 random bytes, base64url without padding: a shorter token could be guessed.
        expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(Buffer.from(token, 'base64url')).toHaveLength(32);
        // The link is bound to the agreement's customer and names the staff member who made it.
        expect(row).toMatchObject({ customerUserId: userId, createdBy: staffId });
    });

    it('expires after the configured linkExpiryDays, not the default', async () => {
        const { agreementId, staffId } = await seedOffered();
        await getServiceTestDb()
            .insert(platformSettings)
            .values({
                key: 'billing.agreementDefaults',
                value: { ...AGREEMENT_DEFAULTS, linkExpiryDays: 3 },
                updatedBy: staffId
            });

        const { expiresAt } = await issueAgreementLink({
            actor: actorOf(staffId),
            agreementId,
            now: NOW,
            siteUrl: SITE_URL
        });

        expect(expiresAt.getTime()).toBe(NOW.getTime() + 3 * DAY_MS);
    });

    it('uses the staff locale when given, and the account locale (es) otherwise', async () => {
        const { agreementId, staffId } = await seedOffered();

        const english = await issueAgreementLink({
            actor: actorOf(staffId),
            agreementId,
            locale: 'en',
            now: NOW,
            siteUrl: SITE_URL
        });
        const spanish = await issueAgreementLink({
            actor: actorOf(staffId),
            agreementId,
            now: NOW,
            siteUrl: SITE_URL
        });

        expect(english.locale).toBe('en');
        expect(english.url.startsWith(`${SITE_URL}/en/acuerdo/#t=`)).toBe(true);
        expect(spanish.locale).toBe('es');
        expect(spanish.url.startsWith(`${SITE_URL}/es/acuerdo/#t=`)).toBe(true);
    });

    it('regenerating revokes the open AND the consumed link with REGENERATED', async () => {
        const { agreementId, versionId, payerId, staffId } = await seedOffered();

        const first = await issueAgreementLink({
            actor: actorOf(staffId),
            agreementId,
            now: NOW,
            siteUrl: SITE_URL
        });
        const [firstRow] = await linkRowsOf(versionId);
        await markConsumed(firstRow?.id ?? '', payerId);

        const second = await issueAgreementLink({
            actor: actorOf(staffId),
            agreementId,
            now: NOW,
            siteUrl: SITE_URL
        });

        const rows = await linkRowsOf(versionId);
        const oldLink = rows.find((row) => row.id === firstRow?.id);
        // The consumed link was revoked too, never left alive (AC-4.11, the trap).
        expect(oldLink).toMatchObject({ revokedAt: NOW, revokeReason: 'REGENERATED' });
        expect(oldLink?.consumedAt).toBeInstanceOf(Date);
        const open = rows.filter((row) => row.revokedAt === null);
        expect(open).toHaveLength(1);
        expect(tokenFrom(second.url)).not.toBe(tokenFrom(first.url));
    });

    it('refuses a DECREASE version with AGREEMENT_VERSION_NOT_OFFERED', async () => {
        const staffId = crypto.randomUUID();
        const fixture = await getServiceTestDb().transaction(async (tx) => {
            await tx
                .insert(users)
                .values({ id: staffId, slug: staffId, email: `${staffId}@example.test` });
            const active = await seedAgreement({ tx, state: 'ACTIVE' });
            await tx.insert(agreementVersions).values({
                id: crypto.randomUUID(),
                agreementId: active.agreementId,
                versionNumber: 2,
                paymentMethod: 'CARD',
                amountMinor: 2000,
                currency: 'ARS',
                cycle: 'monthly',
                graceDays: 7,
                changeKind: 'DECREASE',
                status: 'APPLYING',
                createdBy: active.userId
            });
            return active;
        });

        await expect(
            issueAgreementLink({
                actor: actorOf(staffId),
                agreementId: fixture.agreementId,
                now: NOW,
                siteUrl: SITE_URL
            })
        ).rejects.toMatchObject({ reason: 'AGREEMENT_VERSION_NOT_OFFERED' });
    });

    it('refuses once the version stopped being OFFERED', async () => {
        const { agreementId, versionId, staffId } = await seedOffered();
        await getServiceTestDb()
            .update(agreementVersions)
            .set({ status: 'WITHDRAWN', closedAt: NOW })
            .where(eq(agreementVersions.id, versionId));

        await expect(
            issueAgreementLink({
                actor: actorOf(staffId),
                agreementId,
                now: NOW,
                siteUrl: SITE_URL
            })
        ).rejects.toMatchObject({ reason: 'AGREEMENT_VERSION_NOT_OFFERED' });
    });

    it('serializes two concurrent issues: both succeed and exactly one link stays open', async () => {
        const { agreementId, versionId, staffId } = await seedOffered();

        const [a, b] = await Promise.all([
            issueAgreementLink({
                actor: actorOf(staffId),
                agreementId,
                now: NOW,
                siteUrl: SITE_URL
            }),
            issueAgreementLink({
                actor: actorOf(staffId),
                agreementId,
                now: NOW,
                siteUrl: SITE_URL
            })
        ]);

        expect(a.url).not.toBe(b.url);
        const rows = await linkRowsOf(versionId);
        expect(rows).toHaveLength(2);
        expect(rows.filter((row) => row.revokedAt === null)).toHaveLength(1);
        expect(rows.filter((row) => row.revokeReason === 'REGENERATED')).toHaveLength(1);
    });

    it('staff revoke revokes every non-revoked link, open and consumed, with STAFF_REVOKED', async () => {
        const { agreementId, versionId, userId, payerId, staffId } = await seedOffered();
        const openId = await seedLink({ versionId, customerUserId: userId, staffId });
        await seedLink({ versionId, customerUserId: userId, staffId, consumed: true, payerId });

        const result = await revokeAgreementLinksByStaff({
            actor: actorOf(staffId),
            agreementId,
            now: NOW
        });

        expect(result.revoked).toBe(2);
        const rows = await linkRowsOf(versionId);
        expect(rows).toHaveLength(2);
        expect(rows.every((row) => row.revokeReason === 'STAFF_REVOKED')).toBe(true);
        expect(rows.some((row) => row.id === openId)).toBe(true);
    });
});

describe('issueAgreementLink guards (HOS-3351)', () => {
    it('falls back to es for an unsupported locale, and reads the account locale otherwise', async () => {
        const { agreementId, userId, staffId } = await seedOffered();
        await getServiceTestDb()
            .update(users)
            .set({ settings: { languageWeb: 'pt' } as never })
            .where(eq(users.id, userId));
        const issue = (locale?: string) =>
            issueAgreementLink({
                actor: actorOf(staffId),
                agreementId,
                locale,
                now: NOW,
                siteUrl: SITE_URL
            });

        expect((await issue('fr')).locale).toBe('es');
        expect((await issue()).locale).toBe('pt');
    });

    it('the customer of the agreement neither issues nor revokes its links as staff', async () => {
        const { agreementId, versionId, userId, staffId } = await seedOffered();
        const own = { actor: actorOf(userId), agreementId, now: NOW };
        const refused = { code: 'FORBIDDEN', reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' };
        await expect(issueAgreementLink({ ...own, siteUrl: SITE_URL })).rejects.toMatchObject(
            refused
        );
        expect(await linkRowsOf(versionId)).toEqual([]);
        await issueAgreementLink({ ...own, actor: actorOf(staffId), siteUrl: SITE_URL });
        await expect(revokeAgreementLinksByStaff(own)).rejects.toMatchObject(refused);
        expect((await linkRowsOf(versionId)).map((row) => row.revokedAt)).toEqual([null]);
    });

    it('refuses an agreement that does not exist', async () => {
        const { staffId } = await seedOffered();

        await expect(
            issueAgreementLink({
                actor: actorOf(staffId),
                agreementId: crypto.randomUUID(),
                now: NOW,
                siteUrl: SITE_URL
            })
        ).rejects.toMatchObject({ reason: 'AGREEMENT_VERSION_NOT_OFFERED' });
    });

    it.each([
        'agreement',
        'version'
    ] as const)('waits for a withdraw that holds the %s lock, then issues nothing', async (held) => {
        const { agreementId, versionId, staffId } = await seedOffered();
        let issued: Promise<unknown> = Promise.resolve();

        await getServiceTestDb().transaction(async (tx) => {
            if (held === 'agreement')
                await tx
                    .select()
                    .from(agreements)
                    .where(eq(agreements.id, agreementId))
                    .for('update');
            else
                await tx
                    .select()
                    .from(agreementVersions)
                    .where(eq(agreementVersions.id, versionId))
                    .for('update');
            issued = issueAgreementLink({
                actor: actorOf(staffId),
                agreementId,
                now: NOW,
                siteUrl: SITE_URL
            }).catch((error: unknown) => error);
            await new Promise((resolve) => setTimeout(resolve, 400));
            await tx
                .update(agreementVersions)
                .set({ status: 'WITHDRAWN', closedAt: NOW })
                .where(eq(agreementVersions.id, versionId));
        });

        expect(await issued).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_VERSION_NOT_OFFERED'
        });
        expect(await linkRowsOf(versionId)).toEqual([]);
    });
});

describe('revoking agreement links (HOS-3351, AC-4.7, AC-4.15, AC-4.16)', () => {
    it.each([
        'ACTIVE',
        'PENDING',
        'ABANDONED'
    ] as const)('staff revoke with nothing to revoke writes nothing and never refuses (payer %s)', async (state) => {
        const staffId = crypto.randomUUID();
        const fixture = await getServiceTestDb().transaction(async (tx) => {
            await tx
                .insert(users)
                .values({ id: staffId, slug: staffId, email: `${staffId}@example.test` });
            return seedAgreement({ tx, state });
        });
        const revoke = () =>
            revokeAgreementLinksByStaff({
                actor: actorOf(staffId),
                agreementId: fixture.agreementId,
                now: NOW
            });

        expect(await revoke()).toEqual({ revoked: 0 });
        expect(await revoke()).toEqual({ revoked: 0 });
        expect(await linkRowsOf(fixture.versionId)).toEqual([]);
    });

    it('closes open links with the reason and consumed ones with consumedAs', async () => {
        const { versionId, userId, payerId, staffId } = await seedOffered();
        const openId = await seedLink({ versionId, customerUserId: userId, staffId });
        const consumedId = await seedLink({
            versionId,
            customerUserId: userId,
            staffId,
            consumed: true,
            payerId
        });

        const revoked = await getServiceTestDb().transaction((tx) =>
            revokeAgreementLinks({
                tx,
                versionId,
                reason: 'VERSION_CLOSED',
                consumedAs: 'ACTIVATED',
                now: NOW
            })
        );

        expect(revoked).toBe(2);
        const reasons = new Map(
            (await linkRowsOf(versionId)).map((row) => [row.id, row.revokeReason])
        );
        expect(reasons.get(openId)).toBe('VERSION_CLOSED');
        expect(reasons.get(consumedId)).toBe('ACTIVATED');
    });

    it('gives consumed links the same reason when no consumedAs is passed', async () => {
        const { versionId, userId, payerId, staffId } = await seedOffered();
        await seedLink({ versionId, customerUserId: userId, staffId, consumed: true, payerId });

        await getServiceTestDb().transaction((tx) =>
            revokeAgreementLinks({ tx, versionId, reason: 'VERSION_CLOSED', now: NOW })
        );

        expect((await linkRowsOf(versionId))[0]).toMatchObject({
            revokedAt: NOW,
            revokeReason: 'VERSION_CLOSED'
        });
    });

    it('touches neither links already revoked nor links of another version', async () => {
        const mine = await seedOffered();
        const other = await seedOffered();
        const seedBoth = async (target: typeof mine) => {
            const base = {
                versionId: target.versionId,
                customerUserId: target.userId,
                staffId: target.staffId
            };
            await seedLink(base);
            await seedLink({ ...base, consumed: true, payerId: target.payerId });
        };
        const revokeMine = (now: Date) =>
            revokeAgreementLinksByStaff({
                actor: actorOf(mine.staffId),
                agreementId: mine.agreementId,
                now
            });
        await seedBoth(mine);
        await seedBoth(other);
        await revokeMine(NOW);
        const before = await linkRowsOf(mine.versionId);

        const again = await revokeMine(new Date(NOW.getTime() + DAY_MS));

        expect(again).toEqual({ revoked: 0 });
        expect(await linkRowsOf(mine.versionId)).toEqual(before);
        expect((await linkRowsOf(other.versionId)).map((row) => row.revokedAt)).toEqual([
            null,
            null
        ]);
    });
});
