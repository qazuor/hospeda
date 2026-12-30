/**
 * Puts together what is read of a conversion and the pure functions over it: the proposal, the
 * preview and the hash the server stores (HOS-55, U13.6). Nothing here writes.
 *
 * @module services/accommodation-conversion/conversion-planning
 */
import {
    accommodationConversionModel,
    type DrizzleClient,
    type SelectAccommodationConversion,
    sql,
    withTransaction
} from '@repo/db';
import {
    type ConversionPlan,
    ConversionPlanSchema,
    SaveConversionPlanInputSchema,
    ServiceErrorCode
} from '@repo/schemas';
import type { UnitPublicationTransaction } from '@repo/verticals';
import type { Actor } from '../../types';
import { ServiceError } from '../../types';
import { assertCanPrepare, conversionNotFound, hasConvertPermission } from './conversion-access';
import { computeConversionPlanHash } from './conversion-fingerprint';
import { assertNoImpediments } from './conversion-impediments';
import { findConversionPlanProblems } from './conversion-plan-check';
import { buildConversionPreview, type ConversionPreview } from './conversion-preview';
import { buildConversionProposal } from './conversion-proposal';
import {
    type ConversionSource,
    countUnitsInUse,
    readConversionSource
} from './conversion-source-reader';
import type { ReadConversionPhotoCaps } from './photo-placement';
import { invalidSources } from './source-validation';
import { canApplyConversionTransition, conversionTransitionRefusal } from './transitions';

/** Reads the cap of units of a family in the plan the owner has today. */
export type ReadUnitLimit = UnitPublicationTransaction['readUnitLimit'];

/** What the preview reads of the owner's plan. */
export interface ReadPlanCaps {
    readonly readUnitLimit: ReadUnitLimit;
    /** Only called for a merge. */
    readonly readPhotoCaps: ReadConversionPhotoCaps;
}

/**
 * Runs `work` where every query sees the same instant, so what one reads cannot disagree with
 * what the next one does. With `existingTx` the caller answers for that: its isolation can no
 * longer be chosen once it has run a query.
 *
 * @param work - What to run
 * @param options.readOnly - Makes the database refuse any write
 * @param options.existingTx - A transaction already open
 */
export function withConversionSnapshot<T>(
    work: (tx: DrizzleClient) => Promise<T>,
    { readOnly, existingTx }: { readonly readOnly: boolean; readonly existingTx?: DrizzleClient }
): Promise<T> {
    return withTransaction(async (tx) => {
        if (!existingTx) {
            await tx.execute(
                readOnly
                    ? sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`
                    : sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ`
            );
        }
        return work(tx);
    }, existingTx);
}

/** Reads the listings. Adding to a target that already has units is prepared by U13.12. */
async function readPlannable(
    conversion: SelectAccommodationConversion,
    tx: DrizzleClient
): Promise<ConversionSource> {
    const source = await readConversionSource({ conversion, tx });
    if (source.listings.some(({ id, family }) => id === source.targetId && family !== 'SINGLE')) {
        throw invalidSources('NOT_SINGLE');
    }
    return source;
}

/** Validates a plan sent by a client, alone and against the listings. */
function acceptPlan(input: unknown, source: ConversionSource): ConversionPlan {
    const refuse = (details: unknown) =>
        new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'The conversion plan is not valid',
            details,
            'CONVERSION_PLAN_INVALID'
        );
    const parsed = SaveConversionPlanInputSchema.safeParse(input);
    if (!parsed.success) {
        throw refuse({
            issues: parsed.error.issues.map(({ path, message }) => ({ path, message }))
        });
    }
    const { plan } = parsed.data;
    const problems = findConversionPlanProblems({ plan, source });
    if (problems.length > 0) throw refuse({ problems });
    return plan;
}

/** The stored plan. If the listings changed so much that it no longer fits, it is stale. */
function storedPlan(
    conversion: SelectAccommodationConversion,
    source: ConversionSource
): ConversionPlan {
    const parsed = ConversionPlanSchema.safeParse(conversion.plan);
    if (parsed.success) {
        const problems = findConversionPlanProblems({ plan: parsed.data, source });
        if (problems.length === 0) return parsed.data;
    }
    throw new ServiceError(
        ServiceErrorCode.CONVERSION_STALE,
        'The stored plan no longer fits the listings: it has to be prepared again',
        undefined,
        'CONVERSION_STALE'
    );
}

/**
 * Validates the plan an admin saves and computes its hash.
 *
 * @param args.input - What the admin sent, as it arrived
 * @param args.conversion - The conversion it is for
 * @param args.tx - The snapshot in which it will be stored
 */
export async function preparePlan({
    input,
    conversion,
    tx
}: {
    readonly input: unknown;
    readonly conversion: SelectAccommodationConversion;
    readonly tx: DrizzleClient;
}): Promise<{ readonly plan: ConversionPlan; readonly planHash: string }> {
    const source = await readPlannable(conversion, tx);
    const plan = acceptPlan(input, source);
    return { plan, planHash: computeConversionPlanHash({ plan, source }) };
}

/**
 * Reads the listings and the stored plan as they are now, without looking for impediments.
 *
 * @param args.conversion - The conversion
 * @param args.tx - The snapshot to read in, or the transaction that holds the locks
 * @throws ServiceError `CONVERSION_STALE` if the plan no longer fits
 */
export async function readStoredPlan({
    conversion,
    tx
}: {
    readonly conversion: SelectAccommodationConversion;
    readonly tx: DrizzleClient;
}): Promise<{ readonly source: ConversionSource; readonly plan: ConversionPlan }> {
    const source = await readPlannable(conversion, tx);
    return { source, plan: storedPlan(conversion, source) };
}

/**
 * Reads the listings and the stored plan as they are now and refuses the conversion if something
 * stops it.
 *
 * @param args.conversion - The conversion
 * @param args.tx - The snapshot to read in
 * @returns What was read, and the stored plan
 * @throws ServiceError `CONVERSION_STALE` if the plan no longer fits, or the one of the first
 *   impediment
 */
export async function assertStoredPlanCanAdvance({
    conversion,
    tx
}: {
    readonly conversion: SelectAccommodationConversion;
    readonly tx: DrizzleClient;
}): Promise<{ readonly source: ConversionSource; readonly plan: ConversionPlan }> {
    const stored = await readStoredPlan({ conversion, tx });
    assertNoImpediments(stored);
    return stored;
}

/**
 * Computes again the hash of the stored plan, over the listings as they are now, and refuses it if
 * something stops the conversion.
 *
 * @param args.conversion - The conversion
 * @param args.tx - The snapshot to read in
 */
export async function hashStoredPlan(args: {
    readonly conversion: SelectAccommodationConversion;
    readonly tx: DrizzleClient;
}): Promise<string> {
    return computeConversionPlanHash(await assertStoredPlanCanAdvance(args));
}

/** Finds an open conversion for somebody who is preparing it. */
async function findForPreparation(
    actor: Actor,
    conversionId: string,
    tx: DrizzleClient
): Promise<SelectAccommodationConversion> {
    const conversion = await accommodationConversionModel.findById(conversionId, tx);
    if (!conversion) throw conversionNotFound();
    assertCanPrepare(actor, conversion);
    if (!canApplyConversionTransition({ action: 'SAVE_PLAN', status: conversion.status })) {
        throw conversionTransitionRefusal('SAVE_PLAN', conversion.status);
    }
    return conversion;
}

/** Finds the conversion for a preview, by who asks. */
async function findForPreview(
    actor: Actor,
    conversionId: string,
    hasDraft: boolean,
    tx: DrizzleClient
): Promise<SelectAccommodationConversion> {
    if (hasDraft || hasConvertPermission(actor)) return findForPreparation(actor, conversionId, tx);
    const conversion = await accommodationConversionModel.findById(conversionId, tx);
    // Before it is sent there is nothing for the owner to see, so it is the same 404.
    const isShown = conversion?.status === 'SENT' || conversion?.status === 'ACCEPTED';
    if (!conversion || conversion.ownerId !== actor.id || !isShown) throw conversionNotFound();
    return conversion;
}

/**
 * Builds the proposal the admin starts from.
 *
 * @param input.actor - Must carry the convert permission
 * @param input.conversionId - An open conversion
 * @param existingTx - Optional transaction client
 */
export function proposeConversionPlan(
    { actor, conversionId }: { readonly actor: Actor; readonly conversionId: string },
    existingTx?: DrizzleClient
): Promise<ConversionPlan> {
    return withConversionSnapshot(
        async (tx) => {
            const conversion = await findForPreparation(actor, conversionId, tx);
            const source = await readPlannable(conversion, tx);
            return buildConversionProposal({ source, family: conversion.targetFamily });
        },
        { readOnly: true, existingTx }
    );
}

/** What the preview answers: what will happen, and the hash the owner accepts. */
export interface ConversionPreviewResult {
    readonly preview: ConversionPreview;
    readonly planHash: string;
}

/**
 * Previews a plan. The admin may ask for one that is not saved yet; without it, the saved one is
 * used. The owner only sees the saved one, and only once it was sent.
 *
 * @param input.actor - The owner, or a staff member with the convert permission
 * @param input.conversionId - An open conversion
 * @param input.plan - A plan that is not saved, staff only
 * @param input.readUnitLimit - Reads the cap of the owner's plan
 * @param input.readPhotoCaps - Reads the photo caps. Only called for a merge
 * @param existingTx - Optional transaction client
 */
export async function previewConversionPlan(
    {
        actor,
        conversionId,
        plan: draft,
        readUnitLimit,
        readPhotoCaps
    }: {
        readonly actor: Actor;
        readonly conversionId: string;
        readonly plan?: unknown;
    } & ReadPlanCaps,
    existingTx?: DrizzleClient
): Promise<ConversionPreviewResult> {
    const { ownerId, source, plan, unitsInUse } = await withConversionSnapshot(
        async (tx) => {
            const conversion = await findForPreview(actor, conversionId, draft !== undefined, tx);
            const source = await readPlannable(conversion, tx);
            const plan =
                draft === undefined
                    ? storedPlan(conversion, source)
                    : acceptPlan({ plan: draft }, source);
            const unitsInUse = await countUnitsInUse({ conversion, family: plan.family, tx });
            return { ownerId: conversion.ownerId, source, plan, unitsInUse };
        },
        { readOnly: true, existingTx }
    );
    const maxUnits = await readUnitLimit({ userId: ownerId, family: plan.family });
    const photoCaps =
        source.listings.length > 1
            ? await readPhotoCaps({ listingId: source.targetId })
            : undefined;
    return {
        preview: buildConversionPreview({ source, plan, maxUnits, unitsInUse, photoCaps }),
        planHash: computeConversionPlanHash({ plan, source })
    };
}
