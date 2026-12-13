/**
 * Integration tests for the WhatsApp link, link-code and pending-action models
 * (HOS-2185 T-016, spec 6.4 and 6.6, AC-5, AC-8). Rows are committed (the
 * single-use claims are atomic conditional updates) and deleted in `afterEach`.
 */
import { createHash } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { WhatsappLinkModel } from '../../src/models/whatsapp/whatsapp-link.model.ts';
import { WhatsappLinkCodeModel } from '../../src/models/whatsapp/whatsapp-link-code.model.ts';
import { WhatsappLinkConflictError } from '../../src/models/whatsapp/whatsapp-model-support.ts';
import { WhatsappPendingActionModel } from '../../src/models/whatsapp/whatsapp-pending-action.model.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { whatsappLinks } from '../../src/schemas/whatsapp/whatsapp-link.dbschema.ts';
import { whatsappLinkCodes } from '../../src/schemas/whatsapp/whatsapp-link-code.dbschema.ts';
import { whatsappPendingActions } from '../../src/schemas/whatsapp/whatsapp-pending-action.dbschema.ts';
import { closeTestPool, getTestDb, testData } from './helpers.ts';

const links = new WhatsappLinkModel();
const codes = new WhatsappLinkCodeModel();
const actions = new WhatsappPendingActionModel();
const createdUserIds: string[] = [];

const NOW = new Date('2026-12-05T12:00:00.000Z');
const IN_15_MIN = new Date(NOW.getTime() + 15 * 60_000);
const IN_10_MIN = new Date(NOW.getTime() + 10 * 60_000);

/** Creates a user and tracks it for cleanup (cascades the dependent rows). */
async function seedUser() {
    const user = testData.user();
    await getTestDb().insert(users).values(user);
    createdUserIds.push(user.id);
    return user;
}

/** Unique E.164-looking phone. */
function phone(): string {
    return `+549${Math.floor(1_000_000_000 + Math.random() * 8_999_999_999)}`;
}

/** sha256 hex of a code, as the service layer stores it. */
function hash(code: string): string {
    return createHash('sha256').update(code).digest('hex');
}

/** Walks the `cause` chain (drizzle wraps the driver error) to the SQLSTATE. */
function sqlstateInChain(error: unknown): string | undefined {
    let current: unknown = error;
    for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth++) {
        const { code, cause } = current as { code?: unknown; cause?: unknown };
        if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
        current = cause;
    }
    return undefined;
}

beforeAll(() => {
    setDb(getTestDb());
});

afterEach(async () => {
    if (createdUserIds.length > 0) {
        const db = getTestDb();
        await db.delete(whatsappLinks).where(inArray(whatsappLinks.userId, createdUserIds));
        await db.delete(whatsappLinkCodes).where(inArray(whatsappLinkCodes.userId, createdUserIds));
        await db
            .delete(whatsappPendingActions)
            .where(inArray(whatsappPendingActions.userId, createdUserIds));
        await db.delete(users).where(inArray(users.id, createdUserIds));
        createdUserIds.length = 0;
    }
});

afterAll(async () => {
    await closeTestPool();
});

describe('WhatsappLinkModel (AC-5)', () => {
    it('creates an active link findable by user and by phone', async () => {
        // Arrange
        const user = await seedUser();
        const phoneE164 = phone();

        // Act
        const link = await links.createActive({ userId: user.id, phoneE164 });

        // Assert
        expect(link.revokedAt).toBeNull();
        expect((await links.findActiveByUser({ userId: user.id }))?.id).toBe(link.id);
        expect((await links.findActiveByPhone({ phoneE164 }))?.id).toBe(link.id);
    });

    it('returns null when nothing is linked', async () => {
        expect(await links.findActiveByPhone({ phoneE164: phone() })).toBeNull();
        expect(await links.findActiveByUser({ userId: crypto.randomUUID() })).toBeNull();
    });

    it('rejects a second active link for the same user with LINK_CONFLICT and SQLSTATE in cause', async () => {
        // Arrange
        const user = await seedUser();
        await links.createActive({ userId: user.id, phoneE164: phone() });

        // Act
        const error = await links
            .createActive({ userId: user.id, phoneE164: phone() })
            .catch((e: unknown) => e);

        // Assert
        expect(error).toBeInstanceOf(WhatsappLinkConflictError);
        const conflict = error as WhatsappLinkConflictError;
        expect(conflict.code).toBe('LINK_CONFLICT');
        expect(conflict.conflictsOn).toBe('user');
        expect(sqlstateInChain(conflict)).toBe('23505');
    });

    it('rejects a second active link for the same phone with LINK_CONFLICT', async () => {
        // Arrange
        const first = await seedUser();
        const second = await seedUser();
        const phoneE164 = phone();
        await links.createActive({ userId: first.id, phoneE164 });

        // Act
        const error = await links
            .createActive({ userId: second.id, phoneE164 })
            .catch((e: unknown) => e);

        // Assert
        expect(error).toBeInstanceOf(WhatsappLinkConflictError);
        expect((error as WhatsappLinkConflictError).conflictsOn).toBe('phone');
    });

    it('revokes the active link, keeps the row, and allows linking again', async () => {
        // Arrange
        const user = await seedUser();
        const phoneE164 = phone();
        const first = await links.createActive({ userId: user.id, phoneE164 });

        // Act
        const revoked = await links.revoke({ userId: user.id, now: NOW });
        const relinked = await links.createActive({ userId: user.id, phoneE164 });

        // Assert
        expect(revoked?.id).toBe(first.id);
        expect(revoked?.revokedAt?.toISOString()).toBe(NOW.toISOString());
        expect(relinked.id).not.toBe(first.id);
        expect((await links.findActiveByUser({ userId: user.id }))?.id).toBe(relinked.id);
    });

    it('revoke returns null when there is no active link', async () => {
        const user = await seedUser();
        expect(await links.revoke({ userId: user.id, now: NOW })).toBeNull();
    });
});

describe('WhatsappLinkCodeModel (AC-5)', () => {
    it('consumes a valid code once and returns the user id', async () => {
        // Arrange
        const user = await seedUser();
        const codeHash = hash(`HOS-${crypto.randomUUID()}`);
        await codes.create({ userId: user.id, codeHash, expiresAt: IN_15_MIN });

        // Act
        const first = await codes.consumeByHash({ codeHash, now: NOW });
        const second = await codes.consumeByHash({ codeHash, now: NOW });

        // Assert
        expect(first).toBe(user.id);
        expect(second).toBeNull();
    });

    it('returns null for an expired code', async () => {
        // Arrange
        const user = await seedUser();
        const codeHash = hash(`HOS-${crypto.randomUUID()}`);
        await codes.create({ userId: user.id, codeHash, expiresAt: IN_15_MIN });

        // Act
        const result = await codes.consumeByHash({
            codeHash,
            now: new Date(IN_15_MIN.getTime() + 1)
        });

        // Assert
        expect(result).toBeNull();
    });

    it('returns null for an unknown code', async () => {
        expect(await codes.consumeByHash({ codeHash: hash('nope'), now: NOW })).toBeNull();
    });

    it('lets exactly one of several concurrent consumers win', async () => {
        // Arrange
        const user = await seedUser();
        const codeHash = hash(`HOS-${crypto.randomUUID()}`);
        await codes.create({ userId: user.id, codeHash, expiresAt: IN_15_MIN });

        // Act
        const results = await Promise.all(
            Array.from({ length: 5 }, () => codes.consumeByHash({ codeHash, now: NOW }))
        );

        // Assert
        expect(results.filter((r) => r !== null)).toHaveLength(1);
    });

    it('invalidatePendingForUser kills unused codes of that user only', async () => {
        // Arrange
        const user = await seedUser();
        const other = await seedUser();
        const mine = hash(`HOS-${crypto.randomUUID()}`);
        const theirs = hash(`HOS-${crypto.randomUUID()}`);
        await codes.create({ userId: user.id, codeHash: mine, expiresAt: IN_15_MIN });
        await codes.create({ userId: other.id, codeHash: theirs, expiresAt: IN_15_MIN });

        // Act
        const count = await codes.invalidatePendingForUser({ userId: user.id, now: NOW });

        // Assert
        expect(count).toBe(1);
        expect(await codes.consumeByHash({ codeHash: mine, now: NOW })).toBeNull();
        expect(await codes.consumeByHash({ codeHash: theirs, now: NOW })).toBe(other.id);
    });
    describe('deleteStale', () => {
        const DAY = 86_400_000;
        const CUTOFF = new Date(NOW.getTime() - DAY);

        /** Whether a code row still exists. */
        async function exists(codeHash: string): Promise<boolean> {
            const rows = await getTestDb()
                .select({ id: whatsappLinkCodes.id })
                .from(whatsappLinkCodes)
                .where(eq(whatsappLinkCodes.codeHash, codeHash));
            return rows.length > 0;
        }

        it('deletes codes used or expired before the cutoff and keeps the rest, links untouched', async () => {
            // Arrange
            const user = await seedUser();
            const oldExpired = hash(`HOS-${crypto.randomUUID()}`);
            const oldUsed = hash(`HOS-${crypto.randomUUID()}`);
            const recentExpired = hash(`HOS-${crypto.randomUUID()}`);
            const live = hash(`HOS-${crypto.randomUUID()}`);
            const past = (ms: number) => new Date(NOW.getTime() - ms);
            await codes.create({
                userId: user.id,
                codeHash: oldExpired,
                expiresAt: past(2 * DAY)
            });
            await codes.create({ userId: user.id, codeHash: oldUsed, expiresAt: IN_15_MIN });
            await getTestDb()
                .update(whatsappLinkCodes)
                .set({ usedAt: past(2 * DAY) })
                .where(eq(whatsappLinkCodes.codeHash, oldUsed));
            await codes.create({
                userId: user.id,
                codeHash: recentExpired,
                expiresAt: past(DAY / 2)
            });
            await codes.create({ userId: user.id, codeHash: live, expiresAt: IN_15_MIN });
            await links.createActive({ userId: user.id, phoneE164: phone() });

            // Act
            const deleted = await codes.deleteStale({ cutoff: CUTOFF });

            // Assert
            expect(deleted).toBeGreaterThanOrEqual(2);
            expect(await exists(oldExpired)).toBe(false);
            expect(await exists(oldUsed)).toBe(false);
            expect(await exists(recentExpired)).toBe(true);
            expect(await exists(live)).toBe(true);
            expect(await links.findActiveByUser({ userId: user.id })).not.toBeNull();
        });
    });
});

describe('WhatsappPendingActionModel (AC-8)', () => {
    /** Creates a pending action for a user. */
    async function seedAction(userId: string, expiresAt = IN_10_MIN) {
        return actions.create({
            userId,
            toolName: 'reply_inquiry',
            input: { inquiryId: 'abc', text: 'hola' },
            previewText: "Se va a enviar: 'hola'",
            expiresAt
        });
    }

    it('creates an unresolved action', async () => {
        // Arrange
        const user = await seedUser();

        // Act
        const action = await seedAction(user.id);

        // Assert
        expect(action.resolvedAt).toBeNull();
        expect(action.resolution).toBeNull();
        expect(action.input).toEqual({ inquiryId: 'abc', text: 'hola' });
    });

    it('resolveOnce returns the row the first time and null the second', async () => {
        // Arrange
        const user = await seedUser();
        const action = await seedAction(user.id);

        // Act
        const first = await actions.resolveOnce({
            id: action.id,
            userId: user.id,
            resolution: 'sent',
            now: NOW
        });
        const second = await actions.resolveOnce({
            id: action.id,
            userId: user.id,
            resolution: 'cancelled',
            now: NOW
        });

        // Assert
        expect(first?.resolution).toBe('sent');
        expect(first?.input).toEqual({ inquiryId: 'abc', text: 'hola' });
        expect(second).toBeNull();
    });

    it('resolveOnce returns null for an expired action', async () => {
        // Arrange
        const user = await seedUser();
        const action = await seedAction(user.id);

        // Act
        const result = await actions.resolveOnce({
            id: action.id,
            userId: user.id,
            resolution: 'sent',
            now: new Date(IN_10_MIN.getTime() + 1)
        });

        // Assert
        expect(result).toBeNull();
    });

    it('resolveOnce returns null for a different user', async () => {
        // Arrange
        const user = await seedUser();
        const intruder = await seedUser();
        const action = await seedAction(user.id);

        // Act
        const result = await actions.resolveOnce({
            id: action.id,
            userId: intruder.id,
            resolution: 'sent',
            now: NOW
        });

        // Assert
        expect(result).toBeNull();
    });

    it('lets exactly one of several concurrent resolutions win', async () => {
        // Arrange
        const user = await seedUser();
        const action = await seedAction(user.id);

        // Act
        const results = await Promise.all(
            Array.from({ length: 5 }, () =>
                actions.resolveOnce({
                    id: action.id,
                    userId: user.id,
                    resolution: 'sent',
                    now: NOW
                })
            )
        );

        // Assert
        expect(results.filter((r) => r !== null)).toHaveLength(1);
    });

    it('deleteOlderThan deletes rows created before the cutoff', async () => {
        // Arrange
        const user = await seedUser();
        await seedAction(user.id);

        // Act
        const none = await actions.deleteOlderThan({ cutoff: new Date(0) });
        const deleted = await actions.deleteOlderThan({ cutoff: new Date(Date.now() + 60_000) });

        // Assert
        expect(none).toBe(0);
        expect(deleted).toBeGreaterThanOrEqual(1);
    });

    it('deleteStale deletes actions resolved or expired before the cutoff and keeps the rest', async () => {
        // Arrange
        const DAY = 86_400_000;
        const cutoff = new Date(NOW.getTime() - DAY);
        const user = await seedUser();
        const oldExpired = await seedAction(user.id, new Date(NOW.getTime() - 2 * DAY));
        const oldResolved = await seedAction(user.id, IN_10_MIN);
        await getTestDb()
            .update(whatsappPendingActions)
            .set({ resolvedAt: new Date(NOW.getTime() - 2 * DAY), resolution: 'sent' })
            .where(eq(whatsappPendingActions.id, oldResolved.id));
        const recentExpired = await seedAction(user.id, new Date(NOW.getTime() - DAY / 2));
        const live = await seedAction(user.id, IN_10_MIN);

        // Act
        const deleted = await actions.deleteStale({ cutoff });

        // Assert
        expect(deleted).toBeGreaterThanOrEqual(2);
        const remaining = await getTestDb()
            .select({ id: whatsappPendingActions.id })
            .from(whatsappPendingActions)
            .where(eq(whatsappPendingActions.userId, user.id));
        const ids = remaining.map((r) => r.id).sort();
        expect(ids).toEqual([recentExpired.id, live.id].sort());
        expect(ids).not.toContain(oldExpired.id);
    });
});
