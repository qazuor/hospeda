/** Owners with complexes and hotels that ask for a lower plan (HOS-55, U10.5). */
import { accommodations, accommodationUnitGroups, accommodationUnits, eq } from '@repo/db';
import { type AccommodationFamily, type BillingCycle, PublicationStatusEnum } from '@repo/schemas';
import { vi } from 'vitest';
import { requestPlanChange } from '../../../../src/services/billing/subscription/request-plan-change.service.js';
import { getServiceTestDb } from '../helpers.js';
import {
    seedPlanChange,
    seedPlanChangePublications,
    seedPlanChangeTargetWithLimit
} from './plan-change-fixtures.js';

type Seeded = Awaited<ReturnType<typeof seedPlanChange>>;
type UnitValues = Partial<typeof accommodationUnits.$inferInsert>;

/** An owner on a higher plan and the lower one it asks for, with these limits. */
export async function seedDowngrade(limits: {
    readonly listings: number | null;
    readonly units?: Readonly<Record<string, number>>;
    /** The cycle of the plan the owner leaves. The lower one is monthly unless told. */
    readonly sourceCycle?: BillingCycle;
    readonly targetCycle?: BillingCycle;
    /** Another plan, of this family; by default the lower one is of the same common plan. */
    readonly targetFamily?: AccommodationFamily;
    readonly nextChargeAt?: Date;
    readonly status?: string;
    readonly providerState?: 'active' | 'cancelled';
}) {
    const { sourceCycle, status, providerState, nextChargeAt } = limits;
    const seeded = await seedPlanChange({
        rankRelation: 'HIGHER',
        sourceCycle,
        status,
        providerState,
        nextChargeAt
    });
    const target = await seedPlanChangeTargetWithLimit({
        sourcePlanVersionId: seeded.planVersionId,
        targetLimit: limits.listings,
        otherLimits: limits.units,
        planFamily: limits.targetFamily,
        cycle: limits.targetCycle
    });
    seeded.verticals.setPlanPolicy({
        planVersionId: target.planVersionId,
        policy: { graceDays: 10, allowsPause: false, current: true, sellable: true }
    });
    seeded.verticals.setChangeDirection({
        fromPlanVersionId: seeded.planVersionId,
        toPlanVersionId: target.planVersionId,
        direction: 'DOWN'
    });
    const mutate = vi.spyOn(seeded.fake, 'changeAmount');
    const ask = (keepSelection?: Record<string, string[]>) =>
        requestPlanChange(
            {
                ...seeded.input,
                billingOptionId: target.billingOptionId,
                ...(keepSelection ? { keepSelection } : {})
            },
            seeded.ports
        );
    return { seeded, target, mutate, ask };
}

/** A complex or hotel of the owner. Unit `n` was first published on day `n + 1` unless told. */
export async function seedUnits(input: {
    readonly seeded: Seeded;
    readonly family: 'COMPLEX' | 'HOTEL';
    readonly units: readonly UnitValues[];
    readonly status?: PublicationStatusEnum;
}) {
    const db = getServiceTestDb();
    const [accommodationId = ''] = await seedPlanChangePublications({
        userId: input.seeded.user.id,
        statuses: [input.status ?? PublicationStatusEnum.PUBLISHED]
    });
    await db
        .update(accommodations)
        .set({
            family: input.family,
            type: input.family === 'HOTEL' ? 'HOTEL' : 'CABIN',
            unitNoun: input.family === 'HOTEL' ? 'ROOM' : 'CABIN'
        } as never)
        .where(eq(accommodations.id, accommodationId));
    const [group] = await db
        .insert(accommodationUnitGroups)
        .values({ accommodationId, name: 'Grupo', priceMinor: 2_000_000, capacity: 4 })
        .returning();
    const rows = await db
        .insert(accommodationUnits)
        .values(
            input.units.map((unit, index) => ({
                accommodationId,
                unitGroupId: group?.id ?? '',
                name: `Unidad ${index}`,
                sortOrder: index,
                status: 'PUBLISHED' as const,
                firstPublishedAt: new Date(Date.UTC(2026, 0, index + 1)),
                ...unit
            }))
        )
        .returning({ id: accommodationUnits.id, sortOrder: accommodationUnits.sortOrder });
    return {
        accommodationId,
        ids: rows.sort((a, b) => a.sortOrder - b.sortOrder).map(({ id }) => id)
    };
}

/** The same unit, `count` times. */
export const times = (count: number, unit: UnitValues = {}) =>
    Array.from({ length: count }, () => unit);
