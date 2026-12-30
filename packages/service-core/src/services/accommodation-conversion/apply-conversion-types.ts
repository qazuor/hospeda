/**
 * The pieces of the application of a conversion (HOS-55, U13.8): what the API gives it, what its
 * steps share, and what it answers.
 *
 * @module services/accommodation-conversion/apply-conversion-types
 */
import type { Clock } from '@repo/billing-verticals-contract';
import type { DrizzleClient, SelectAccommodationConversion } from '@repo/db';
import type { ConversionPlan } from '@repo/schemas';
import type { PublicationTransaction } from '@repo/verticals';
import type { Actor } from '../../types';
import type { ConversionSource } from './conversion-source-reader';
import type { ConversionPhotoCaps, ReadConversionPhotoCaps } from './photo-placement';

/** One transaction that holds the publication lock of the owner, seen in its two forms. */
export interface LockedConversionTransaction {
    readonly tx: DrizzleClient;
    /** The publication reads and writes, bound to the same transaction. */
    readonly publication: PublicationTransaction;
}

/** What was checked under the locks: the listings as they are, and the plan the owner accepted. */
export interface CheckedConversion {
    readonly source: ConversionSource;
    readonly plan: ConversionPlan;
}

/** How many rows of each kind were created or moved. It is stored in `result`. */
export type ConversionResultCounts = Record<string, number>;

/** What every step reads. */
export interface ApplyConversionContext extends LockedConversionTransaction {
    readonly actor: Actor;
    /** The conversion, read with its row locked. */
    readonly conversion: SelectAccommodationConversion;
    readonly clock: Clock;
    /** Set by the first step. Read it with {@link checkedConversion}. */
    checked?: CheckedConversion;
    /** The photo caps of the owner. Only a merge brings more photos to a gallery, so only it has them. */
    readonly photoCaps?: ConversionPhotoCaps;
    readonly counts: ConversionResultCounts;
}

/** The name of each step, in the order of docs/06 section 8. */
export type ApplyConversionStepName =
    | 'check'
    | 'merge-support'
    | 'cap'
    | 'snapshot'
    | 'units'
    | 'target-data'
    | 'calendars'
    | 'media'
    | 'amenities-and-faqs'
    | 'reviews'
    | 'conversations'
    | 'related-records'
    | 'retire-sources'
    | 'publish'
    | 'recompute'
    | 'alerts'
    | 'finish';

/**
 * One step of the application. `STALE` stops it: the plan has to be prepared again. Only a step
 * that runs before any write may answer it, because what is written stays.
 */
export interface ApplyConversionStep {
    readonly name: ApplyConversionStepName;
    readonly run: (ctx: ApplyConversionContext) => Promise<void> | Promise<'FRESH' | 'STALE'>;
}

/** What the API gives the application. */
export interface ApplyConversionPorts {
    /** Runs `work` in a transaction that holds the publication lock of the owner. */
    readonly runLocked: <T>(
        args: { readonly ownerId: string },
        work: (locked: LockedConversionTransaction) => Promise<T>
    ) => Promise<T>;
    /** Reads the photo caps, before the transaction: it takes a connection of its own. */
    readonly readPhotoCaps: ReadConversionPhotoCaps;
    readonly clock: Clock;
}

/**
 * What the first step read. It throws when a step runs before that one.
 *
 * @param ctx - The context of the application
 */
export function checkedConversion(ctx: ApplyConversionContext): CheckedConversion {
    if (!ctx.checked) throw new Error('The conversion was not checked yet');
    return ctx.checked;
}
