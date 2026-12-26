/**
 * HOS-55 (HOS-4006, AC-19.4, API part), without a database: `createPlan` asks an
 * ordinary accommodation plan for its family, rejects a family on any other
 * plan, and writes nothing when it rejects.
 */
import { type CreatePlanRequest, PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { insertValues } = vi.hoisted(() => ({ insertValues: vi.fn() }));

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    getDb: () => ({
        insert: () => ({
            values: (row: Record<string, unknown>) => {
                insertValues(row);
                return { returning: async () => [row] };
            }
        })
    })
}));

import { createPlan } from '../../../src/services/plan-catalog/plan-publication.service';

const actor = {
    id: '00000000-0000-4000-8000-000000000001',
    roles: [],
    permissions: [PermissionEnum.MAINTENANCE_MODE_WRITE]
};

const create = (data: Partial<CreatePlanRequest>) =>
    createPlan({
        actor,
        data: { vertical: 'accommodation', slug: 'plan', name: 'Plan', ...data }
    });

beforeEach(() => insertValues.mockClear());

describe('createPlan and plan.family', () => {
    it.each([
        ['an accommodation plan without family', {}],
        ['an accommodation plan with a null family', { family: null }],
        [
            'an accommodation plan with an unknown family',
            { family: 'CABIN' as unknown as CreatePlanRequest['family'] }
        ],
        ['an accommodation trial plan with a family', { role: 'trial', family: 'SINGLE' }],
        ['an accommodation floor plan with a family', { role: 'floor', family: 'SINGLE' }],
        ['a venue plan with a family', { vertical: 'venue', family: 'SINGLE' }]
    ] as const)('rejects %s and writes nothing', async (_label, data) => {
        await expect(create(data)).rejects.toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR
        });
        expect(insertValues).not.toHaveBeenCalled();
    });

    it.each(['SINGLE', 'COMPLEX', 'HOTEL'] as const)('stores and returns %s', async (family) => {
        const plan = await create({ family });

        expect(insertValues).toHaveBeenCalledWith(expect.objectContaining({ family, role: null }));
        expect(plan.family).toBe(family);
    });

    it.each([
        ['venue', { vertical: 'venue' }],
        ['experience', { vertical: 'experience' }],
        ['accommodation pre-trial', { role: 'pre_trial' }]
    ] as const)('still creates a %s plan without asking for a family', async (_label, data) => {
        const plan = await create(data);

        expect(plan.family).toBeNull();
        expect(insertValues).toHaveBeenCalledTimes(1);
    });
});
