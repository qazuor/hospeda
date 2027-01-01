import { UNLIMITED_LIMIT_VALUE, VerticalEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    DAILY_COVERAGE_RECONCILER_JOB,
    runDailyCoverageReconciler
} from '../../src/publication/coverage-reconciler';
import type { ReconcilerPorts } from '../../src/publication/coverage-reconciler-types';
import type {
    PublicationTransaction,
    PublicationVertical
} from '../../src/publication/publication-types';

const NO_UNIT = { published: 0, stored: 0, usingCap: 0, hiddenListings: 0 } as const;
const NO_UNITS = { COMPLEX: NO_UNIT, HOTEL: NO_UNIT } as const;

function ports(overrides: Partial<ReconcilerPorts> = {}) {
    const ping = vi.fn(async () => {});
    const invalidate = vi.fn(async () => {});
    const base: ReconcilerPorts = {
        population: {
            listOwnerVerticals: vi.fn(async () => ({ items: [], next: null })),
            listPartnerUsers: vi.fn(async () => ({ items: [], next: null }))
        },
        reader: {
            summarize: vi.fn(async () => ({
                published: 0,
                publishedAnyFamily: 0,
                unpublishedByBilling: 0,
                archived: 0,
                archivedReturnable: 0,
                units: NO_UNITS
            }))
        },
        liveLimit: vi.fn(async () => 2),
        liveLimits: vi.fn(async () => ({ listing: 2, units: { COMPLEX: 0, HOTEL: 0 } })),
        unitDerived: {
            listListingIds: vi.fn(async () => []),
            recompute: vi.fn(async () => ({ changed: false }))
        },
        unitPhotos: { archiveSurplus: vi.fn(async () => ({ archived: 0 })) },
        billing: { coverage: vi.fn(async () => ({ covered: true, sources: [] })) },
        presence: {
            liveKeys: vi.fn(async () => []),
            cachedKeys: vi.fn(async () => null),
            invalidate
        },
        unitOfWork: {
            runLocked: async (_key, work) =>
                work({
                    readListing: async () => null,
                    readRetentionListing: async () => null,
                    readArchiveOrigins: async () => new Map(),
                    listByOwner: async () => [],
                    readIncompleteListingIds: async () => new Map(),
                    readDeclaredPublishLimit: async () => 2,
                    readPublicationInstants: async () => new Map(),
                    stampInactiveSince: async () => {},
                    setPublicationStatus: async () => false,
                    insertStatusChangedEvent: async () => {},
                    countPublished: async () => 0,
                    enqueueRestitutionNotice: async () => {}
                } as unknown as PublicationTransaction)
        },
        afterCommit: {
            emitCoverageChanged: async () => {},
            invalidateUser: async () => {},
            revalidate: async () => {}
        },
        clock: { now: () => new Date('2026-10-11T00:00:00Z') },
        monitor: { ping }
    };
    return { ports: { ...base, ...overrides }, ping, invalidate };
}

describe('TEST:V6:7 daily coverage reconciler', () => {
    it.each([
        {
            label: 'PB2 coverage loss',
            covered: false,
            published: 2,
            publishedAnyFamily: 2,
            unpublishedByBilling: 0,
            limit: null,
            archived: 0,
            archivedReturnable: 0
        },
        {
            label: 'PB2 coverage loss of complexes and hotels only (HOS-55)',
            covered: false,
            published: 0,
            publishedAnyFamily: 1,
            unpublishedByBilling: 0,
            limit: null,
            archived: 0,
            archivedReturnable: 0
        },
        {
            label: 'PB2 surplus',
            covered: true,
            published: 3,
            publishedAnyFamily: 3,
            unpublishedByBilling: 0,
            limit: 2,
            archived: 0,
            archivedReturnable: 0
        },
        {
            label: 'PB3 restoration',
            covered: true,
            published: 1,
            publishedAnyFamily: 1,
            unpublishedByBilling: 1,
            limit: 2,
            archived: 0,
            archivedReturnable: 0
        },
        {
            label: 'PB7 archived return',
            covered: true,
            published: 1,
            publishedAnyFamily: 1,
            unpublishedByBilling: 0,
            limit: 2,
            archived: 1,
            archivedReturnable: 1
        }
    ])('TEST:V6:7 runs the $label row after the unlocked decision', async (scenario) => {
        const pair: { readonly userId: string; readonly vertical: PublicationVertical } = {
            userId: 'owner',
            vertical: VerticalEnum.ACCOMMODATION
        };
        const h = ports({
            population: {
                listOwnerVerticals: async () => ({ items: [pair], next: null }),
                listPartnerUsers: async () => ({ items: [], next: null })
            },
            reader: {
                summarize: async () => ({
                    published: scenario.published,
                    publishedAnyFamily: scenario.publishedAnyFamily,
                    unpublishedByBilling: scenario.unpublishedByBilling,
                    archived: scenario.archived,
                    archivedReturnable: scenario.archivedReturnable,
                    units: NO_UNITS
                })
            },
            liveLimit: async () => scenario.limit,
            liveLimits: async () => ({ listing: scenario.limit, units: { COMPLEX: 0, HOTEL: 0 } }),
            billing: { coverage: async () => ({ covered: scenario.covered, sources: [] }) }
        });
        const result = await runDailyCoverageReconciler({ ports: h.ports });
        expect(result.ran).toBe(1);
        expect(result.complete).toBe(true);
    });

    it('TEST:V6:7 does not run for archived rows without a public archive origin', async () => {
        const h = ports({
            population: {
                listOwnerVerticals: async () => ({
                    items: [{ userId: 'unchanged', vertical: VerticalEnum.ACCOMMODATION }],
                    next: null
                }),
                listPartnerUsers: async () => ({ items: [], next: null })
            },
            reader: {
                summarize: async () => ({
                    published: 2,
                    publishedAnyFamily: 2,
                    unpublishedByBilling: 0,
                    archived: 2,
                    archivedReturnable: 0,
                    units: NO_UNITS
                })
            }
        });
        const result = await runDailyCoverageReconciler({ ports: h.ports });
        expect(result).toMatchObject({ complete: true, pinged: true, ran: 0 });
        expect(h.ping).toHaveBeenCalledWith({ job: DAILY_COVERAGE_RECONCILER_JOB });
    });

    it('continues after a pair fails and withholds the ping', async () => {
        const pair: { readonly userId: string; readonly vertical: PublicationVertical } = {
            userId: 'u1',
            vertical: VerticalEnum.ACCOMMODATION
        };
        const page = vi.fn(
            async ({ after }: { readonly after: typeof pair | null; readonly limit: number }) =>
                after ? { items: [], next: null } : { items: [pair], next: null }
        );
        const h = ports({
            population: {
                listOwnerVerticals: page,
                listPartnerUsers: async () => ({ items: [], next: null })
            },
            reader: {
                summarize: async () => {
                    throw new Error('read failed');
                }
            }
        });
        const result = await runDailyCoverageReconciler({ ports: h.ports });
        expect(result).toMatchObject({ complete: false, pinged: false, pairsRead: 1 });
        expect(result.failures).toHaveLength(1);
        expect(h.ping).not.toHaveBeenCalled();
    });

    it('invalidates only cached Partner entries whose live presence keys differ', async () => {
        const h = ports({
            population: {
                listOwnerVerticals: async () => ({ items: [], next: null }),
                listPartnerUsers: async () => ({ items: ['diff', 'same', 'miss'], next: null })
            },
            presence: {
                liveKeys: async ({ userId }) => (userId === 'diff' ? ['partner_public_page'] : []),
                cachedKeys: async ({ userId }) =>
                    userId === 'miss' ? null : userId === 'diff' ? [] : [],
                invalidate: hInvalidate
            }
        });
        function hInvalidate() {
            return Promise.resolve();
        }
        const result = await runDailyCoverageReconciler({ ports: h.ports });
        expect(result).toMatchObject({ partnerChecked: 3, partnerInvalidated: 1 });
    });

    it('counts paginated owners and tolerates a failed monitor ping', async () => {
        const pair: { readonly userId: string; readonly vertical: PublicationVertical } = {
            userId: 'u1',
            vertical: VerticalEnum.VENUE
        };
        let calls = 0;
        const h = ports({
            population: {
                listOwnerVerticals: async () =>
                    ++calls === 1 ? { items: [pair], next: pair } : { items: [], next: null },
                listPartnerUsers: async () => ({ items: [], next: null })
            },
            monitor: {
                ping: async () => {
                    throw new Error('monitor offline');
                }
            }
        });
        const result = await runDailyCoverageReconciler({ ports: h.ports });
        expect(result).toMatchObject({ pairsRead: 1, complete: true, pinged: false });
    });

    it.each([
        { label: 'more units than the cap', units: { published: 3, usingCap: 3 }, cap: 2, runs: 1 },
        { label: 'units without a cap in the plan', units: { published: 1 }, cap: 0, runs: 1 },
        { label: 'stored units and room', units: { stored: 1, usingCap: 1 }, cap: 2, runs: 1 },
        { label: 'stored units and no room', units: { stored: 1, usingCap: 2 }, cap: 2, runs: 0 },
        { label: 'a hidden listing and room', units: { hiddenListings: 1 }, cap: 2, runs: 1 },
        {
            label: 'an unlimited cap',
            units: { published: 9, usingCap: 9 },
            cap: UNLIMITED_LIMIT_VALUE,
            runs: 0
        },
        {
            label: 'an unlimited cap with stored units',
            units: { stored: 1 },
            cap: UNLIMITED_LIMIT_VALUE,
            runs: 1
        },
        { label: 'units within the cap', units: { published: 2, usingCap: 2 }, cap: 2, runs: 0 }
    ])('HOS-55 $label: recalculates $runs times', async ({ units, cap, runs }) => {
        const pair = { userId: 'owner', vertical: VerticalEnum.ACCOMMODATION } as const;
        for (const family of ['COMPLEX', 'HOTEL'] as const) {
            const h = ports({
                population: {
                    listOwnerVerticals: async () => ({ items: [pair], next: null }),
                    listPartnerUsers: async () => ({ items: [], next: null })
                },
                reader: {
                    summarize: async () => ({
                        published: 0,
                        publishedAnyFamily: 0,
                        unpublishedByBilling: 0,
                        archived: 0,
                        archivedReturnable: 0,
                        units: { ...NO_UNITS, [family]: { ...NO_UNIT, ...units } }
                    })
                },
                liveLimits: async () => ({
                    listing: null,
                    units: { COMPLEX: 0, HOTEL: 0, [family]: cap }
                })
            });
            expect(await runDailyCoverageReconciler({ ports: h.ports })).toMatchObject({
                ran: runs,
                complete: true
            });
        }
    });

    it('HOS-55 one listing or the photo step that fails does not stop the rest', async () => {
        const pair = { userId: 'owner', vertical: VerticalEnum.ACCOMMODATION } as const;
        const recompute = vi.fn(async ({ listingId }: { readonly listingId: string }) => {
            if (listingId === 'bad') throw new Error('recompute failed');
            return { changed: true };
        });
        const revalidate = vi.fn(async () => {});
        const h = ports({
            population: {
                listOwnerVerticals: async () => ({ items: [pair], next: null }),
                listPartnerUsers: async () => ({ items: [], next: null })
            },
            unitDerived: { listListingIds: async () => ['bad', 'good'], recompute },
            unitPhotos: {
                archiveSurplus: async () => {
                    throw new Error('photos failed');
                }
            },
            afterCommit: {
                emitCoverageChanged: async () => {},
                invalidateUser: async () => {},
                revalidate
            }
        });
        const result = await runDailyCoverageReconciler({ ports: h.ports });
        expect(result).toMatchObject({ derivedFixed: 1, complete: false, pinged: false });
        expect(result.failures).toHaveLength(2);
        expect(revalidate).toHaveBeenCalledWith({
            vertical: VerticalEnum.ACCOMMODATION,
            listingIds: ['good']
        });
    });
});
