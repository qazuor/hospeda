/**
 * @file unit-publish-selection.ts
 * @description Which units of a complex or hotel can go out with its publication, which ones start
 * marked and how many fit in the plan (HOS-55). Pure: every number comes from the API.
 */

import type {
    AccommodationFamily,
    OwnerListedUnitGroup,
    OwnerUnit,
    OwnerUnits
} from '@repo/schemas';
import type { UnitWords } from '@/components/host/editor/units/unit-words';

/** A complex or hotel about to be published, as its page knows it. */
export interface UnitListing {
    readonly family: Exclude<AccommodationFamily, 'SINGLE'>;
    /** The word for the units, already in the language of the page. */
    readonly words: UnitWords;
    readonly publicationStatus: string;
}

/** A complete unit, in service or in repair. */
export type PublishableUnit = Pick<OwnerUnit, 'id' | 'name' | 'status' | 'outOfService'> & {
    readonly groupName: string;
};

/** A group that keeps its units from going out. */
export type PendingUnitGroup = Pick<OwnerListedUnitGroup, 'id' | 'name' | 'missing'>;

/** The numbers of the plan that decide how many units fit. */
export interface PlanRoom {
    readonly max: number;
    /** What the owner's other listings of the family take. */
    readonly used: number;
}

/** What the owner chooses from. */
export interface UnitPublishOptions {
    /** The complete units, in the owner's order. */
    readonly units: readonly PublishableUnit[];
    /** The groups with something missing. */
    readonly pending: readonly PendingUnitGroup[];
    /** `null` when there is no known maximum. */
    readonly plan: PlanRoom | null;
}

/** The numbers the API gave when it refused a publication, over the usage it told at that time. */
export interface PlanRefusal extends PlanRoom {
    readonly usage: Pick<OwnerUnits['usage'], 'max' | 'published'>;
}

/**
 * The numbers of the plan. The ones of a refusal hold until the usage the API tells moves. A `0`
 * alone says nothing: `GET /units` answers it too when it could not read the plan, so only a
 * refused publication tells that the plan does not include units.
 */
function readPlanRoom({
    usage,
    ownInUse,
    startsTrial,
    refusal
}: {
    readonly usage: OwnerUnits['usage'];
    readonly ownInUse: number;
    readonly startsTrial: boolean;
    readonly refusal: PlanRefusal | null;
}): PlanRoom | null {
    if (refusal && refusal.usage.max === usage.max && refusal.usage.published === usage.published) {
        return { max: refusal.max, used: refusal.used };
    }
    // The publication that starts the trial has no maximum on the server either.
    if ((startsTrial && !refusal) || !usage.max) return null;
    return { max: usage.max, used: Math.max(0, usage.published - ownInUse) };
}

/**
 * Reads what can go out from `GET /units`.
 *
 * @param input.data - What the API answered
 * @param input.ownInUse - How many of the used places are of this listing: they come back to it
 * @param input.startsTrial - Whether this publication starts the free trial
 * @param input.refusal - The numbers of the last refusal, if any
 */
export function readUnitPublishOptions({
    data: { groups, usage },
    ownInUse,
    startsTrial,
    refusal
}: {
    readonly data: Pick<OwnerUnits, 'groups' | 'usage'>;
    readonly ownInUse: number;
    readonly startsTrial: boolean;
    readonly refusal: PlanRefusal | null;
}): UnitPublishOptions {
    return {
        units: groups
            .filter(({ missing }) => missing.length === 0)
            .flatMap((group) =>
                group.units.map(({ id, name, status, outOfService }) => ({
                    id,
                    name,
                    status,
                    outOfService,
                    groupName: group.name
                }))
            ),
        pending: groups
            .filter(({ missing, units }) => missing.length > 0 && units.length > 0)
            .map(({ id, name, missing }) => ({ id, name, missing })),
        plan: readPlanRoom({ usage, ownInUse, startsTrial, refusal })
    };
}

/** How many units of this listing fit in the plan. `null` when there is no known maximum. */
export function countUnitRoom({ plan }: Pick<UnitPublishOptions, 'plan'>): number | null {
    return plan && Math.max(0, plan.max - plan.used);
}

/** Whether some unit can hold the publication: a complete one in service, as the server asks. */
export function hasUnitInService({ units }: Pick<UnitPublishOptions, 'units'>): boolean {
    return units.some(({ outOfService }) => !outOfService);
}

/** Whether every unit that is ready fits. */
export function doAllUnitsFit(options: UnitPublishOptions): boolean {
    const room = countUnitRoom(options);
    return room === null || options.units.length <= room;
}

/** Whether every unit the owner had already published starts marked. */
export function arePublishedUnitsMarked(options: UnitPublishOptions): boolean {
    const room = countUnitRoom(options);
    const { length } = options.units.filter(({ status }) => status === 'PUBLISHED');
    return length > 0 && (room === null || length <= room);
}

/** The first ids that fit, in the owner's order. A unit in service goes before one in repair. */
function takeWhatFits({
    options,
    units
}: {
    readonly options: UnitPublishOptions;
    readonly units: readonly PublishableUnit[];
}): readonly string[] {
    const room = countUnitRoom(options);
    if (room === null || units.length <= room) return units.map(({ id }) => id);
    const byService = [
        ...units.filter(({ outOfService }) => !outOfService),
        ...units.filter(({ outOfService }) => outOfService)
    ];
    const taken = new Set(byService.slice(0, room).map(({ id }) => id));
    return units.filter(({ id }) => taken.has(id)).map(({ id }) => id);
}

/**
 * The units that start marked: the ones already published; without any, the ones never stored by a
 * smaller plan. The stored ones start marked only when there is nothing else. Never more than the
 * plan has room for.
 *
 * @param input.options - What can go out
 */
export function preselectUnits({
    options
}: {
    readonly options: UnitPublishOptions;
}): readonly string[] {
    const withStatus = (wanted: PublishableUnit['status']): readonly PublishableUnit[] =>
        options.units.filter(({ status }) => status === wanted);
    const units = [withStatus('PUBLISHED'), withStatus('DRAFT'), options.units].find(
        ({ length }) => length > 0
    );
    return takeWhatFits({ options, units: units ?? [] });
}

/**
 * Carries what was marked over to what the API tells now: what still can go out and fits. It never
 * marks a unit by itself.
 *
 * @param input.chosen - The marked ids
 * @param input.options - What can go out now
 */
export function carryUnitSelection({
    chosen,
    options
}: {
    readonly chosen: readonly string[];
    readonly options: UnitPublishOptions;
}): readonly string[] {
    return takeWhatFits({
        options,
        units: options.units.filter(({ id }) => chosen.includes(id))
    });
}

/**
 * Whether what the owner was looking at is not what the API tells now.
 *
 * @param input.shown - What the dialog shows
 * @param input.current - What was just read
 */
export function hasUnitListChanged({
    shown,
    current
}: {
    readonly shown: UnitPublishOptions;
    readonly current: UnitPublishOptions;
}): boolean {
    const describe = (options: UnitPublishOptions): string =>
        JSON.stringify([
            options.units.map(({ id, name, outOfService, status }) => [
                id,
                name,
                outOfService,
                status
            ]),
            options.pending.map(({ id, missing }) => [id, missing]),
            countUnitRoom(options)
        ]);
    return describe(shown) !== describe(current);
}
