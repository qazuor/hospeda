/**
 * HOS-2730 data migration 0221 against a real, migrated PostgreSQL database (scratch database,
 * dropped afterwards). Migration 0156 runs first, as in a real environment (it gives the four
 * Basic/Pro plans the chat at 20 / 100). Then 0221 must publish a new current version per plan
 * with the chat at 50 (Basic) / 250 (Pro), re-anchor live subscribers pinned to the older
 * version, leave Premium and accommodation untouched, and change nothing on a second run.
 */
import type { DrizzleClient } from '@repo/db';
import {
    and,
    billingOptions,
    eq,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    subscriptions,
    users
} from '@repo/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { up as up0156 } from '../../src/data-migrations/0156-hos-2077-ai-chat-venue-experience-basic-pro.js';
import { up as up0221 } from '../../src/data-migrations/0221-hos-2730-ai-chat-quota-venue-experience.js';
import { scratchDatabase } from './support/scratch-database.js';

const database = scratchDatabase({ name: 'hospeda_it_hos2730_chat' });
let pool: Pool;
let db: DrizzleClient;

beforeAll(async () => {
    await database.create();
    await database.migrate();
    pool = new Pool({ connectionString: database.url });
    db = drizzle(pool) as unknown as DrizzleClient;
}, 600_000);

afterAll(async () => {
    await pool?.end();
    await database.drop();
});

type Vertical = 'venue' | 'experience' | 'accommodation';
const CHAT_LIMIT = {
    venue: 'max_ai_chat_venue_per_month',
    experience: 'max_ai_chat_experience_per_month'
} as const;

const runMigration = (up: typeof up0156 | typeof up0221) =>
    db.transaction(async (tx) => up({ db: tx } as unknown as Parameters<typeof up>[0]));

async function currentVersion(vertical: Vertical, slug: string) {
    const [plan] = await db
        .select()
        .from(plans)
        .where(and(eq(plans.vertical, vertical), eq(plans.slug, slug)));
    if (!plan) throw new Error(`Missing plan ${vertical}/${slug}`);
    const [version] = await db
        .select()
        .from(planVersions)
        .where(and(eq(planVersions.planId, plan.id), eq(planVersions.current, true)));
    if (!version) throw new Error(`Missing current version for ${slug}`);
    return { plan, version };
}

async function effects(versionId: string) {
    const [entitlements, limits, options] = await Promise.all([
        db
            .select()
            .from(planVersionEntitlements)
            .where(eq(planVersionEntitlements.planVersionId, versionId)),
        db.select().from(planVersionLimits).where(eq(planVersionLimits.planVersionId, versionId)),
        db.select().from(billingOptions).where(eq(billingOptions.planVersionId, versionId))
    ]);
    return { entitlements, limits, options };
}

async function anchor(input: { readonly vertical: Vertical; readonly versionId: string }) {
    const [user] = await db
        .insert(users)
        .values({
            email: `hos2730-${crypto.randomUUID()}@example.com`,
            displayName: 'HOS-2730 fixture'
        })
        .returning();
    if (!user) throw new Error('user insert failed');
    const [option] = await db
        .select()
        .from(billingOptions)
        .where(
            and(
                eq(billingOptions.planVersionId, input.versionId),
                eq(billingOptions.cycle, 'monthly')
            )
        );
    if (!option) throw new Error('No monthly option');
    const [row] = await db
        .insert(subscriptions)
        .values({
            userId: user.id,
            vertical: input.vertical,
            planVersionId: input.versionId,
            billingOptionId: option.id,
            paymentMethod: 'MANUAL',
            status: 'ACTIVE',
            class: 'PRINCIPAL'
        })
        .returning();
    if (!row) throw new Error('subscription insert failed');
    return row;
}

describe('HOS-2730 migration 0221 (real database)', () => {
    it('raises the chat to 50 / 250, re-anchors live rows, leaves the rest alone, is idempotent', async () => {
        // Arrange: the state a live environment is in once 0156 ran.
        await runMigration(up0156);
        const targets = [
            { vertical: 'venue', slug: 'venue-basico', quota: 50 },
            { vertical: 'venue', slug: 'venue-pro', quota: 250 },
            { vertical: 'experience', slug: 'experience-basico', quota: 50 },
            { vertical: 'experience', slug: 'experience-pro', quota: 250 }
        ] as const;
        const before = new Map<string, Awaited<ReturnType<typeof currentVersion>>>();
        const pricesBefore = new Map<string, string>();
        for (const target of targets) {
            const current = await currentVersion(target.vertical, target.slug);
            before.set(target.slug, current);
            const { limits, options } = await effects(current.version.id);
            expect(limits.find((l) => l.key === CHAT_LIMIT[target.vertical])?.value).toBe(
                target.quota === 50 ? 20 : 100
            );
            pricesBefore.set(
                target.slug,
                options
                    .map((o) => `${o.cycle}:${o.amount}/${o.currency}`)
                    .sort()
                    .join(',')
            );
        }
        const untouched = [
            await currentVersion('venue', 'venue-premium'),
            await currentVersion('experience', 'experience-premium'),
            await currentVersion('accommodation', 'owner-basico')
        ];
        const oldVenueBasic = before.get('venue-basico')?.version;
        const oldExperiencePro = before.get('experience-pro')?.version;
        if (!oldVenueBasic || !oldExperiencePro) throw new Error('setup');
        const venueSub = await anchor({ vertical: 'venue', versionId: oldVenueBasic.id });
        const experienceSub = await anchor({
            vertical: 'experience',
            versionId: oldExperiencePro.id
        });

        // Act
        await runMigration(up0221);

        // Assert: a new current version per plan with the raised chat and everything else copied
        const after = new Map<string, Awaited<ReturnType<typeof currentVersion>>>();
        for (const target of targets) {
            const old = before.get(target.slug);
            const current = await currentVersion(target.vertical, target.slug);
            after.set(target.slug, current);
            expect(current.version.id, target.slug).not.toBe(old?.version.id);
            const oldEffects = await effects(old?.version.id ?? '');
            const { entitlements, limits, options } = await effects(current.version.id);
            const chat = entitlements.filter((e) => e.key === 'ai_chat');
            expect(chat, target.slug).toHaveLength(1);
            expect(chat[0]?.planQuota, target.slug).toBe(target.quota);
            expect(chat[0]?.trialQuota, target.slug).toBe(50);
            expect(limits.find((l) => l.key === CHAT_LIMIT[target.vertical])?.value).toBe(
                target.quota
            );
            expect(entitlements.map((e) => e.key).sort()).toEqual(
                oldEffects.entitlements.map((e) => e.key).sort()
            );
            expect(limits.map((l) => l.key).sort()).toEqual(
                oldEffects.limits.map((l) => l.key).sort()
            );
            expect(
                options
                    .map((o) => `${o.cycle}:${o.amount}/${o.currency}`)
                    .sort()
                    .join(',')
            ).toBe(pricesBefore.get(target.slug));
        }

        // live subscribers moved to the new versions
        const rows = await db.select().from(subscriptions);
        const byId = new Map(rows.map((r) => [r.id, r]));
        expect(byId.get(venueSub.id)?.planVersionId).toBe(after.get('venue-basico')?.version.id);
        expect(byId.get(experienceSub.id)?.planVersionId).toBe(
            after.get('experience-pro')?.version.id
        );

        // Premium and accommodation keep their current version
        for (const { plan, version } of untouched) {
            const current = await currentVersion(plan.vertical as Vertical, plan.slug);
            expect(current.version.id, plan.slug).toBe(version.id);
        }

        // Second run changes nothing
        await runMigration(up0221);
        for (const target of targets) {
            const current = await currentVersion(target.vertical, target.slug);
            expect(current.version.id, target.slug).toBe(after.get(target.slug)?.version.id);
        }
    }, 120_000);
});
