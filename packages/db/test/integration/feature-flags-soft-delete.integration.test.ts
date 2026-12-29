import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import { featureFlagModel } from '../../src/models/feature-flags/feature-flags.model.ts';
import { featureFlags, users } from '../../src/schemas/index.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(closeTestPool);

it('excludes soft-deleted flags from lookup and evaluation', async () => {
    await withTestTransaction(async (tx) => {
        const key = `test-${crypto.randomUUID()}`;
        const flag = await featureFlagModel.create({ key, description: 'Test', enabled: true }, tx);
        expect(await featureFlagModel.findAllForEvaluation(tx)).toContainEqual(
            expect.objectContaining({ id: flag.id })
        );
        await featureFlagModel.softDelete(flag.id, tx);
        expect(await featureFlagModel.findById(flag.id, tx)).toBeNull();
        expect(await featureFlagModel.findByKey(key, tx)).toBeNull();
        expect(await featureFlagModel.findAllForEvaluation(tx)).not.toContainEqual(
            expect.objectContaining({ id: flag.id })
        );
    });
});

it('returns cut and disabled flags for evaluation, not only the ones on for everybody', async () => {
    await withTestTransaction(async (tx) => {
        const keys = [`test-${crypto.randomUUID()}`, `test-${crypto.randomUUID()}`] as const;
        await featureFlagModel.create({ key: keys[0], description: 'Off', enabled: false }, tx);
        await featureFlagModel.create(
            { key: keys[1], description: 'Cut', enabled: true, isActive: false },
            tx
        );
        const found = (await featureFlagModel.findAllForEvaluation(tx)).map(({ key }) => key);
        expect(found).toEqual(expect.arrayContaining([...keys]));
    });
});

it.each([
    'update',
    'toggleActive',
    'softDelete'
] as const)('leaves a deleted flag unchanged on %s', async (operation) => {
    await withTestTransaction(async (tx) => {
        const key = `test-${crypto.randomUUID()}`;
        const flag = await featureFlagModel.create({ key, description: 'Deleted flag' }, tx);
        const snapshot = () => tx.select().from(featureFlags).where(eq(featureFlags.id, flag.id));
        await tx
            .update(featureFlags)
            .set({ deletedAt: new Date('2024-01-01') })
            .where(eq(featureFlags.id, flag.id));
        const before = await snapshot();
        if (operation === 'update') {
            expect(
                await featureFlagModel.update(flag.id, { description: 'Changed' }, tx)
            ).toBeNull();
        } else if (operation === 'toggleActive') {
            const [actor] = await tx.insert(users).values(testData.user()).returning();
            if (!actor) throw new Error('Missing actor');
            expect(
                await featureFlagModel.toggleActive(
                    flag.id,
                    { isActive: false, performedById: actor.id },
                    tx
                )
            ).toBeNull();
        } else {
            await featureFlagModel.softDelete(flag.id, tx);
        }
        expect(await snapshot()).toEqual(before);
    });
});

it('replaces the old index, reapplies extras, and allows a deleted key to be reused', async () => {
    await withTestTransaction(async (tx) => {
        await tx.execute(sql`DROP INDEX IF EXISTS public.idx_feature_flags_key_unique`);
        await tx.execute(
            sql`CREATE UNIQUE INDEX idx_feature_flags_key_unique ON public.feature_flags (key)`
        );
        const extra = readFileSync(
            new URL(
                '../../src/migrations/extras/022-feature-flags-tables.table.sql',
                import.meta.url
            ),
            'utf8'
        );
        await tx.execute(sql.raw(extra));
        const key = `test-${crypto.randomUUID()}`;
        const first = await featureFlagModel.create(
            { key, description: 'First', enabled: true },
            tx
        );
        await featureFlagModel.softDelete(first.id, tx);
        const replacement = await featureFlagModel.create({ key, description: 'Second' }, tx);
        await tx.execute(sql.raw(extra));
        expect((await featureFlagModel.findByKey(key, tx))?.id).toBe(replacement.id);
        await expect(
            featureFlagModel.create({ key, description: 'Duplicate' }, tx)
        ).rejects.toThrow();
    });
});
