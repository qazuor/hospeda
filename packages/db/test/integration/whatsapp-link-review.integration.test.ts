/**
 * Integration tests for the HOS-2939 model surface: the link review request
 * model, `WhatsappLinkModel.revokeById` and the USER kind of `revoke`,
 * `WhatsappLinkCodeModel.findPendingByHash` (read-only, D-6) and
 * `WhatsappInboundMessageModel.findLatestByPhone`. Rows are committed and
 * deleted in `afterEach`.
 */
import { createHash } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { WhatsappInboundMessageModel } from '../../src/models/whatsapp/whatsapp-inbound-message.model.ts';
import { WhatsappLinkModel } from '../../src/models/whatsapp/whatsapp-link.model.ts';
import { WhatsappLinkCodeModel } from '../../src/models/whatsapp/whatsapp-link-code.model.ts';
import { WhatsappLinkReviewRequestModel } from '../../src/models/whatsapp/whatsapp-link-review-request.model.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { whatsappInboundMessages } from '../../src/schemas/whatsapp/whatsapp-inbound-message.dbschema.ts';
import { whatsappLinks } from '../../src/schemas/whatsapp/whatsapp-link.dbschema.ts';
import { whatsappLinkCodes } from '../../src/schemas/whatsapp/whatsapp-link-code.dbschema.ts';
import { whatsappLinkReviewRequests } from '../../src/schemas/whatsapp/whatsapp-link-review-request.dbschema.ts';
import { closeTestPool, getTestDb, testData } from './helpers.ts';

const links = new WhatsappLinkModel();
const codes = new WhatsappLinkCodeModel();
const inbound = new WhatsappInboundMessageModel();
const reviews = new WhatsappLinkReviewRequestModel();
const createdUserIds: string[] = [];
const usedPhones: string[] = [];

const NOW = new Date('2026-12-09T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

async function seedUser() {
    const user = testData.user();
    await getTestDb().insert(users).values(user);
    createdUserIds.push(user.id);
    return user;
}

function phone(): string {
    const value = `+549${Math.floor(1_000_000_000 + Math.random() * 8_999_999_999)}`;
    usedPhones.push(value);
    return value;
}

const hash = (code: string): string => createHash('sha256').update(code).digest('hex');

beforeAll(() => {
    setDb(getTestDb());
});

afterEach(async () => {
    const db = getTestDb();
    if (usedPhones.length > 0) {
        await db
            .delete(whatsappLinkReviewRequests)
            .where(inArray(whatsappLinkReviewRequests.phoneE164, usedPhones));
        await db
            .delete(whatsappInboundMessages)
            .where(inArray(whatsappInboundMessages.fromPhone, usedPhones));
        usedPhones.length = 0;
    }
    if (createdUserIds.length > 0) {
        await db.delete(whatsappLinks).where(inArray(whatsappLinks.userId, createdUserIds));
        await db.delete(whatsappLinkCodes).where(inArray(whatsappLinkCodes.userId, createdUserIds));
        await db.delete(users).where(inArray(users.id, createdUserIds));
        createdUserIds.length = 0;
    }
});

afterAll(async () => {
    await closeTestPool();
});

describe('WhatsappLinkModel revocation audit (HOS-2939)', () => {
    it('revokeById writes ADMIN kind, who and why, and frees the phone', async () => {
        // Arrange
        const owner = await seedUser();
        const admin = await seedUser();
        const phoneE164 = phone();
        const link = await links.createActive({ userId: owner.id, phoneE164 });

        // Act
        const revoked = await links.revokeById({
            linkId: link.id,
            revokedBy: admin.id,
            reason: 'Recycled number, confirmed',
            now: NOW
        });

        // Assert
        expect(revoked).toMatchObject({
            id: link.id,
            revokedBy: admin.id,
            revokedReason: 'Recycled number, confirmed',
            revokedKind: 'ADMIN'
        });
        expect(revoked?.revokedAt?.toISOString()).toBe(NOW.toISOString());
        expect(await links.findActiveByPhone({ phoneE164 })).toBeNull();
    });

    it('revokeById returns null and changes nothing on an already revoked link', async () => {
        // Arrange
        const owner = await seedUser();
        const admin = await seedUser();
        const link = await links.createActive({ userId: owner.id, phoneE164: phone() });
        await links.revoke({ userId: owner.id, now: NOW, revokedBy: owner.id });

        // Act
        const second = await links.revokeById({
            linkId: link.id,
            revokedBy: admin.id,
            reason: 'Too late for this one',
            now: new Date(NOW.getTime() + 1000)
        });

        // Assert
        expect(second).toBeNull();
        const [row] = await getTestDb()
            .select()
            .from(whatsappLinks)
            .where(eq(whatsappLinks.id, link.id));
        expect(row).toMatchObject({
            revokedKind: 'USER',
            revokedBy: owner.id,
            revokedReason: null
        });
    });

    it('revoke without revokedBy keeps the audit columns NULL (legacy callers)', async () => {
        const owner = await seedUser();
        await links.createActive({ userId: owner.id, phoneE164: phone() });
        const revoked = await links.revoke({ userId: owner.id, now: NOW });
        expect(revoked).toMatchObject({ revokedKind: null, revokedBy: null });
    });
});

describe('WhatsappLinkCodeModel.findPendingByHash (HOS-2939 D-6)', () => {
    it('returns the owner of a pending code WITHOUT consuming it', async () => {
        // Arrange
        const user = await seedUser();
        const codeHash = hash(`HOS-${crypto.randomUUID()}`);
        await codes.create({
            userId: user.id,
            codeHash,
            expiresAt: new Date(NOW.getTime() + 60_000)
        });

        // Act
        const peeked = await codes.findPendingByHash({ codeHash, now: NOW });
        const consumed = await codes.consumeByHash({ codeHash, now: NOW });

        // Assert
        expect(peeked).toBe(user.id);
        expect(consumed).toBe(user.id);
    });

    it('returns null for an expired or used code', async () => {
        const user = await seedUser();
        const codeHash = hash(`HOS-${crypto.randomUUID()}`);
        await codes.create({
            userId: user.id,
            codeHash,
            expiresAt: new Date(NOW.getTime() + 60_000)
        });
        expect(
            await codes.findPendingByHash({ codeHash, now: new Date(NOW.getTime() + 60_001) })
        ).toBeNull();
        await codes.consumeByHash({ codeHash, now: NOW });
        expect(await codes.findPendingByHash({ codeHash, now: NOW })).toBeNull();
    });
});

describe('WhatsappInboundMessageModel.findLatestByPhone (HOS-2939 D-5)', () => {
    it('returns the most recently received row of the number', async () => {
        // Arrange
        const phoneE164 = phone();
        for (const [i, offset] of [3, 1, 2].entries()) {
            await inbound.insertIfNew({
                wamid: `wamid.hos2939.${crypto.randomUUID()}.${i}`,
                fromPhone: phoneE164,
                type: 'text',
                body: 'hola',
                receivedAt: new Date(NOW.getTime() - offset * 60_000)
            });
        }

        // Act
        const latest = await inbound.findLatestByPhone({ phoneE164 });

        // Assert
        expect(latest?.receivedAt.toISOString()).toBe(
            new Date(NOW.getTime() - 60_000).toISOString()
        );
        expect(await inbound.findLatestByPhone({ phoneE164: phone() })).toBeNull();
    });
});

describe('WhatsappLinkReviewRequestModel (HOS-2939)', () => {
    it('creates one PENDING request per number; a second open one is absorbed (AC-23)', async () => {
        // Arrange
        const phoneE164 = phone();
        const base = {
            phoneE164,
            requestedInboundId: null,
            requesterUserId: null,
            targetLinkId: null
        };

        // Act
        const first = await reviews.createPending({ ...base, now: NOW });
        const second = await reviews.createPending({ ...base, now: NOW });

        // Assert
        expect(first?.status).toBe('PENDING');
        expect(second).toBeNull();
        expect((await reviews.findPendingByPhone({ phoneE164 }))?.id).toBe(first?.id);
    });

    it('counts requests in the window, resolved ones included', async () => {
        // Arrange
        const admin = await seedUser();
        const phoneE164 = phone();
        const base = {
            phoneE164,
            requestedInboundId: null,
            requesterUserId: null,
            targetLinkId: null
        };
        const old = await reviews.createPending({
            ...base,
            now: new Date(NOW.getTime() - 40 * DAY)
        });
        await reviews.resolve({
            id: old?.id ?? '',
            status: 'REJECTED',
            resolvedBy: admin.id,
            reason: 'Not convincing enough',
            now: new Date(NOW.getTime() - 39 * DAY)
        });
        const recent = await reviews.createPending({
            ...base,
            now: new Date(NOW.getTime() - 5 * DAY)
        });
        await reviews.resolve({
            id: recent?.id ?? '',
            status: 'REJECTED',
            resolvedBy: admin.id,
            reason: 'Still not convincing',
            now: new Date(NOW.getTime() - 4 * DAY)
        });

        // Act
        const total = await reviews.countRequestedSince({
            phoneE164,
            since: new Date(NOW.getTime() - 30 * DAY)
        });
        const lastRejected = await reviews.findLastRejectedSince({
            phoneE164,
            since: new Date(NOW.getTime() - 7 * DAY)
        });

        // Assert
        expect(total).toBe(1);
        expect(lastRejected?.id).toBe(recent?.id);
    });

    it('resolve closes a PENDING request once; the second call is a no-op', async () => {
        // Arrange
        const admin = await seedUser();
        const phoneE164 = phone();
        const created = await reviews.createPending({
            phoneE164,
            requestedInboundId: null,
            requesterUserId: null,
            targetLinkId: null,
            now: NOW
        });
        const id = created?.id ?? '';

        // Act
        const first = await reviews.resolve({
            id,
            status: 'REVOKED',
            resolvedBy: admin.id,
            reason: 'Recycled number',
            now: NOW
        });
        const second = await reviews.resolve({
            id,
            status: 'REJECTED',
            resolvedBy: admin.id,
            reason: 'Changed my mind',
            now: NOW
        });

        // Assert
        expect(first).toMatchObject({ status: 'REVOKED', resolvedBy: admin.id });
        expect(second).toBeNull();
    });

    it('rejects a REVOKED row without a reason at the database (CHECK)', async () => {
        const created = await reviews.createPending({
            phoneE164: phone(),
            requestedInboundId: null,
            requesterUserId: null,
            targetLinkId: null,
            now: NOW
        });
        await expect(
            reviews.resolve({
                id: created?.id ?? '',
                status: 'REVOKED',
                resolvedBy: null,
                reason: null,
                now: NOW
            })
        ).rejects.toThrow();
    });

    it('supersedes the open request of a number and leaves it out of the unnotified list', async () => {
        // Arrange
        const phoneE164 = phone();
        await reviews.createPending({
            phoneE164,
            requestedInboundId: null,
            requesterUserId: null,
            targetLinkId: null,
            now: NOW
        });

        // Act
        const superseded = await reviews.supersedePendingForPhone({ phoneE164, now: NOW });

        // Assert
        expect(superseded?.status).toBe('SUPERSEDED');
        expect(await reviews.findPendingByPhone({ phoneE164 })).toBeNull();
        expect(await reviews.findUnnotifiedResolvedByPhone({ phoneE164 })).toBeNull();
    });

    it('supersedeStale persists SUPERSEDED where the target link is no longer active, so the PENDING filter matches the display', async () => {
        // Arrange: three numbers, three requests.
        const [kept, unlinked, relinked, newOwner] = [
            await seedUser(),
            await seedUser(),
            await seedUser(),
            await seedUser()
        ];
        const [pKept, pUnlinked, pRelinked] = [phone(), phone(), phone()];
        const keptLink = await links.createActive({ userId: kept.id, phoneE164: pKept });
        const unlinkedLink = await links.createActive({
            userId: unlinked.id,
            phoneE164: pUnlinked
        });
        const oldLink = await links.createActive({ userId: relinked.id, phoneE164: pRelinked });
        const open = (phoneE164: string, targetLinkId: string) =>
            reviews.createPending({
                phoneE164,
                requestedInboundId: null,
                requesterUserId: null,
                targetLinkId,
                now: NOW
            });
        const rKept = await open(pKept, keptLink.id);
        const rUnlinked = await open(pUnlinked, unlinkedLink.id);
        const rRelinked = await open(pRelinked, oldLink.id);
        await links.revoke({ userId: unlinked.id, now: NOW });
        await links.revoke({ userId: relinked.id, now: NOW });
        await links.createActive({ userId: newOwner.id, phoneE164: pRelinked });

        // Act
        const superseded = await reviews.supersedeStale({ now: NOW });

        // Assert
        expect(superseded).toBeGreaterThanOrEqual(2);
        const statusOf = async (id: string | undefined) =>
            (
                await getTestDb()
                    .select({ status: whatsappLinkReviewRequests.status })
                    .from(whatsappLinkReviewRequests)
                    .where(eq(whatsappLinkReviewRequests.id, id ?? ''))
            )[0]?.status;
        expect(await statusOf(rKept?.id)).toBe('PENDING');
        expect(await statusOf(rUnlinked?.id)).toBe('SUPERSEDED');
        expect(await statusOf(rRelinked?.id)).toBe('SUPERSEDED');
        const pending = await reviews.list({ status: 'PENDING', page: 1, pageSize: 100 });
        const ids = pending.items.map((item) => item.request.id);
        expect(ids).toContain(rKept?.id);
        expect(ids).not.toContain(rUnlinked?.id);
        expect(ids).not.toContain(rRelinked?.id);
    });

    it('supersedeStale with an id touches only that request', async () => {
        const phoneA = phone();
        const phoneB = phone();
        const a = await reviews.createPending({
            phoneE164: phoneA,
            requestedInboundId: null,
            requesterUserId: null,
            targetLinkId: null,
            now: NOW
        });
        const b = await reviews.createPending({
            phoneE164: phoneB,
            requestedInboundId: null,
            requesterUserId: null,
            targetLinkId: null,
            now: NOW
        });
        expect(await reviews.supersedeStale({ now: NOW, id: a?.id })).toBe(1);
        expect((await reviews.findPendingByPhone({ phoneE164: phoneB }))?.id).toBe(b?.id);
    });

    it('lists a resolved, unnotified request until it is marked notified once', async () => {
        // Arrange
        const admin = await seedUser();
        const phoneE164 = phone();
        const created = await reviews.createPending({
            phoneE164,
            requestedInboundId: null,
            requesterUserId: null,
            targetLinkId: null,
            now: NOW
        });
        await reviews.resolve({
            id: created?.id ?? '',
            status: 'REVOKED',
            resolvedBy: admin.id,
            reason: 'Recycled number',
            now: NOW
        });

        // Act
        const unnotified = await reviews.findUnnotifiedResolvedByPhone({ phoneE164 });
        const firstMark = await reviews.markRequesterNotified({ id: created?.id ?? '', now: NOW });
        const secondMark = await reviews.markRequesterNotified({ id: created?.id ?? '', now: NOW });

        // Assert
        expect(unnotified?.id).toBe(created?.id);
        expect(firstMark).toBe(true);
        expect(secondMark).toBe(false);
        expect(await reviews.findUnnotifiedResolvedByPhone({ phoneE164 })).toBeNull();
    });

    it('list and findDetail expose the CURRENT active link and its account', async () => {
        // Arrange
        const owner = await seedUser();
        const requester = await seedUser();
        const phoneE164 = phone();
        const link = await links.createActive({ userId: owner.id, phoneE164 });
        const created = await reviews.createPending({
            phoneE164,
            requestedInboundId: null,
            requesterUserId: requester.id,
            targetLinkId: link.id,
            now: NOW
        });

        // Act
        const listed = await reviews.list({ status: 'PENDING', page: 1, pageSize: 100 });
        const detail = await reviews.findDetail({ id: created?.id ?? '' });

        // Assert
        const row = listed.items.find((item) => item.request.id === created?.id);
        expect(row?.activeLinkLinkedAt?.toISOString()).toBe(link.linkedAt.toISOString());
        expect(listed.total).toBeGreaterThanOrEqual(1);
        expect(detail?.activeLink?.id).toBe(link.id);
        expect(detail?.activeLinkAccount?.id).toBe(owner.id);
        expect(detail?.requesterAccount?.id).toBe(requester.id);
        expect(await reviews.findDetail({ id: crypto.randomUUID() })).toBeNull();
    });
});
