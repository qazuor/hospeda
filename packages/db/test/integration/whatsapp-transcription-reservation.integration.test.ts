/**
 * Integration tests for the daily transcription slots of WhatsApp voice notes
 * (HOS-2923 review: the cap must be atomic). They COMMIT real rows (the
 * advisory lock needs separate transactions), so every user and inbound row
 * created here is deleted in `afterEach`.
 */
import { eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import {
    countTranscriptionReservations,
    reserveTranscription
} from '../../src/models/whatsapp/whatsapp-transcription-reservation.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { whatsappInboundMessages } from '../../src/schemas/whatsapp/whatsapp-inbound-message.dbschema.ts';
import { closeTestPool, getTestDb, testData } from './helpers.ts';

const createdUserIds: string[] = [];
const createdInboundIds: string[] = [];

const FROM = new Date('2026-12-09T03:00:00.000Z');
const TO = new Date('2026-12-10T03:00:00.000Z');
const NOW = new Date('2026-12-09T15:00:00.000Z');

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
    if (createdUserIds.length > 0) {
        await db.delete(users).where(inArray(users.id, createdUserIds));
        createdUserIds.length = 0;
    }
});

afterAll(async () => {
    await closeTestPool();
});

async function seedUser(): Promise<string> {
    const user = testData.user();
    await getTestDb().insert(users).values(user);
    createdUserIds.push(user.id);
    return user.id;
}

/** One audio row of the user, optionally already holding a slot at `reservedAt`. */
async function seedAudio(input: {
    readonly userId: string | null;
    readonly reservedAt?: Date;
}): Promise<string> {
    const [row] = await getTestDb()
        .insert(whatsappInboundMessages)
        .values({
            wamid: `wamid.${crypto.randomUUID()}`,
            fromPhone: '+5493442000000',
            userId: input.userId,
            type: 'audio',
            mediaId: 'media-1',
            receivedAt: NOW,
            transcriptionReservedAt: input.reservedAt ?? null
        })
        .returning({ id: whatsappInboundMessages.id });
    if (!row) throw new Error('inbound not created');
    createdInboundIds.push(row.id);
    return row.id;
}

const reserve = (input: { readonly id: string; readonly userId: string; readonly limit: number }) =>
    reserveTranscription({ ...input, from: FROM, to: TO, now: NOW });

describe('HOS-2923 — reserveTranscription', () => {
    it('gives exactly one slot to N parallel notes at cap - 1', async () => {
        // Arrange: limit 3, two slots already taken today, five notes at once.
        const userId = await seedUser();
        await seedAudio({ userId, reservedAt: new Date('2026-12-09T10:00:00.000Z') });
        await seedAudio({ userId, reservedAt: new Date('2026-12-09T11:00:00.000Z') });
        const notes = await Promise.all(Array.from({ length: 5 }, () => seedAudio({ userId })));

        // Act
        const results = await Promise.all(notes.map((id) => reserve({ id, userId, limit: 3 })));

        // Assert
        expect(results.filter(Boolean)).toHaveLength(1);
        expect(await countTranscriptionReservations({ userId, from: FROM, to: TO })).toBe(3);
    });

    it('refuses at the cap and counts only this user, this window', async () => {
        // Arrange
        const userId = await seedUser();
        const otherUserId = await seedUser();
        await seedAudio({ userId, reservedAt: new Date('2026-12-09T03:00:00.000Z') });
        await seedAudio({ userId, reservedAt: new Date('2026-12-09T02:59:59.000Z') }); // yesterday
        await seedAudio({ userId, reservedAt: TO }); // tomorrow
        await seedAudio({ userId: otherUserId, reservedAt: NOW });
        const first = await seedAudio({ userId });
        const second = await seedAudio({ userId });

        // Act
        const granted = await reserve({ id: first, userId, limit: 2 });
        const refused = await reserve({ id: second, userId, limit: 2 });

        // Assert
        expect(granted).toBe(true);
        expect(refused).toBe(false);
        const [row] = await getTestDb()
            .select({ at: whatsappInboundMessages.transcriptionReservedAt })
            .from(whatsappInboundMessages)
            .where(eq(whatsappInboundMessages.id, second));
        expect(row?.at).toBeNull();
    });

    it('lets a row that already holds a slot through again (retry), without a new slot', async () => {
        // Arrange
        const userId = await seedUser();
        const id = await seedAudio({ userId });
        expect(await reserve({ id, userId, limit: 1 })).toBe(true);

        // Act
        const retry = await reserve({ id, userId, limit: 1 });

        // Assert
        expect(retry).toBe(true);
        expect(await countTranscriptionReservations({ userId, from: FROM, to: TO })).toBe(1);
    });

    it('gives no slot with a limit of 0', async () => {
        // Arrange
        const userId = await seedUser();
        const id = await seedAudio({ userId });

        // Act / Assert
        expect(await reserve({ id, userId, limit: 0 })).toBe(false);
    });

    it('reserves and counts rows whose user_id is NULL (real inbound shape)', async () => {
        // Arrange: the processor never stamps user_id; limit 2, three notes.
        const userId = await seedUser();
        const [a, b, c] = await Promise.all([
            seedAudio({ userId: null }),
            seedAudio({ userId: null }),
            seedAudio({ userId: null })
        ]);

        // Act
        const first = await reserve({ id: a as string, userId, limit: 2 });
        const second = await reserve({ id: b as string, userId, limit: 2 });
        const third = await reserve({ id: c as string, userId, limit: 2 });

        // Assert
        expect([first, second, third]).toEqual([true, true, false]);
        expect(await countTranscriptionReservations({ userId, from: FROM, to: TO })).toBe(2);
        expect(await reserve({ id: a as string, userId, limit: 2 })).toBe(true); // retry
    });

    it("never takes a slot on another user's row", async () => {
        // Arrange
        const userId = await seedUser();
        const otherUserId = await seedUser();
        const id = await seedAudio({ userId: otherUserId });

        // Act / Assert
        expect(await reserve({ id, userId, limit: 5 })).toBe(false);
    });
});
