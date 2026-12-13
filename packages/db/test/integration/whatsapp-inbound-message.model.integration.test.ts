/**
 * Integration tests for the WhatsApp inbound message model (HOS-2185 T-015,
 * spec 6.3; the outbound model has its own file). They COMMIT real rows because
 * the atomicity and concurrency claims (AC-3, R-6) cannot be proved inside a
 * rolled-back transaction, so every row is deleted in `afterEach`.
 */
import { eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { WhatsappInboundMessageModel } from '../../src/models/whatsapp/whatsapp-inbound-message.model.ts';
import { whatsappInboundMessages } from '../../src/schemas/whatsapp/whatsapp-inbound-message.dbschema.ts';
import { closeTestPool, getTestDb } from './helpers.ts';

const inbound = new WhatsappInboundMessageModel();
const createdInboundIds: string[] = [];

const NOW = new Date('2026-12-05T12:00:00.000Z');

/** Inserts an inbound message with a unique wamid and tracks it for cleanup. */
async function seedInbound(
    overrides: Partial<Parameters<WhatsappInboundMessageModel['insertIfNew']>[0]> = {}
) {
    const result = await inbound.insertIfNew({
        wamid: `wamid.${crypto.randomUUID()}`,
        fromPhone: '5493442000000',
        type: 'text',
        body: 'hola',
        receivedAt: NOW,
        ...overrides
    });
    if (result.row) createdInboundIds.push(result.row.id);
    return result;
}

beforeAll(() => {
    setDb(getTestDb());
});

afterEach(async () => {
    const db = getTestDb();
    if (createdInboundIds.length > 0) {
        await db
            .delete(whatsappInboundMessages)
            .where(inArray(whatsappInboundMessages.id, createdInboundIds));
        createdInboundIds.length = 0;
    }
});

afterAll(async () => {
    await closeTestPool();
});

describe('WhatsappInboundMessageModel', () => {
    describe('insertIfNew (AC-3)', () => {
        it('inserts a new wamid once and reports it as inserted', async () => {
            // Act
            const result = await seedInbound();

            // Assert
            expect(result.inserted).toBe(true);
            expect(result.row?.status).toBe('pending');
            expect(result.row?.attempts).toBe(0);
        });

        it('treats a duplicate wamid as a no-op, leaving exactly one row', async () => {
            // Arrange
            const wamid = `wamid.${crypto.randomUUID()}`;
            await seedInbound({ wamid });

            // Act
            const second = await inbound.insertIfNew({
                wamid,
                fromPhone: '5493442000000',
                type: 'text',
                body: 'changed',
                receivedAt: NOW
            });

            // Assert
            expect(second.inserted).toBe(false);
            expect(second.row).toBeNull();
            const rows = await getTestDb()
                .select()
                .from(whatsappInboundMessages)
                .where(eq(whatsappInboundMessages.wamid, wamid));
            expect(rows).toHaveLength(1);
            expect(rows[0]?.body).toBe('hola');
        });

        it('leaves exactly one row when the same wamid is inserted concurrently', async () => {
            // Arrange
            const wamid = `wamid.${crypto.randomUUID()}`;
            const input = {
                wamid,
                fromPhone: '5493442000000',
                type: 'text' as const,
                body: 'hola',
                receivedAt: NOW
            };

            // Act
            const results = await Promise.all(
                Array.from({ length: 4 }, () => inbound.insertIfNew(input))
            );
            for (const r of results) if (r.row) createdInboundIds.push(r.row.id);

            // Assert
            expect(results.filter((r) => r.inserted)).toHaveLength(1);
        });

        it('stores an audio message with its media id and no body (HOS-2923 AC-1)', async () => {
            // Act
            const result = await seedInbound({ type: 'audio', body: null, mediaId: 'media-1' });

            // Assert
            expect(result.row?.type).toBe('audio');
            expect(result.row?.mediaId).toBe('media-1');
            expect(result.row?.body).toBeNull();
        });
    });

    describe('setTranscript (HOS-2923)', () => {
        it('writes the transcript into the body of an audio row', async () => {
            // Arrange
            const { row } = await seedInbound({ type: 'audio', body: null, mediaId: 'media-2' });

            // Act
            const updated = await inbound.setTranscript({
                id: row?.id ?? '',
                text: '¿cuántas consultas tengo?'
            });

            // Assert
            expect(updated).toBe(true);
            const rows = await getTestDb()
                .select()
                .from(whatsappInboundMessages)
                .where(eq(whatsappInboundMessages.id, row?.id ?? ''));
            expect(rows[0]?.body).toBe('¿cuántas consultas tengo?');
        });

        it('never overwrites the body of a text row', async () => {
            // Arrange
            const { row } = await seedInbound({ type: 'text', body: 'hola' });

            // Act
            const updated = await inbound.setTranscript({ id: row?.id ?? '', text: 'otro' });

            // Assert
            expect(updated).toBe(false);
            const rows = await getTestDb()
                .select()
                .from(whatsappInboundMessages)
                .where(eq(whatsappInboundMessages.id, row?.id ?? ''));
            expect(rows[0]?.body).toBe('hola');
        });
    });

    describe('claimForProcessing (R-6)', () => {
        it('moves a pending row to processing, increments attempts and sets the lease', async () => {
            // Arrange
            const { row } = await seedInbound();

            // Act
            const claimed = await inbound.claimForProcessing({
                id: row!.id,
                leaseMs: 120_000,
                now: NOW
            });

            // Assert
            expect(claimed?.status).toBe('processing');
            expect(claimed?.attempts).toBe(1);
            expect(claimed?.leaseUntil?.toISOString()).toBe('2026-12-05T12:02:00.000Z');
        });

        it('lets exactly one of several concurrent claims win', async () => {
            // Arrange
            const { row } = await seedInbound();

            // Act
            const results = await Promise.all(
                Array.from({ length: 5 }, () =>
                    inbound.claimForProcessing({ id: row!.id, leaseMs: 120_000, now: NOW })
                )
            );

            // Assert
            expect(results.filter((r) => r !== null)).toHaveLength(1);
        });

        it('returns null while the lease is live', async () => {
            // Arrange
            const { row } = await seedInbound();
            await inbound.claimForProcessing({ id: row!.id, leaseMs: 120_000, now: NOW });

            // Act
            const again = await inbound.claimForProcessing({
                id: row!.id,
                leaseMs: 120_000,
                now: new Date(NOW.getTime() + 60_000)
            });

            // Assert
            expect(again).toBeNull();
        });

        it('reclaims an expired lease and increments attempts again', async () => {
            // Arrange
            const { row } = await seedInbound();
            await inbound.claimForProcessing({ id: row!.id, leaseMs: 120_000, now: NOW });

            // Act
            const again = await inbound.claimForProcessing({
                id: row!.id,
                leaseMs: 120_000,
                now: new Date(NOW.getTime() + 120_001)
            });

            // Assert
            expect(again?.attempts).toBe(2);
            expect(again?.status).toBe('processing');
        });

        it('never claims a terminal row', async () => {
            // Arrange
            const { row } = await seedInbound();
            await inbound.claimForProcessing({ id: row!.id, leaseMs: 1_000, now: NOW });
            await inbound.markDone({ id: row!.id, now: NOW });

            // Act
            const again = await inbound.claimForProcessing({
                id: row!.id,
                leaseMs: 1_000,
                now: new Date(NOW.getTime() + 999_999)
            });

            // Assert
            expect(again).toBeNull();
        });
    });

    describe('terminal transitions', () => {
        it('markDone moves a processing row to done and clears the lease', async () => {
            // Arrange
            const { row } = await seedInbound();
            await inbound.claimForProcessing({ id: row!.id, leaseMs: 1_000, now: NOW });

            // Act
            const ok = await inbound.markDone({ id: row!.id, now: NOW });

            // Assert
            expect(ok).toBe(true);
            const [after] = await getTestDb()
                .select()
                .from(whatsappInboundMessages)
                .where(eq(whatsappInboundMessages.id, row!.id));
            expect(after?.status).toBe('done');
            expect(after?.leaseUntil).toBeNull();
        });

        it('markDone returns false for a row that is not processing', async () => {
            // Arrange
            const { row } = await seedInbound();

            // Act
            const ok = await inbound.markDone({ id: row!.id, now: NOW });

            // Assert
            expect(ok).toBe(false);
        });

        it('markFailed ends a pending or processing row as failed', async () => {
            // Arrange
            const { row } = await seedInbound();

            // Act
            const ok = await inbound.markFailed({ id: row!.id, now: NOW });

            // Assert
            expect(ok).toBe(true);
            expect(await inbound.markFailed({ id: row!.id, now: NOW })).toBe(false);
        });

        it('markIgnored ends a pending row as ignored', async () => {
            // Arrange
            const { row } = await seedInbound({ type: 'other', body: null });

            // Act
            const ok = await inbound.markIgnored({ id: row!.id, now: NOW });

            // Assert
            expect(ok).toBe(true);
            const [after] = await getTestDb()
                .select()
                .from(whatsappInboundMessages)
                .where(eq(whatsappInboundMessages.id, row!.id));
            expect(after?.status).toBe('ignored');
        });
    });

    describe('findRecoverable and findExhausted', () => {
        it('returns pending rows and expired leases under the attempt cap, not live leases', async () => {
            // Arrange
            const pending = (await seedInbound()).row!;
            const expired = (await seedInbound()).row!;
            const live = (await seedInbound()).row!;
            const done = (await seedInbound()).row!;
            await inbound.claimForProcessing({ id: expired.id, leaseMs: 1_000, now: NOW });
            await inbound.claimForProcessing({
                id: live.id,
                leaseMs: 600_000,
                now: new Date(NOW.getTime() + 10_000)
            });
            await inbound.claimForProcessing({ id: done.id, leaseMs: 1_000, now: NOW });
            await inbound.markDone({ id: done.id, now: NOW });
            const ours = new Set([pending.id, expired.id, live.id, done.id]);

            // Act
            const rows = await inbound.findRecoverable({
                now: new Date(NOW.getTime() + 60_000),
                maxAttempts: 3,
                limit: 100
            });

            // Assert
            const ids = rows.map((r) => r.id).filter((id) => ours.has(id));
            expect(new Set(ids)).toEqual(new Set([pending.id, expired.id]));
        });

        it('excludes rows at the attempt cap from findRecoverable and reports them in findExhausted', async () => {
            // Arrange
            const { row } = await seedInbound();
            await inbound.claimForProcessing({ id: row!.id, leaseMs: 1_000, now: NOW });
            const later = new Date(NOW.getTime() + 5_000);

            // Act
            const recoverable = await inbound.findRecoverable({
                now: later,
                maxAttempts: 1,
                limit: 100
            });
            const exhausted = await inbound.findExhausted({
                now: later,
                maxAttempts: 1,
                limit: 100
            });

            // Assert
            expect(recoverable.map((r) => r.id)).not.toContain(row!.id);
            expect(exhausted.map((r) => r.id)).toContain(row!.id);
        });

        it('honours the limit', async () => {
            // Arrange
            await seedInbound();
            await seedInbound();

            // Act
            const rows = await inbound.findRecoverable({ now: NOW, maxAttempts: 3, limit: 1 });

            // Assert
            expect(rows).toHaveLength(1);
        });
    });

    describe('deleteOlderThan', () => {
        it('deletes rows created before the cutoff and returns the count', async () => {
            // Arrange
            const { row } = await seedInbound();

            // Act
            const none = await inbound.deleteOlderThan({ cutoff: new Date(0) });
            const deleted = await inbound.deleteOlderThan({
                cutoff: new Date(Date.now() + 60_000)
            });

            // Assert
            expect(none).toBe(0);
            expect(deleted).toBeGreaterThanOrEqual(1);
            const rows = await getTestDb()
                .select()
                .from(whatsappInboundMessages)
                .where(eq(whatsappInboundMessages.id, row!.id));
            expect(rows).toHaveLength(0);
        });
    });
});
