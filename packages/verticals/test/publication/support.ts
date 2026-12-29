import type { CoverageSource } from '@repo/billing-verticals-contract';
import { CoverageResponseSchema, coverageSourceClassOf } from '@repo/billing-verticals-contract';
import type { AccommodationFamily, UnitStatus } from '@repo/schemas';
import {
    PublicationStatusEnum,
    TrialStatusEnum,
    UNLIMITED_LIMIT_VALUE,
    VerticalEnum
} from '@repo/schemas';
import { expect, vi } from 'vitest';
import type {
    PublicationAfterCommit,
    PublicationListing,
    PublicationTransaction,
    PublicationUnitOfWork
} from '../../src/publication/publication-types';
import type { PublicationUnit } from '../../src/publication/unit-publication-types';

export const userId = '00000000-0000-4000-8000-000000000001';
export const listingId = '00000000-0000-4000-8000-000000000002';
export const vertical: VerticalEnum.ACCOMMODATION = VerticalEnum.ACCOMMODATION;
export const at = new Date('2026-10-10T12:00:00.000Z');
export const clock = { now: () => new Date(at) };
export const emailPseudonym = 'a'.repeat(64);
export const event = 'listing_published' as const;

export function makeHarness(
    args: {
        readonly status?: PublicationStatusEnum;
        readonly covered?: boolean;
        readonly limit?: number;
        readonly declaredLimit?: number | null;
        readonly failTransaction?: boolean;
        readonly trialAvailable?: boolean;
        readonly setReturnsFalse?: boolean;
        /** Listings whose status write answers "not changed" (HOS-1810, a deleted row). */
        readonly setReturnsFalseFor?: readonly string[];
        /**
         * HOS-1810 one-address rule as `setPublicationStatus` applies it: a move into
         * PUBLISHED answers "not changed" when another non-exempt PUBLISHED listing of
         * the owner holds the same non-null key.
         */
        readonly locations?: ReadonlyMap<
            string,
            { readonly key: string | null; readonly exempt: boolean }
        >;
        /** The owner's listings; `family` defaults to `SINGLE` (HOS-55). */
        readonly listings?: readonly (Omit<PublicationListing, 'family'> & {
            readonly family?: AccommodationFamily;
        })[];
        /** Family of the listing `readListing` answers; `SINGLE` by default. */
        readonly family?: AccommodationFamily;
        /** Units of the listing (HOS-55); a complex has one complete draft by default. */
        readonly units?: readonly PublicationUnit[];
        /** Units of each of the owner's `listings`; a published one has a published unit by default. */
        readonly unitsByListing?: Readonly<Record<string, readonly PublicationUnit[]>>;
        /** The cap of units of its family; unlimited by default. */
        readonly unitLimit?: number;
        /** Units that use the cap in the owner's other listings. */
        readonly unitsElsewhere?: number;
        readonly publicationInstants?: ReadonlyMap<string, Date>;
        readonly incompleteListingIds?: readonly string[];
        /** What a listing is missing, when it matters; `incompleteListingIds` lack their photo. */
        readonly missingByListing?: Readonly<Record<string, readonly string[]>>;
        readonly sources?: readonly CoverageSource[];
        readonly declaredEvent?: typeof event | null;
        readonly trialPlanDays?: number | null;
        readonly userHasTrialRow?: boolean;
        readonly pseudonymOwnedByOther?: boolean;
        readonly insertConflict?: 'USER_VERTICAL' | 'EMAIL_PSEUDONYM';
        readonly retention?: {
            readonly stopped: boolean;
            readonly pauseEndedAt: Date | null;
            readonly coverageLostAt?: Date | null;
        };
        readonly deletionAnnouncedAt?: Date | null;
        readonly deletionAfterDays?: number;
        readonly beforeArchiveDays?: number;
        readonly beforeDeletionDays?: number;
        readonly noticeEnqueued?: boolean;
        readonly ownerId?: string;
        readonly archiveOrigins?: ReadonlyMap<string, PublicationStatusEnum>;
        readonly moderationOrigin?:
            | import('../../src/publication/publication-types').PublicationModerationOrigin
            | null;
        readonly inactiveSince?: Date;
        readonly lastOwnerActAt?: Date | null;
        readonly retentionListingMissing?: boolean;
        readonly recordBillingCalls?: boolean;
        readonly purgeContent?: Awaited<
            ReturnType<
                import('../../src/publication/publication-types').PublicationTransaction['purgeListingContent']
            >
        >;
    } = {}
) {
    let locked = false;
    let status = args.status ?? PublicationStatusEnum.DRAFT;
    const records = args.listings ?? [
        {
            id: listingId,
            ownerId: args.ownerId ?? userId,
            publicationStatus: status,
            createdAt: at,
            inactiveSince: args.inactiveSince ?? at,
            family: args.family
        }
    ];
    const statuses = new Map(records.map((row) => [row.id, row.publicationStatus]));
    const families = new Map(records.map((row) => [row.id, row.family ?? 'SINGLE']));
    const listing: PublicationListing = {
        id: listingId,
        ownerId: args.ownerId ?? userId,
        publicationStatus: status,
        createdAt: at,
        inactiveSince: args.inactiveSince ?? at,
        family: args.family ?? 'SINGLE'
    };
    const calls: string[] = [];
    const recomputed: string[] = [];
    const defaultUnit = { outOfService: false, firstPublishedAt: null, missing: [] } as const;
    const unitsByListing = new Map<string, PublicationUnit[]>(
        records
            .filter((row) => (row.family ?? 'SINGLE') !== 'SINGLE')
            .map((row) => [
                row.id,
                row.publicationStatus === PublicationStatusEnum.PUBLISHED
                    ? [{ ...defaultUnit, id: `unit-${row.id}`, status: 'PUBLISHED' }]
                    : []
            ])
    );
    if (args.units || listing.family !== 'SINGLE')
        unitsByListing.set(listingId, [
            ...(args.units ?? [{ ...defaultUnit, id: 'unit', status: 'DRAFT' as const }])
        ]);
    for (const [id, own] of Object.entries(args.unitsByListing ?? {}))
        unitsByListing.set(id, [...own]);
    const allUnits = () => [...unitsByListing.values()].flat();
    const ownerActReads: Parameters<PublicationTransaction['readLastOwnerActAt']>[0][] = [];
    const statusWrites: Parameters<PublicationTransaction['setPublicationStatus']>[0][] = [];
    const statusEvents: Parameters<PublicationTransaction['insertStatusChangedEvent']>[0][] = [];
    const stampWrites: Parameters<PublicationTransaction['stampInactiveSince']>[0][] = [];
    let openFixRequest:
        | import('../../src/publication/publication-types').PublicationFixRequest
        | null = null;
    const listingNotices: Parameters<PublicationTransaction['enqueueListingNotice']>[0][] = [];
    const retentionNotices: Parameters<PublicationTransaction['enqueueRetentionNotice']>[0][] = [];
    const restitutionNotices: Parameters<PublicationTransaction['enqueueRestitutionNotice']>[0][] =
        [];
    const insertedRows: unknown[] = [];
    const sources =
        args.sources ??
        (args.covered === false
            ? []
            : [
                  {
                      type: 'SUBSCRIPTION' as const,
                      reference: { kind: 'PLAN_VERSION' as const, planVersionId: listingId },
                      scope: 'VERTICAL' as const,
                      target: null,
                      since: at,
                      until: 'NO_KNOWN_DATE' as const,
                      charged: false,
                      floor: null
                  }
              ]);
    const tx: PublicationTransaction = {
        async lockUnits(input) {
            expect(locked).toBe(true);
            calls.push('lockUnits');
            return [...(unitsByListing.get(input.listingId) ?? [])];
        },
        async countPublishedUnits(input) {
            expect(input).toEqual({
                ownerId: listing.ownerId,
                family: listing.family,
                exceptListingId: listingId
            });
            return args.unitsElsewhere ?? 0;
        },
        async readUnitLimit() {
            return args.unitLimit ?? UNLIMITED_LIMIT_VALUE;
        },
        async writeUnitStatuses({ unitIds, status: next }) {
            calls.push(`units:${next}`);
            for (const [id, own] of unitsByListing)
                unitsByListing.set(
                    id,
                    own.map((unit) =>
                        unitIds.includes(unit.id) ? { ...unit, status: next } : unit
                    )
                );
        },
        async recomputeDerivedFields(input) {
            calls.push(`recompute:${statuses.get(input.listingId) ?? status}`);
            recomputed.push(input.listingId);
        },
        async findActivationEvent() {
            return args.declaredEvent === undefined ? event : args.declaredEvent;
        },
        async findTrialPlan() {
            if (args.trialPlanDays === null) return null;
            return {
                planId: listingId,
                planVersionId: listingId,
                trialDays: args.trialPlanDays ?? 14
            };
        },
        async findSellableCurrentVersions() {
            return [
                {
                    id: listingId,
                    planId: listingId,
                    vertical,
                    rank: 1,
                    sellable: true,
                    current: true
                }
            ];
        },
        async findTrialOfUser() {
            return args.userHasTrialRow || args.trialAvailable === false ? { id: listingId } : null;
        },
        async findTrialByPseudonym() {
            return args.pseudonymOwnedByOther
                ? { userId: '00000000-0000-4000-8000-000000000009' }
                : null;
        },
        async insertTrial({ row }) {
            insertedRows.push(row);
            calls.push(row.status === TrialStatusEnum.TRIAL_ACTIVE ? 'trial' : 'consumedTrial');
            if (args.insertConflict) return { inserted: false, conflict: args.insertConflict };
            return { inserted: true };
        },
        async scheduleExpiryCampaign() {
            calls.push('campaign');
        },
        async readListing() {
            expect(locked).toBe(true);
            calls.push('read');
            return { ...listing, publicationStatus: statuses.get(listingId) ?? status };
        },
        async readIncompleteListingIds({ listingIds }) {
            const incomplete = new Set(args.incompleteListingIds ?? []);
            return new Map<string, readonly string[]>(
                listingIds.flatMap((id) => {
                    const missing =
                        args.missingByListing?.[id] ??
                        (incomplete.has(id) ? ['featured image'] : undefined);
                    return missing ? [[id, missing] as const] : [];
                })
            );
        },
        async readRetentionListing() {
            expect(locked).toBe(true);
            calls.push('readRetention');
            if (args.retentionListingMissing) return null;
            return {
                ...listing,
                publicationStatus: statuses.get(listingId) ?? status,
                deletionAnnouncedAt: args.deletionAnnouncedAt ?? null,
                deadlinesVersion: 1,
                deadlines: {
                    archiveAfterDays: 90,
                    deletionAfterDays: args.deletionAfterDays ?? 180,
                    draftArchiveMonths: 3
                }
            };
        },
        async readLastOwnerActAt(input) {
            expect(locked).toBe(true);
            ownerActReads.push(input);
            return args.lastOwnerActAt ?? null;
        },
        async readRetentionNoticeDeadlines() {
            expect(locked).toBe(true);
            return {
                beforeArchiveDays: args.beforeArchiveDays ?? 15,
                beforeDeletionDays: args.beforeDeletionDays ?? 15
            };
        },
        async readArchiveOrigins({ listingIds }) {
            calls.push('archiveOrigins');
            return new Map(
                listingIds.flatMap((id) =>
                    args.archiveOrigins?.has(id)
                        ? [[id, args.archiveOrigins.get(id)!] as const]
                        : []
                )
            );
        },
        async readModerationOrigin() {
            calls.push('moderationOrigin');
            return args.moderationOrigin ?? null;
        },
        async purgeListingContent() {
            calls.push('purgeListingContent');
            return (
                args.purgeContent ?? {
                    markedMedia: [],
                    markedCalendar: [],
                    closedAlerts: [],
                    closedFixRequestId: null
                }
            );
        },
        async readOpenFixRequest() {
            calls.push('readOpenFixRequest');
            return openFixRequest;
        },
        async openFixRequest(input) {
            calls.push('openFixRequest');
            if (openFixRequest) return { opened: false, reason: 'ALREADY_OPEN' };
            openFixRequest = {
                id: listingId,
                reason: input.reason,
                suggestedDate: input.suggestedDate,
                openedAt: input.openedAt,
                openedById: input.openedById,
                ownerReportedFixedAt: null
            };
            return { opened: true, id: listingId };
        },
        async closeOpenFixRequest() {
            calls.push('closeOpenFixRequest');
            if (!openFixRequest) return null;
            openFixRequest = null;
            return { id: listingId };
        },
        async insertFixRequestEvent() {
            calls.push('fixRequestEvent');
        },
        async countPublished({ families: counted }) {
            return [...statuses].filter(
                ([id, current]) =>
                    current === PublicationStatusEnum.PUBLISHED &&
                    (counted === 'ANY' || (families.get(id) ?? 'SINGLE') === 'SINGLE')
            ).length;
        },
        async listByOwner() {
            expect(locked).toBe(true);
            calls.push('list');
            return records.map((row) => ({
                ...row,
                family: row.family ?? ('SINGLE' as const),
                publicationStatus: statuses.get(row.id) ?? row.publicationStatus
            }));
        },
        async readPublishLimit() {
            return args.limit ?? 1;
        },
        async readDeclaredPublishLimit() {
            calls.push('declaredLimit');
            return args.declaredLimit === undefined ? (args.limit ?? 1) : args.declaredLimit;
        },
        async readPublicationInstants({ listingIds }) {
            calls.push('instants');
            if (args.publicationInstants) {
                return new Map(
                    listingIds.flatMap((id) => {
                        const instant = args.publicationInstants?.get(id);
                        return instant ? [[id, instant] as const] : [];
                    })
                );
            }
            return new Map(listingIds.map((id, index) => [id, new Date(at.getTime() + index)]));
        },
        async setPublicationStatus(input) {
            const { listingId: targetId, from, to } = input;
            statusWrites.push(input);
            if (args.setReturnsFalse) return false;
            if (args.setReturnsFalseFor?.includes(targetId)) return false;
            if ((statuses.get(targetId) ?? status) !== from) return false;
            const place = args.locations?.get(targetId);
            if (to === PublicationStatusEnum.PUBLISHED && place?.key && !place.exempt) {
                const taken = [...(args.locations ?? [])].some(
                    ([otherId, other]) =>
                        otherId !== targetId &&
                        other.key === place.key &&
                        !other.exempt &&
                        statuses.get(otherId) === PublicationStatusEnum.PUBLISHED
                );
                if (taken) return false;
            }
            statuses.set(targetId, to);
            if (targetId === listingId) status = to;
            calls.push('set');
            return true;
        },
        async stampInactiveSince(input) {
            stampWrites.push(input);
            calls.push('stamp');
        },
        async insertStatusChangedEvent(input) {
            statusEvents.push(input);
            calls.push('event');
        },
        async enqueueRestitutionNotice(args) {
            calls.push('enqueueRestitutionNotice');
            restitutionNotices.push(args);
        },
        async enqueueListingNotice(input) {
            calls.push('enqueueListingNotice');
            listingNotices.push(input);
        },
        async enqueueRetentionNotice(input) {
            retentionNotices.push(input);
            return { enqueued: args.noticeEnqueued ?? true };
        }
    };
    const unitOfWork: PublicationUnitOfWork = {
        async runLocked(_lock, work) {
            calls.push('lock');
            locked = true;
            const result = await work(tx);
            if (args.failTransaction) {
                restitutionNotices.splice(0);
                throw new Error('rollback');
            }
            locked = false;
            calls.push('commit');
            return result;
        }
    };
    const billing = {
        coverage: vi.fn(async () => {
            if (args.recordBillingCalls) calls.push('coverage');
            return CoverageResponseSchema.parse({
                covered: sources.some(
                    (source) => coverageSourceClassOf({ source }).sourceClass === 'TITLE'
                ),
                sources
            });
        }),
        retentionStopped: vi.fn(async () => {
            calls.push('retentionStopped');
            return {
                ...(args.retention ?? { stopped: false, pauseEndedAt: null }),
                coverageLostAt: args.retention?.coverageLostAt ?? null
            };
        })
    };
    const afterCommit: PublicationAfterCommit = {
        emitCoverageChanged: vi.fn(async () => {
            calls.push('coverageNotice');
        }),
        invalidateUser: vi.fn(async () => {
            calls.push('invalidate');
        }),
        revalidate: vi.fn(async () => {
            calls.push('revalidate');
        })
    };
    const retentionAfterCommit = {
        emitListingPurged: vi.fn(async () => {
            calls.push('emitListingPurged');
        }),
        deleteRemoteMedia: vi.fn(async () => {
            calls.push('deleteRemoteMedia');
        }),
        revokeCalendarConnection: vi.fn(async () => {
            calls.push('revokeCalendarConnection');
        })
    };
    return {
        unitOfWork,
        billing,
        afterCommit,
        retentionAfterCommit,
        calls,
        ownerActReads,
        statusWrites,
        statusEvents,
        stampWrites,
        insertedRows,
        restitutionNotices,
        listingNotices,
        retentionNotices,
        getStatus: () => status,
        /** Ids of the units in each status, in order. */
        unitsIn: (wanted: UnitStatus) =>
            allUnits()
                .filter((unit) => unit.status === wanted)
                .map(({ id }) => id),
        /** Listings whose derived fields were recomputed, in order. */
        recomputed,
        statusOf: (id: string) => statuses.get(id)
    };
}
