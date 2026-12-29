import { eq, getDb, inArray, whatsappLinkReviewRequests, whatsappLinks } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { expect, it } from 'vitest';
import { cleanupSettleExternalRows, seedUser } from '../billing-refund/settle-external-fixtures';
import { setupPendingQueueApi } from './queue-test-helpers';

const api = setupPendingQueueApi([PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE]);
const key = 'whatsappLinkReviews';

it('ignores revoked target links without superseding their requests', async () => {
    const db = getDb();
    const path = 'whatsapp-assistant/link-reviews?status=PENDING';
    const baseline = await api.total(path);
    const userId = await seedUser('pending-whatsapp-holder');
    const phone = `+54911${Date.now().toString().slice(-8)}`;
    const links = await db
        .insert(whatsappLinks)
        .values([
            { userId, phoneE164: phone },
            {
                userId,
                phoneE164: `${phone.slice(0, -1)}${(Number(phone.slice(-1)) + 1) % 10}`,
                revokedAt: new Date()
            }
        ])
        .returning();
    const oldest = new Date('1900-01-02T00:00:00Z');
    const rows = await db
        .insert(whatsappLinkReviewRequests)
        .values(
            links.map((link) => ({
                phoneE164: link.phoneE164,
                targetLinkId: link.id,
                requestedAt: link.revokedAt ? new Date('1900-01-01T00:00:00Z') : oldest
            }))
        )
        .returning();
    const own = inArray(
        whatsappLinkReviewRequests.id,
        rows.map(({ id }) => id)
    );
    try {
        expect(await api.read()).toContainEqual({
            key,
            status: 'ok',
            count: baseline + 1,
            oldestAt: oldest.toISOString()
        });
        expect(await db.select().from(whatsappLinkReviewRequests).where(own)).toEqual(
            expect.arrayContaining(rows)
        );
        expect(await api.total(path)).toBe(baseline + 1);
        const stale = rows.find((row) => row.requestedAt < oldest);
        if (!stale) throw new Error('Expected a stale request');
        const [after] = await db
            .select()
            .from(whatsappLinkReviewRequests)
            .where(eq(whatsappLinkReviewRequests.id, stale.id));
        expect(after?.status).toBe('SUPERSEDED');
    } finally {
        await db.delete(whatsappLinkReviewRequests).where(own);
        await db.delete(whatsappLinks).where(
            inArray(
                whatsappLinks.id,
                links.map(({ id }) => id)
            )
        );
        await cleanupSettleExternalRows();
    }
});

it('omits the queue without review permission', async () => {
    expect((await api.read([])).map((queue) => queue.key)).not.toContain(key);
});
