/**
 * The history of a flag against a real database (HOS-3688, AC-F3-6.4): what the row
 * stores, and that the flag does not change when its history cannot be written.
 *
 * The service opens its own transaction, so rows are committed and removed afterwards.
 */
import {
    asc,
    eq,
    FeatureFlagModel,
    featureFlagAuditLog,
    featureFlags,
    type SelectFeatureFlag,
    users
} from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    clearFeatureFlagCache,
    FeatureFlagService
} from '../../../src/services/feature-flags/feature-flags.service';
import type { Actor } from '../../../src/types';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

const TARGETED_USER_ID = '00000000-0000-4000-8000-000000000777';

const db = getServiceTestDb();
const model = new FeatureFlagModel();
const service = new FeatureFlagService(model);
const actor: Actor = {
    id: crypto.randomUUID(),
    roles: [RoleEnum.SUPER_ADMIN],
    permissions: [PermissionEnum.FEATURE_FLAG_MANAGE]
};

const newFlag = () => ({
    key: `audit-${crypto.randomUUID()}`,
    description: 'Before',
    enabled: true,
    isActive: true,
    forceOnUserIds: [TARGETED_USER_ID],
    forceOffUserIds: [],
    enabledForRoles: [RoleEnum.EDITOR]
});

const readFlag = async (id: string): Promise<SelectFeatureFlag | undefined> =>
    (await db.select().from(featureFlags).where(eq(featureFlags.id, id)))[0];

const readHistory = (id: string) =>
    db
        .select()
        .from(featureFlagAuditLog)
        .where(eq(featureFlagAuditLog.flagId, id))
        .orderBy(asc(featureFlagAuditLog.createdAt));

beforeEach(async () => {
    clearFeatureFlagCache();
    await db.insert(users).values({ id: actor.id, email: `flag-audit-${actor.id}@example.com` });
});

afterEach(async () => {
    vi.restoreAllMocks();
    await db.delete(featureFlagAuditLog).where(eq(featureFlagAuditLog.performedById, actor.id));
    await db.delete(featureFlags).where(eq(featureFlags.createdById, actor.id));
    await db.delete(users).where(eq(users.id, actor.id));
});

afterAll(closeServiceTestPool);

it('should store who, what and why of the five actions, and never a value', async () => {
    const { id, key } = await service.createFlag(actor, newFlag());
    await service.updateFlag(actor, id, {
        description: 'After',
        forceOnUserIds: [],
        forceOffUserIds: [TARGETED_USER_ID],
        reason: 'Swap'
    });
    await service.toggleFlag(actor, id, false, 'Broken');
    await service.toggleFlag(actor, id, true);
    await service.deleteFlag(actor, id, 'Retired');

    const history = await readHistory(id);
    expect(
        history.map(({ action, newValue, previousValue, reason, performedById }) => ({
            action,
            newValue,
            previousValue,
            reason,
            performedById
        }))
    ).toEqual(
        [
            { action: 'created', changedFields: Object.keys(newFlag()), reason: null },
            {
                action: 'updated',
                changedFields: ['description', 'forceOnUserIds', 'forceOffUserIds'],
                reason: 'Swap'
            },
            { action: 'deactivated', changedFields: ['isActive'], reason: 'Broken' },
            { action: 'activated', changedFields: ['isActive'], reason: null },
            { action: 'deleted', changedFields: [], reason: 'Retired' }
        ].map(({ action, changedFields, reason }) => ({
            action,
            newValue: { changedFields },
            previousValue: null,
            reason,
            performedById: actor.id
        }))
    );
    const stored = JSON.stringify(history);
    for (const value of [key, 'Before', 'After', TARGETED_USER_ID, RoleEnum.EDITOR]) {
        expect(stored).not.toContain(value);
    }
});

describe('when the history cannot be written', () => {
    const breakHistory = () =>
        vi.spyOn(model, 'createAuditLog').mockRejectedValue(new Error('audit failed'));

    it('should not create the flag', async () => {
        breakHistory();
        const input = newFlag();

        await expect(service.createFlag(actor, input)).rejects.toThrow('audit failed');

        expect(await model.findByKey(input.key)).toBeNull();
    });

    it.each([
        ['edit', (id: string) => service.updateFlag(actor, id, { description: 'After' })],
        ['cut', (id: string) => service.toggleFlag(actor, id, false)],
        ['delete', (id: string) => service.deleteFlag(actor, id)]
    ])('should leave the flag as it was on %s', async (_case, change) => {
        const { id } = await service.createFlag(actor, newFlag());
        const before = await readFlag(id);
        breakHistory();

        await expect(change(id)).rejects.toThrow('audit failed');

        expect(await readFlag(id)).toEqual(before);
        expect(await readHistory(id)).toHaveLength(1);
    });
});

it('should leave no history when the change itself cannot be saved', async () => {
    const { id } = await service.createFlag(actor, newFlag());
    const softDelete = model.softDelete.bind(model);
    vi.spyOn(model, 'softDelete').mockImplementation(async (...args) => {
        await softDelete(...args);
        throw new Error('connection lost');
    });

    await expect(service.deleteFlag(actor, id)).rejects.toThrow('connection lost');

    expect((await readFlag(id))?.deletedAt).toBeNull();
    expect(await readHistory(id)).toHaveLength(1);
});
