/**
 * Integration tests for `whatsapp_quota_consumption` and its model (HOS-2783
 * spec 6.6: AC-9, AC-18, AC-19, AC-21). They COMMIT real rows (the advisory lock
 * needs separate transactions), so every user and `ai_usage` row created here is
 * deleted in `afterEach`.
 */
import { inArray, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import {
    WHATSAPP_ASSISTANT_USAGE_FEATURE,
    WhatsappQuotaConsumptionModel
} from '../../src/models/whatsapp/whatsapp-quota-consumption.model.ts';
import { aiUsage } from '../../src/schemas/ai/ai_usage.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { whatsappInboundMessages } from '../../src/schemas/whatsapp/whatsapp-inbound-message.dbschema.ts';
import { whatsappQuotaConsumptions } from '../../src/schemas/whatsapp/whatsapp-quota-consumption.dbschema.ts';
import { closeTestPool, getTestDb, getTestPool, testData } from './helpers.ts';

const model = new WhatsappQuotaConsumptionModel();
const createdUserIds: string[] = [];
const createdUsageIds: string[] = [];
const createdInboundIds: string[] = [];

const TRIAL_FROM = new Date('2026-11-10T03:00:00.000Z');
const TRIAL_TO = new Date('2026-12-10T03:00:00.000Z');
const MONTH_FROM = new Date('2026-12-01T03:00:00.000Z');
const MONTH_TO = new Date('2027-01-01T03:00:00.000Z');

beforeAll(() => {
    setDb(getTestDb());
});

afterEach(async () => {
    const db = getTestDb();
    if (createdUsageIds.length > 0) {
        await db.delete(aiUsage).where(inArray(aiUsage.id, createdUsageIds));
        createdUsageIds.length = 0;
    }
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

/** One WhatsApp interaction: its `ai_usage` row and its inbound message. */
async function seedInteraction(input: {
    readonly userId: string;
    readonly at: Date;
    readonly status?: string;
}): Promise<{ readonly aiUsageId: string; readonly inboundMessageId: string }> {
    const db = getTestDb();
    const [usage] = await db
        .insert(aiUsage)
        .values({
            userId: input.userId,
            feature: WHATSAPP_ASSISTANT_USAGE_FEATURE,
            provider: 'whatsapp',
            model: 'whatsapp-assistant',
            tokensIn: 0,
            tokensOut: 0,
            costEstimateMicroUsd: 0,
            latencyMs: 0,
            status: input.status ?? 'success',
            createdAt: input.at
        })
        .returning({ id: aiUsage.id });
    const [inbound] = await db
        .insert(whatsappInboundMessages)
        .values({
            wamid: `wamid.${crypto.randomUUID()}`,
            fromPhone: '+5493442000000',
            userId: input.userId,
            type: 'text',
            body: 'hola',
            receivedAt: input.at
        })
        .returning({ id: whatsappInboundMessages.id });
    if (!usage || !inbound) throw new Error('interaction not created');
    createdUsageIds.push(usage.id);
    createdInboundIds.push(inbound.id);
    return { aiUsageId: usage.id, inboundMessageId: inbound.id };
}

async function attributeTrial(input: {
    readonly userId: string;
    readonly interaction: { readonly aiUsageId: string; readonly inboundMessageId: string };
    readonly at: Date;
}): Promise<boolean> {
    return model.insertAttribution({
        userId: input.userId,
        ...input.interaction,
        termKind: 'trial',
        vertical: 'accommodation',
        windowStart: TRIAL_FROM,
        windowEnd: TRIAL_TO,
        createdAt: input.at
    });
}

describe('HOS-2783 AC-9 — the term/vertical CHECK', () => {
    it('rejects a trial row without vertical and a monthly row with one', async () => {
        // Arrange
        const userId = await seedUser();
        const a = await seedInteraction({ userId, at: new Date('2026-12-02T12:00:00Z') });
        const b = await seedInteraction({ userId, at: new Date('2026-12-02T13:00:00Z') });
        const insert = (values: {
            interaction: typeof a;
            termKind: 'trial' | 'monthly';
            vertical: string | null;
        }) =>
            getTestPool().query(
                'INSERT INTO whatsapp_quota_consumption (user_id, ai_usage_id, inbound_message_id, term_kind, vertical, window_start, window_end) VALUES ($1, $2, $3, $4, $5, $6, $7)',
                [
                    userId,
                    values.interaction.aiUsageId,
                    values.interaction.inboundMessageId,
                    values.termKind,
                    values.vertical,
                    TRIAL_FROM,
                    TRIAL_TO
                ]
            );

        // Act + Assert
        await expect(
            insert({ interaction: a, termKind: 'trial', vertical: null })
        ).rejects.toMatchObject({ code: '23514' });
        await expect(
            insert({ interaction: b, termKind: 'monthly', vertical: 'accommodation' })
        ).rejects.toMatchObject({ code: '23514' });
    });
});

describe('HOS-2783 — counts per term', () => {
    it('AC-18: an ai_usage row without attribution counts as monthly and in no trial', async () => {
        // Arrange
        const userId = await seedUser();
        await seedInteraction({ userId, at: new Date('2026-12-03T12:00:00Z') });
        await seedInteraction({ userId, at: new Date('2026-12-04T12:00:00Z'), status: 'error' });

        // Act
        const monthly = await model.countMonthlyAttributed({
            userId,
            from: MONTH_FROM,
            to: MONTH_TO
        });
        const trial = await model.countTrialAttributed({
            userId,
            vertical: 'accommodation',
            from: TRIAL_FROM,
            to: TRIAL_TO
        });

        // Assert: the failed call does not count; the legacy row is monthly only
        expect(monthly).toBe(1);
        expect(trial).toBe(0);
    });

    it('a trial attribution is subtracted from the monthly count and counted in its trial window', async () => {
        // Arrange
        const userId = await seedUser();
        const at = new Date('2026-12-05T12:00:00Z');
        const interaction = await seedInteraction({ userId, at });
        await seedInteraction({ userId, at: new Date('2026-12-06T12:00:00Z') });
        await attributeTrial({ userId, interaction, at });

        // Act
        const monthly = await model.countMonthlyAttributed({
            userId,
            from: MONTH_FROM,
            to: MONTH_TO
        });
        const trial = await model.countTrialAttributed({
            userId,
            vertical: 'accommodation',
            from: TRIAL_FROM,
            to: TRIAL_TO
        });
        const otherVertical = await model.countTrialAttributed({
            userId,
            vertical: 'venue',
            from: TRIAL_FROM,
            to: TRIAL_TO
        });

        // Assert
        expect(monthly).toBe(1);
        expect(trial).toBe(1);
        expect(otherVertical).toBe(0);
    });

    it('leaves the interaction being attributed out of the monthly recount', async () => {
        const userId = await seedUser();
        const current = await seedInteraction({ userId, at: new Date('2026-12-05T12:00:00Z') });
        await seedInteraction({ userId, at: new Date('2026-12-06T12:00:00Z') });

        const monthly = await model.countMonthlyAttributed({
            userId,
            from: MONTH_FROM,
            to: MONTH_TO,
            excludeAiUsageId: current.aiUsageId
        });

        expect(monthly).toBe(1);
    });

    it('counts a trial row at exactly `from` and not at exactly `to`', async () => {
        const userId = await seedUser();
        const atFrom = await seedInteraction({ userId, at: TRIAL_FROM });
        const atTo = await seedInteraction({ userId, at: TRIAL_TO });
        await attributeTrial({ userId, interaction: atFrom, at: TRIAL_FROM });
        await attributeTrial({ userId, interaction: atTo, at: TRIAL_TO });

        const trial = await model.countTrialAttributed({
            userId,
            vertical: 'accommodation',
            from: TRIAL_FROM,
            to: TRIAL_TO
        });

        expect(trial).toBe(1);
    });
});

describe('HOS-2783 AC-19 — idempotent per inbound message', () => {
    it('leaves ONE attribution when the same interaction is processed twice', async () => {
        // Arrange
        const userId = await seedUser();
        const at = new Date('2026-12-02T12:00:00Z');
        const interaction = await seedInteraction({ userId, at });

        // Act
        const first = await attributeTrial({ userId, interaction, at });
        const second = await attributeTrial({ userId, interaction, at });

        // Assert
        const rows = await getTestDb()
            .select({ id: whatsappQuotaConsumptions.id })
            .from(whatsappQuotaConsumptions)
            .where(inArray(whatsappQuotaConsumptions.userId, [userId]));
        expect(first).toBe(true);
        expect(second).toBe(false);
        expect(rows).toHaveLength(1);
    });
});

describe('HOS-2783 AC-21 — concurrent attributions are serialised by the per-user lock', () => {
    /** The attribution step under test: recount under the lock, trial first if it has room. */
    async function attribute(input: {
        readonly userId: string;
        readonly interaction: { readonly aiUsageId: string; readonly inboundMessageId: string };
        readonly trialLimit: number;
    }): Promise<'trial' | 'monthly'> {
        return model.withUserQuotaLock({
            userId: input.userId,
            work: async (tx) => {
                const used = await model.countTrialAttributed({
                    userId: input.userId,
                    vertical: 'accommodation',
                    from: TRIAL_FROM,
                    to: TRIAL_TO,
                    tx
                });
                // Widen the race window: without the lock both calls read used = 0 here.
                await tx.execute(sql`SELECT pg_sleep(0.2)`);
                const termKind = used < input.trialLimit ? 'trial' : 'monthly';
                await model.insertAttribution({
                    userId: input.userId,
                    ...input.interaction,
                    termKind,
                    vertical: termKind === 'trial' ? 'accommodation' : null,
                    windowStart: termKind === 'trial' ? TRIAL_FROM : MONTH_FROM,
                    windowEnd: termKind === 'trial' ? TRIAL_TO : MONTH_TO,
                    createdAt: new Date('2026-12-02T12:00:00Z'),
                    tx
                });
                return termKind;
            }
        });
    }

    it('sends one interaction to the trial and the other to the monthly term', async () => {
        // Arrange: trial room for exactly one more
        const userId = await seedUser();
        const a = await seedInteraction({ userId, at: new Date('2026-12-02T12:00:00Z') });
        const b = await seedInteraction({ userId, at: new Date('2026-12-02T12:00:01Z') });

        // Act
        const results = await Promise.all([
            attribute({ userId, interaction: a, trialLimit: 1 }),
            attribute({ userId, interaction: b, trialLimit: 1 })
        ]);

        // Assert
        expect([...results].sort()).toEqual(['monthly', 'trial']);
    });
});

describe('HOS-2923 — countFeatureCalls (daily voice-note cap)', () => {
    it('counts one feature of one user inside [from, to), any status', async () => {
        // Arrange
        const userId = await seedUser();
        const otherUserId = await seedUser();
        const db = getTestDb();
        const from = new Date('2026-12-09T03:00:00.000Z');
        const to = new Date('2026-12-10T03:00:00.000Z');
        const row = (input: { userId: string; feature: string; at: Date; status?: string }) => ({
            userId: input.userId,
            feature: input.feature,
            provider: 'openai',
            model: 'gpt-transcribe',
            tokensIn: 0,
            tokensOut: 0,
            costEstimateMicroUsd: 0,
            latencyMs: 0,
            status: input.status ?? 'success',
            createdAt: input.at
        });
        const inserted = await db
            .insert(aiUsage)
            .values([
                row({ userId, feature: 'whatsapp_transcription', at: from }),
                row({
                    userId,
                    feature: 'whatsapp_transcription',
                    at: new Date('2026-12-09T20:00:00.000Z'),
                    status: 'error'
                }),
                // Outside the window, another feature, another user: not counted.
                row({ userId, feature: 'whatsapp_transcription', at: to }),
                row({
                    userId,
                    feature: 'whatsapp_transcription',
                    at: new Date('2026-12-09T02:59:59.000Z')
                }),
                row({ userId, feature: WHATSAPP_ASSISTANT_USAGE_FEATURE, at: from }),
                row({ userId: otherUserId, feature: 'whatsapp_transcription', at: from })
            ])
            .returning({ id: aiUsage.id });
        createdUsageIds.push(...inserted.map((r) => r.id));

        // Act
        const total = await model.countFeatureCalls({
            userId,
            feature: 'whatsapp_transcription',
            from,
            to
        });

        // Assert
        expect(total).toBe(2);
    });
});
