/**
 * Integration test of `WhatsappPendingActionModel.expireLiveBySubject`
 * (HOS-2926): a newer `reply_review` preview expires the earlier live actions of
 * the same user, tool and review, so a tap on the old Enviar cannot be claimed.
 * Real rows, deleted with their user in `afterEach` (pending actions cascade).
 */
import { inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { WhatsappPendingActionModel } from '../../src/models/whatsapp/whatsapp-pending-action.model.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { closeTestPool, getTestDb, testData } from './helpers.ts';

const model = new WhatsappPendingActionModel();
const createdUserIds: string[] = [];
const REVIEW = 'e1111111-1111-4111-8111-111111111111';
const OTHER_REVIEW = 'e2222222-2222-4222-8222-222222222222';

beforeAll(() => {
    setDb(getTestDb());
});

afterEach(async () => {
    if (createdUserIds.length > 0) {
        await getTestDb().delete(users).where(inArray(users.id, createdUserIds));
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

const create = (input: {
    userId: string;
    toolName?: string;
    reviewId?: string;
    text: string;
    now: Date;
}) =>
    model.create({
        userId: input.userId,
        toolName: input.toolName ?? 'reply_review',
        input: { vertical: 'accommodation', reviewId: input.reviewId ?? REVIEW, text: input.text },
        previewText: input.text,
        confirmationToken: 'tok',
        expiresAt: new Date(input.now.getTime() + 10 * 60_000)
    });

describe('WhatsappPendingActionModel.expireLiveBySubject (HOS-2926)', () => {
    it('expires only the live actions of the same user, tool and review', async () => {
        // Arrange
        const now = new Date();
        const userId = await seedUser();
        const otherUserId = await seedUser();
        const a = await create({ userId, text: 'A', now });
        const otherReview = await create({ userId, text: 'X', reviewId: OTHER_REVIEW, now });
        const otherTool = await create({ userId, text: 'Y', toolName: 'reply_inquiry', now });
        const otherUser = await create({ userId: otherUserId, text: 'Z', now });

        // Act
        const expired = await model.expireLiveBySubject({
            userId,
            toolName: 'reply_review',
            subjectKey: 'reviewId',
            subjectValue: REVIEW,
            now
        });
        const b = await create({ userId, text: 'B', now });
        const later = new Date(now.getTime() + 1_000);
        const claim = (id: string, owner = userId) =>
            model.resolveOnce({ id, userId: owner, resolution: 'sent', now: later });

        // Assert
        expect(expired).toBe(1);
        expect(await claim(a.id)).toBeNull();
        expect((await claim(b.id))?.input).toMatchObject({ text: 'B' });
        expect(await claim(otherReview.id)).not.toBeNull();
        expect(await claim(otherTool.id)).not.toBeNull();
        expect(await claim(otherUser.id, otherUserId)).not.toBeNull();
    });
});
