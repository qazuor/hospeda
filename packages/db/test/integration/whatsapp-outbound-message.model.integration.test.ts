/**
 * Integration tests for the WhatsApp outbound message model (HOS-2185 T-015,
 * spec 6.3). They COMMIT real rows because the claim and concurrency claims
 * cannot be proved inside a rolled-back transaction, so every row is deleted in
 * `afterEach`. The inbound model has its own file
 * (`whatsapp-inbound-message.model.integration.test.ts`).
 */
import { eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { WhatsappOutboundMessageModel } from '../../src/models/whatsapp/whatsapp-outbound-message.model.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { whatsappOutboundMessages } from '../../src/schemas/whatsapp/whatsapp-outbound-message.dbschema.ts';
import { closeTestPool, getTestDb, testData } from './helpers.ts';

const outbound = new WhatsappOutboundMessageModel();
const createdOutboundIds: string[] = [];
const createdUserIds: string[] = [];

/** Creates a user and tracks it for cleanup. */
async function seedUser() {
    const user = testData.user();
    await getTestDb().insert(users).values(user);
    createdUserIds.push(user.id);
    return user;
}

beforeAll(() => {
    setDb(getTestDb());
});

afterEach(async () => {
    const db = getTestDb();
    if (createdOutboundIds.length > 0) {
        await db
            .delete(whatsappOutboundMessages)
            .where(inArray(whatsappOutboundMessages.id, createdOutboundIds));
        createdOutboundIds.length = 0;
    }
    if (createdUserIds.length > 0) {
        await db.delete(users).where(inArray(users.id, createdUserIds));
        createdUserIds.length = 0;
    }
});

afterAll(async () => {
    await closeTestPool();
});

describe('WhatsappOutboundMessageModel', () => {
    /** Creates an outbound row and tracks it for cleanup. */
    async function seedOutbound(
        overrides: Partial<Parameters<WhatsappOutboundMessageModel['create']>[0]> = {}
    ) {
        const row = await outbound.create({
            toPhone: '5493442000000',
            kind: 'reply',
            ...overrides
        });
        createdOutboundIds.push(row.id);
        return row;
    }

    it('creates a queued service message', async () => {
        // Act
        const row = await seedOutbound();

        // Assert
        expect(row.status).toBe('queued');
        expect(row.category).toBe('service');
        expect(row.wamid).toBeNull();
    });

    it('setSent stores the wamid and moves a queued row to sent', async () => {
        // Arrange
        const row = await seedOutbound();
        const wamid = `wamid.${crypto.randomUUID()}`;

        // Act
        const ok = await outbound.setSent({ id: row.id, wamid });

        // Assert
        expect(ok).toBe(true);
        const [after] = await getTestDb()
            .select()
            .from(whatsappOutboundMessages)
            .where(eq(whatsappOutboundMessages.id, row.id));
        expect(after?.status).toBe('sent');
        expect(after?.wamid).toBe(wamid);
    });

    it('updateStatusByWamid applies a status callback', async () => {
        // Arrange
        const row = await seedOutbound();
        const wamid = `wamid.${crypto.randomUUID()}`;
        await outbound.setSent({ id: row.id, wamid });

        // Act
        const updated = await outbound.updateStatusByWamid({ wamid, status: 'delivered' });

        // Assert
        expect(updated?.status).toBe('delivered');
    });

    it('updateStatusByWamid ignores an out-of-order callback that would regress the status', async () => {
        // Arrange
        const row = await seedOutbound();
        const wamid = `wamid.${crypto.randomUUID()}`;
        await outbound.setSent({ id: row.id, wamid });
        await outbound.updateStatusByWamid({ wamid, status: 'read' });

        // Act
        const regressed = await outbound.updateStatusByWamid({ wamid, status: 'delivered' });

        // Assert
        expect(regressed).toBeNull();
    });

    it('updateStatusByWamid returns null for an unknown wamid', async () => {
        // Act
        const result = await outbound.updateStatusByWamid({
            wamid: 'wamid.unknown',
            status: 'read'
        });

        // Assert
        expect(result).toBeNull();
    });

    it('countByKindInRange counts a kind for one user inside a half-open range, excluding failed sends', async () => {
        // Arrange
        const user = await seedUser();
        const other = await seedUser();
        await seedOutbound({ userId: user.id, kind: 'quota_warning_80' });
        const failed = await seedOutbound({ userId: user.id, kind: 'quota_warning_80' });
        await getTestDb()
            .update(whatsappOutboundMessages)
            .set({ status: 'failed' })
            .where(eq(whatsappOutboundMessages.id, failed.id));
        await seedOutbound({ userId: user.id, kind: 'quota_cut_off' });
        await seedOutbound({ userId: other.id, kind: 'quota_warning_80' });
        const from = new Date(Date.now() - 60_000);
        const to = new Date(Date.now() + 60_000);

        // Act
        const inRange = await outbound.countByKindInRange({
            userId: user.id,
            kind: 'quota_warning_80',
            from,
            to
        });
        const outOfRange = await outbound.countByKindInRange({
            userId: user.id,
            kind: 'quota_warning_80',
            from: new Date(0),
            to: new Date(1000)
        });

        // Assert
        expect(inRange).toBe(1);
        expect(outOfRange).toBe(0);
    });

    it('HOS-2783: countByKindInRange with a quotaKey counts only the notices of that quota-term set', async () => {
        // Arrange
        const user = await seedUser();
        const trialKey = 'trial:accommodation@2026-11-10T03:00:00.000Z';
        const monthKey = 'monthly@2026-12-01T03:00:00.000Z';
        const stored = await seedOutbound({
            userId: user.id,
            kind: 'quota_cut_off',
            quotaKey: trialKey
        });
        await seedOutbound({ userId: user.id, kind: 'quota_cut_off' });
        const range = { from: new Date(Date.now() - 60_000), to: new Date(Date.now() + 60_000) };

        // Act
        const sameSet = await outbound.countByKindInRange({
            userId: user.id,
            kind: 'quota_cut_off',
            quotaKey: trialKey,
            ...range
        });
        const otherSet = await outbound.countByKindInRange({
            userId: user.id,
            kind: 'quota_cut_off',
            quotaKey: monthKey,
            ...range
        });
        const anySet = await outbound.countByKindInRange({
            userId: user.id,
            kind: 'quota_cut_off',
            ...range
        });

        // Assert
        expect(stored.quotaKey).toBe(trialKey);
        expect(sameSet).toBe(1);
        expect(otherSet).toBe(0);
        expect(anySet).toBe(2);
    });

    it('countDeliveredByUser counts only delivered and read messages per user inside a half-open range', async () => {
        // Arrange
        const user = await seedUser();
        const other = await seedUser();
        const setStatus = async (id: string, status: 'sent' | 'delivered' | 'read' | 'failed') => {
            await getTestDb()
                .update(whatsappOutboundMessages)
                .set({ status })
                .where(eq(whatsappOutboundMessages.id, id));
        };
        await setStatus((await seedOutbound({ userId: user.id })).id, 'delivered');
        await setStatus((await seedOutbound({ userId: user.id })).id, 'read');
        await setStatus((await seedOutbound({ userId: user.id })).id, 'sent');
        await setStatus((await seedOutbound({ userId: user.id })).id, 'failed');
        await seedOutbound({ userId: user.id }); // stays queued
        await setStatus((await seedOutbound({ userId: other.id })).id, 'delivered');
        await setStatus((await seedOutbound({ userId: null })).id, 'delivered');
        const from = new Date(Date.now() - 60_000);
        const to = new Date(Date.now() + 60_000);

        // Act
        const inRange = await outbound.countDeliveredByUser({ from, to });
        const outOfRange = await outbound.countDeliveredByUser({
            from: new Date(0),
            to: new Date(1000)
        });

        // Assert
        const byUser = new Map(inRange.map((r) => [r.userId, r.delivered]));
        expect(byUser.get(user.id)).toBe(2);
        expect(byUser.get(other.id)).toBe(1);
        expect(inRange.every((r) => r.userId !== null)).toBe(true);
        expect(outOfRange.find((r) => r.userId === user.id)).toBeUndefined();
    });

    it('countDeliveredTotal counts delivered and read messages of every user, and of none, inside a half-open range', async () => {
        // Arrange: the table is shared, so the assertion is a delta over a unique range
        const user = await seedUser();
        const other = await seedUser();
        const setStatus = async (id: string, status: 'sent' | 'delivered' | 'read' | 'failed') => {
            await getTestDb()
                .update(whatsappOutboundMessages)
                .set({ status })
                .where(eq(whatsappOutboundMessages.id, id));
        };
        const from = new Date(Date.now() - 60_000);
        const to = new Date(Date.now() + 60_000);
        const before = await outbound.countDeliveredTotal({ from, to });
        await setStatus((await seedOutbound({ userId: user.id })).id, 'delivered');
        await setStatus((await seedOutbound({ userId: user.id })).id, 'read');
        await setStatus((await seedOutbound({ userId: other.id })).id, 'delivered');
        await setStatus((await seedOutbound({ userId: null })).id, 'delivered'); // unlinked number
        await setStatus((await seedOutbound({ userId: user.id })).id, 'sent');
        await setStatus((await seedOutbound({ userId: user.id })).id, 'failed');
        await seedOutbound({ userId: user.id }); // stays queued

        // Act
        const after = await outbound.countDeliveredTotal({ from, to });
        const outOfRange = await outbound.countDeliveredTotal({
            from: new Date(0),
            to: new Date(1000)
        });

        // Assert
        expect(after - before).toBe(4);
        expect(outOfRange).toBe(0);
    });

    it('deleteOlderThan deletes rows created before the cutoff', async () => {
        // Arrange
        const row = await seedOutbound();

        // Act
        const deleted = await outbound.deleteOlderThan({ cutoff: new Date(Date.now() + 60_000) });

        // Assert
        expect(deleted).toBeGreaterThanOrEqual(1);
        const rows = await getTestDb()
            .select()
            .from(whatsappOutboundMessages)
            .where(eq(whatsappOutboundMessages.id, row.id));
        expect(rows).toHaveLength(0);
    });
});
