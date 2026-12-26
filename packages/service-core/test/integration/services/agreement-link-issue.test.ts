/**
 * HOS-3351 (AC-4.1, AC-4.3, AC-4.7, AC-4.9, AC-4.11, AC-4.16, AC-4.19) — the
 * agreement link service: it stores only the SHA-256 of the token, revokes with
 * `REGENERATED` / `STAFF_REVOKED` and serializes two concurrent issues on the
 * agreement -> version locks.
 */

import { createHash } from 'node:crypto';
import { agreementLinks, agreementVersions, eq, platformSettings, users } from '@repo/db';
import { AGREEMENT_DEFAULTS, PermissionEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import {
    issueAgreementLink,
    revokeAgreementLinksByStaff
} from '../../../src/services/billing/agreement/agreement-link.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';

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
        const { agreementId, versionId, staffId } = await seedOffered();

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
