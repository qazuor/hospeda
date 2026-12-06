import { ACCOMMODATION_VIDEO_MAX_BYTES } from '@repo/media';
import { buildMp4, InMemoryImageProvider } from '@repo/media/test-utils';
import { describe, expect, it, vi } from 'vitest';
import {
    deleteAccommodationVideo,
    isRemovalAcknowledged,
    runVideoCleanup,
    UPLOAD_ENDED_GRACE_MS,
    UPLOAD_HARD_CEILING_MS,
    uploadAccommodationVideo,
    type VideoAssetRow,
    type VideoAssetStore
} from '../../../src/services/accommodation-video/accommodation-video.service';

const LISTING = '6f1c8b2e-5a43-4f3a-9d3e-0c9b6d0a1111';
const OTHER_LISTING = '6f1c8b2e-5a43-4f3a-9d3e-0c9b6d0a2222';
const FOLDER = 'hospeda/test/accommodations/x';

/** In-memory store honouring the single live slot, like the partial unique index. */
function createStore(
    options: {
        failMarkReady?: boolean;
        /** markReady COMMITS, then its response is lost (throws). */
        lostMarkReadyResponse?: boolean;
        failQueueWrite?: boolean;
    } = {}
) {
    const rows = new Map<
        string,
        VideoAssetRow & {
            deleted: boolean;
            pending: boolean;
            providerDeleted: boolean;
            updatedAt: Date;
        }
    >();
    let seq = 0;
    const store: VideoAssetStore = {
        async reserveSlot({ accommodationId, providerPublicId }) {
            for (const r of rows.values()) {
                if (r.accommodationId === accommodationId && !r.deleted) return null;
            }
            seq += 1;
            const row = {
                id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
                accommodationId,
                providerPublicId,
                processingState: 'RESERVED' as const,
                moderationState: 'PENDING' as const,
                bytes: null,
                durationMs: null,
                width: null,
                height: null,
                rejectionReason: null,
                createdAt: new Date(0),
                updatedAt: new Date(0),
                uploadEndedAt: null,
                deletedAt: null,
                providerDeletionPendingAt: null,
                deleted: false,
                pending: false,
                providerDeleted: false
            };
            rows.set(row.id, row);
            return row;
        },
        async markReady(input) {
            if (options.failMarkReady) throw new Error('db down');
            const row = rows.get(input.id);
            if (!row) return null;
            Object.assign(row, { processingState: 'READY', uploadEndedAt: new Date(0), ...input });
            if (options.lostMarkReadyResponse) throw new Error('response lost');
            return row;
        },
        async markFailedAndQueueCleanup({ id }) {
            if (options.failQueueWrite) throw new Error('queue write failed');
            // Compare-and-set on RESERVED, like the model.
            const row = rows.get(id);
            if (!row || row.processingState !== 'RESERVED' || row.deleted) return null;
            Object.assign(row, {
                processingState: 'FAILED',
                uploadEndedAt: new Date(0),
                deleted: true,
                pending: true
            });
            return row;
        },
        async softDeleteAndQueueCleanup({ id, accommodationId }) {
            const row = rows.get(id);
            if (!row || row.deleted || row.accommodationId !== accommodationId) return null;
            Object.assign(row, { deleted: true, pending: true });
            return row;
        },
        async markProviderDeleted({ id }) {
            const row = rows.get(id);
            if (row) row.providerDeleted = true;
        },
        async listCleanupBatch({ limit, staleBefore }) {
            // Snapshots, like a SELECT: a later write must not rewrite what was listed.
            return [...rows.values()]
                .filter(
                    (r) =>
                        !r.providerDeleted &&
                        (r.pending ||
                            (r.processingState === 'RESERVED' &&
                                !r.deleted &&
                                r.createdAt.getTime() < staleBefore.getTime()))
                )
                .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime())
                .slice(0, limit)
                .map((r) => ({
                    ...r,
                    deletedAt: r.deleted ? new Date(0) : null,
                    providerDeletionPendingAt: r.pending ? new Date(0) : null
                }));
        },
        async recordCleanupAttempt({ id, attemptedAt }) {
            const row = rows.get(id);
            if (row) row.updatedAt = attemptedAt;
        },
        async queueStaleReservations({ ids, staleBefore }) {
            // Compare-and-set, like the model: only a row still RESERVED and old enough.
            const claimed: string[] = [];
            for (const id of ids) {
                const row = rows.get(id);
                if (
                    row &&
                    row.processingState === 'RESERVED' &&
                    !row.deleted &&
                    row.createdAt.getTime() < staleBefore.getTime()
                ) {
                    Object.assign(row, { processingState: 'FAILED', deleted: true, pending: true });
                    claimed.push(id);
                }
            }
            return claimed;
        }
    };
    return { store, rows };
}

const run = (
    overrides: Partial<Parameters<typeof uploadAccommodationVideo>[0]> & { buffer?: Buffer },
    ctx = createStore(),
    provider = new InMemoryImageProvider()
) => {
    let n = 0;
    return {
        ...ctx,
        provider,
        result: uploadAccommodationVideo({
            accommodationId: LISTING,
            buffer: buildMp4({ durationSeconds: 30 }),
            declaredType: 'video/mp4',
            folder: FOLDER,
            newToken: () => `t${++n}`,
            provider,
            store: ctx.store,
            ...overrides
        })
    };
};

describe('uploadAccommodationVideo', () => {
    it('accepts a valid MP4 and leaves it READY, awaiting review', async () => {
        const { result, provider } = run({});
        const outcome = await result;
        expect(outcome.ok).toBe(true);
        if (outcome.ok) {
            expect(outcome.data.processingState).toBe('READY');
            expect(outcome.data.moderationState).toBe('PENDING');
            expect(provider.size).toBe(1);
        }
    });

    it('accepts exactly 60 seconds and refuses 61', async () => {
        expect((await run({ buffer: buildMp4({ durationSeconds: 60 }) }).result).ok).toBe(true);
        const over = await run({ buffer: buildMp4({ durationSeconds: 61 }) }).result;
        expect(over).toMatchObject({ ok: false, reason: 'DURATION_TOO_LONG' });
    });

    it('refuses files above the byte cap without touching the provider', async () => {
        const provider = new InMemoryImageProvider();
        const over = await run(
            { buffer: Buffer.alloc(ACCOMMODATION_VIDEO_MAX_BYTES + 1) },
            createStore(),
            provider
        ).result;
        expect(over).toMatchObject({ ok: false, status: 413, reason: 'FILE_TOO_LARGE' });
        expect(provider.size).toBe(0);
    });

    it('refuses a spoofed MIME, a non MP4 body, a corrupt MP4 and an absent duration', async () => {
        expect(await run({ declaredType: 'video/quicktime' }).result).toMatchObject({
            reason: 'INVALID_TYPE'
        });
        expect(await run({ buffer: Buffer.from('GIF89a'.padEnd(64, 'x')) }).result).toMatchObject({
            reason: 'INVALID_TYPE'
        });
        const full = buildMp4({ padBytes: 100 });
        expect(await run({ buffer: full.subarray(0, full.length - 40) }).result).toMatchObject({
            reason: 'CORRUPT_FILE'
        });
        expect(await run({ buffer: buildMp4({ withMvhd: false }) }).result).toMatchObject({
            reason: 'DURATION_UNKNOWN'
        });
    });

    it('refuses oversized dimensions and several video tracks', async () => {
        expect(await run({ buffer: buildMp4({ width: 3840, height: 2160 }) }).result).toMatchObject(
            { reason: 'RESOLUTION_TOO_LARGE' }
        );
        expect(await run({ buffer: buildMp4({ secondVideoTrack: true }) }).result).toMatchObject({
            reason: 'MULTIPLE_VIDEO_TRACKS'
        });
    });

    it('reserves the slot BEFORE any provider call, and a refused slot never reaches the provider', async () => {
        // The store is scripted, not stateful: the one-video rule itself lives in the database
        // (partial unique index, see the model integration test). What the SERVICE owes is the
        // order of operations and the mapping of a refused reservation.
        const calls: string[] = [];
        const provider = new InMemoryImageProvider();
        const upload = vi.spyOn(provider, 'upload').mockImplementation(async () => {
            calls.push('provider.upload');
            throw new Error('must not be reached for the refused upload');
        });
        const ctx = createStore();
        let reservations = 0;
        const scripted = {
            ...ctx.store,
            reserveSlot: async (input: Parameters<typeof ctx.store.reserveSlot>[0]) => {
                reservations += 1;
                calls.push(`reserve#${reservations}`);
                // The first caller wins the slot, every later one is refused.
                return reservations === 1 ? ctx.store.reserveSlot(input) : null;
            }
        };
        upload.mockImplementationOnce(async () => {
            calls.push('provider.upload');
            return {
                url: 'https://x',
                publicId: `${FOLDER}/video/t1`,
                width: 1280,
                height: 720,
                durationSeconds: 30
            };
        });

        const [winner, loser] = await Promise.all([
            run({ store: scripted }, ctx, provider).result,
            run({ store: scripted }, ctx, provider).result
        ]);

        expect(winner.ok).toBe(true);
        expect(loser).toMatchObject({ ok: false, status: 409, reason: 'VIDEO_QUOTA_REACHED' });
        expect(upload).toHaveBeenCalledTimes(1);
        expect(calls.indexOf('reserve#1')).toBeLessThan(calls.indexOf('provider.upload'));
        expect(calls.filter((call) => call === 'provider.upload')).toHaveLength(1);
    });

    it('releases the slot and queues cleanup when the provider upload fails, without retrying', async () => {
        const provider = new InMemoryImageProvider();
        const upload = vi.spyOn(provider, 'upload').mockRejectedValue(new Error('boom'));
        const ctx = createStore();
        const outcome = await run({}, ctx, provider).result;
        expect(outcome).toMatchObject({ ok: false, status: 502, reason: 'PROVIDER_UPLOAD_FAILED' });
        expect(upload).toHaveBeenCalledTimes(1);
        expect((await run({}, ctx, new InMemoryImageProvider()).result).ok).toBe(true);
    });

    it.each([
        ['an overlong duration', { durationSeconds: 120, width: 1280, height: 720 }],
        ['a fractional second over the cap', { durationSeconds: 60.1, width: 1280, height: 720 }],
        ['a missing duration', { durationSeconds: undefined, width: 1280, height: 720 }],
        ['oversized dimensions', { durationSeconds: 30, width: 3840, height: 2160 }],
        ['missing dimensions', { durationSeconds: 30, width: Number.NaN, height: Number.NaN }]
    ])('deletes the uploaded asset when the provider reports %s', async (_label, report) => {
        const provider = new InMemoryImageProvider();
        const real = provider.upload.bind(provider);
        vi.spyOn(provider, 'upload').mockImplementation(async (o) => ({
            ...(await real(o)),
            ...report
        }));
        const ctx = createStore();
        const outcome = await run({}, ctx, provider).result;
        expect(outcome).toMatchObject({ ok: false, reason: 'PROVIDER_VERIFICATION_FAILED' });
        expect(provider.size).toBe(0);
        expect([...ctx.rows.values()][0]).toMatchObject({ deleted: true, providerDeleted: true });
    });

    it('removes the provider asset when persistence fails after a provider success', async () => {
        const provider = new InMemoryImageProvider();
        const ctx = createStore({ failMarkReady: true });
        const outcome = await run({}, ctx, provider).result;
        expect(outcome).toMatchObject({ ok: false, reason: 'PROVIDER_UPLOAD_FAILED' });
        expect(provider.size).toBe(0);
    });
});

describe('fragmented MP4 (HOS-2033)', () => {
    it('is refused with its own typed reason and never reaches the provider', async () => {
        const provider = new InMemoryImageProvider();
        const outcome = await run({ buffer: buildMp4({ withMoof: true }) }, createStore(), provider)
            .result;
        expect(outcome).toMatchObject({ ok: false, status: 422, reason: 'FRAGMENTED_MP4' });
        expect(provider.size).toBe(0);
    });
});

describe('a failed persistence step never destroys a live or unclaimed upload (HOS-2033)', () => {
    it('leaves a READY row and its provider asset alone when markReady committed but its response was lost', async () => {
        const ctx = createStore({ lostMarkReadyResponse: true });
        const provider = new InMemoryImageProvider();
        const destroy = vi.spyOn(provider, 'delete');

        const outcome = await run({}, ctx, provider).result;

        expect(outcome).toMatchObject({ ok: false, status: 502 });
        const row = [...ctx.rows.values()][0];
        expect(row).toMatchObject({ processingState: 'READY', deleted: false, pending: false });
        expect(destroy).not.toHaveBeenCalled();
        expect(provider.size).toBe(1);
    });

    it('does not destroy the provider asset when the durable queue write throws, and keeps the row RESERVED', async () => {
        const ctx = createStore({ failMarkReady: true, failQueueWrite: true });
        const provider = new InMemoryImageProvider();
        const destroy = vi.spyOn(provider, 'delete');

        const outcome = await run({}, ctx, provider).result;

        expect(outcome).toMatchObject({ ok: false, status: 502 });
        expect(destroy).not.toHaveBeenCalled();
        expect(provider.size).toBe(1);
        expect([...ctx.rows.values()][0]).toMatchObject({
            processingState: 'RESERVED',
            deleted: false
        });
    });

    it('still destroys after a verification failure once the queue write claimed the row', async () => {
        const provider = new InMemoryImageProvider();
        const real = provider.upload.bind(provider);
        vi.spyOn(provider, 'upload').mockImplementation(async (o) => ({
            ...(await real(o)),
            durationSeconds: 999
        }));
        const ctx = createStore();

        const outcome = await run({}, ctx, provider).result;

        expect(outcome).toMatchObject({ reason: 'PROVIDER_VERIFICATION_FAILED' });
        expect(provider.size).toBe(0);
    });
});

describe('deleteAccommodationVideo and cleanup', () => {
    it('hides at once, removes the provider file and is idempotent', async () => {
        const ctx = createStore();
        const provider = new InMemoryImageProvider();
        const up = await run({}, ctx, provider).result;
        if (!up.ok) throw new Error('setup');
        const first = await deleteAccommodationVideo({
            accommodationId: LISTING,
            assetId: up.data.id,
            provider,
            store: ctx.store
        });
        const second = await deleteAccommodationVideo({
            accommodationId: LISTING,
            assetId: up.data.id,
            provider,
            store: ctx.store
        });
        expect(first).toEqual({ ok: true, data: { deleted: true, providerRemoved: true } });
        expect(second).toEqual({ ok: false, status: 404 });
        expect(provider.size).toBe(0);
    });

    it('answers 404 for an asset of another listing and leaves it untouched', async () => {
        const ctx = createStore();
        const provider = new InMemoryImageProvider();
        const up = await run({}, ctx, provider).result;
        if (!up.ok) throw new Error('setup');
        const foreign = await deleteAccommodationVideo({
            accommodationId: OTHER_LISTING,
            assetId: up.data.id,
            provider,
            store: ctx.store
        });
        expect(foreign).toEqual({ ok: false, status: 404 });
        expect(provider.size).toBe(1);
    });

    it('survives a transient provider failure: hidden now, removed by a later cleanup pass, other listings untouched', async () => {
        const ctx = createStore();
        const provider = new InMemoryImageProvider();
        const mine = await run({}, ctx, provider).result;
        const theirs = await run(
            { accommodationId: OTHER_LISTING, folder: `${FOLDER}-other` },
            ctx,
            provider
        ).result;
        if (!mine.ok || !theirs.ok) throw new Error('setup');
        const del = vi.spyOn(provider, 'delete').mockRejectedValueOnce(new Error('503'));
        const outcome = await deleteAccommodationVideo({
            accommodationId: LISTING,
            assetId: mine.data.id,
            provider,
            store: ctx.store
        });
        expect(outcome).toEqual({ ok: true, data: { deleted: true, providerRemoved: false } });
        expect(provider.has(mine.data.providerPublicId)).toBe(true);

        const summary = await runVideoCleanup({
            provider,
            store: ctx.store,
            now: new Date(),
            staleAfterMs: 3_600_000,
            batchSize: 50
        });

        expect(del).toHaveBeenCalledTimes(2);
        expect(summary).toMatchObject({ removed: 1, failed: 0 });
        expect(provider.has(mine.data.providerPublicId)).toBe(false);
        expect(provider.has(theirs.data.providerPublicId)).toBe(true);
        // A second pass finds nothing: deleted media is never resurrected.
        expect(
            await runVideoCleanup({
                provider,
                store: ctx.store,
                now: new Date(),
                staleAfterMs: 3_600_000,
                batchSize: 50
            })
        ).toMatchObject({ inspected: 0 });
    });
});

describe('cleanup never acknowledges an ambiguous upload from a "not found" (HOS-2033)', () => {
    const reserve = async (ctx: ReturnType<typeof createStore>) => {
        const row = await ctx.store.reserveSlot({
            accommodationId: LISTING,
            providerPublicId: `${FOLDER}/video/in-flight`
        });
        if (!row) throw new Error('setup');
        return row;
    };
    const pass = (
        ctx: ReturnType<typeof createStore>,
        provider: InMemoryImageProvider,
        now: Date,
        store: VideoAssetStore = ctx.store
    ) => runVideoCleanup({ provider, store, now, staleAfterMs: 0, batchSize: 10 });
    const MIN = 60_000;

    it('gives a recently ended upload the full grace even beyond the unknown-end ceiling', () => {
        expect(
            isRemovalAcknowledged({
                row: {
                    processingState: 'FAILED',
                    createdAt: new Date(0),
                    uploadEndedAt: new Date(UPLOAD_HARD_CEILING_MS - MIN)
                },
                wasPresent: false,
                now: new Date(UPLOAD_HARD_CEILING_MS)
            })
        ).toBe(false);
    });

    it.each([
        'absent',
        'failed'
    ])('advances to later work when the first row is %s', async (outcome) => {
        const ctx = createStore();
        const provider = new InMemoryImageProvider();
        const first = await reserve(ctx);
        const uploaded = await provider.upload({
            file: buildMp4(),
            folder: FOLDER,
            publicId: 'video/next',
            resourceType: 'video'
        });
        const next = await ctx.store.reserveSlot({
            accommodationId: OTHER_LISTING,
            providerPublicId: uploaded.publicId
        });
        if (!next) throw new Error('setup');
        await ctx.store.softDeleteAndQueueCleanup({ id: next.id, accommodationId: OTHER_LISTING });
        if (outcome === 'failed') {
            vi.spyOn(provider, 'delete').mockRejectedValueOnce(new Error('provider unavailable'));
        }
        const runPass = (now: Date) =>
            runVideoCleanup({ store: ctx.store, provider, now, staleAfterMs: 0, batchSize: 1 });

        expect(await runPass(new Date(MIN))).toMatchObject({ inspected: 1, removed: 0 });
        expect(await runPass(new Date(2 * MIN))).toMatchObject({ inspected: 1, removed: 1 });
        expect(ctx.rows.get(next.id)?.providerDeleted).toBe(true);
        expect(ctx.rows.get(first.id)?.providerDeleted).toBe(false);
    });

    it('keeps a RESERVED row with no recorded upload end pending, however old it looks (age is not proof)', async () => {
        const ctx = createStore();
        const provider = new InMemoryImageProvider();
        const row = await reserve(ctx);

        // Well past the old 15 minute threshold, still below the hard ceiling.
        const first = await pass(ctx, provider, new Date(20 * MIN));
        const later = await pass(ctx, provider, new Date(UPLOAD_HARD_CEILING_MS - MIN));

        expect(first).toMatchObject({ removed: 0, deferred: 1 });
        expect(later).toMatchObject({ removed: 0, deferred: 1 });
        expect(ctx.rows.get(row.id)?.providerDeleted).toBe(false);
    });

    it('acknowledges such a row only past the hard ceiling, and still issues the destroy', async () => {
        const ctx = createStore();
        const provider = new InMemoryImageProvider();
        const row = await reserve(ctx);
        const destroy = vi.spyOn(provider, 'delete');

        const summary = await pass(ctx, provider, new Date(UPLOAD_HARD_CEILING_MS + 1));

        expect(destroy).toHaveBeenCalledTimes(1);
        expect(summary).toMatchObject({ removed: 1, deferred: 0 });
        expect(ctx.rows.get(row.id)?.providerDeleted).toBe(true);
    });

    it('acknowledges a failed upload once its recorded end plus the grace has passed', async () => {
        const ctx = createStore();
        const provider = new InMemoryImageProvider();
        const row = await reserve(ctx);
        await ctx.store.markFailedAndQueueCleanup({ id: row.id });

        const tooSoon = await pass(ctx, provider, new Date(UPLOAD_ENDED_GRACE_MS - MIN));
        expect(tooSoon).toMatchObject({ removed: 0, deferred: 1 });

        const settled = await pass(ctx, provider, new Date(UPLOAD_ENDED_GRACE_MS + MIN));
        expect(settled).toMatchObject({ removed: 1, deferred: 0 });
        expect(ctx.rows.get(row.id)?.providerDeleted).toBe(true);
    });

    it('deletes a late-landing upload instead of orphaning it', async () => {
        const ctx = createStore();
        const provider = new InMemoryImageProvider();
        const row = await reserve(ctx);
        await pass(ctx, provider, new Date(MIN));
        // The slow upload finally lands after the first pass saw nothing.
        await provider.upload({
            file: buildMp4(),
            folder: FOLDER,
            publicId: 'video/in-flight',
            resourceType: 'video'
        });

        const summary = await pass(ctx, provider, new Date(2 * MIN));

        expect(summary).toMatchObject({ removed: 1 });
        expect(provider.size).toBe(0);
        expect(ctx.rows.get(row.id)?.providerDeleted).toBe(true);
    });

    it('never destroys a reservation that became READY after it was listed (compare-and-set)', async () => {
        const ctx = createStore();
        const provider = new InMemoryImageProvider();
        const row = await reserve(ctx);
        await provider.upload({
            file: buildMp4(),
            folder: FOLDER,
            publicId: 'video/in-flight',
            resourceType: 'video'
        });
        // The upload completes between the listing and the claim.
        const racing: VideoAssetStore = {
            ...ctx.store,
            listCleanupBatch: async (input) => {
                const listed = await ctx.store.listCleanupBatch(input);
                await ctx.store.markReady({
                    id: row.id,
                    bytes: 10,
                    durationMs: 30_000,
                    width: 1280,
                    height: 720
                });
                return listed;
            }
        };
        const destroy = vi.spyOn(provider, 'delete');

        const summary = await pass(ctx, provider, new Date(2 * MIN), racing);

        expect(summary).toMatchObject({ inspected: 0, removed: 0, failed: 0 });
        expect(destroy).not.toHaveBeenCalled();
        expect(provider.size).toBe(1);
        expect(ctx.rows.get(row.id)).toMatchObject({ processingState: 'READY', deleted: false });
    });

    it('still destroys a RESERVED row that was already deleted and queued for removal', async () => {
        const ctx = createStore();
        const provider = new InMemoryImageProvider();
        const row = await reserve(ctx);
        await provider.upload({
            file: buildMp4(),
            folder: FOLDER,
            publicId: 'video/in-flight',
            resourceType: 'video'
        });
        // The owner (or a purge) deleted it while the upload was still RESERVED.
        await ctx.store.softDeleteAndQueueCleanup({ id: row.id, accommodationId: LISTING });
        Object.assign(ctx.rows.get(row.id) ?? {}, { processingState: 'RESERVED' });
        const destroy = vi.spyOn(provider, 'delete');

        const summary = await pass(ctx, provider, new Date(2 * MIN));

        expect(destroy).toHaveBeenCalledTimes(1);
        expect(summary).toMatchObject({ inspected: 1, removed: 1, failed: 0 });
        expect(provider.size).toBe(0);
        expect(ctx.rows.get(row.id)?.providerDeleted).toBe(true);
    });

    it('accepts "not found" at once for a READY row, and always when the provider deleted it', () => {
        const readyRow = {
            processingState: 'READY',
            createdAt: new Date(0),
            uploadEndedAt: new Date(0)
        } as const;
        const openRow = {
            processingState: 'RESERVED',
            createdAt: new Date(0),
            uploadEndedAt: null
        } as const;
        expect(isRemovalAcknowledged({ row: readyRow, wasPresent: false, now: new Date(1) })).toBe(
            true
        );
        expect(isRemovalAcknowledged({ row: openRow, wasPresent: true, now: new Date(1) })).toBe(
            true
        );
        expect(isRemovalAcknowledged({ row: openRow, wasPresent: false, now: new Date(1) })).toBe(
            false
        );
    });

    it('owner delete of an in-flight upload stays queued on "not found"', async () => {
        const ctx = createStore();
        const provider = new InMemoryImageProvider();
        const row = await reserve(ctx);

        const outcome = await deleteAccommodationVideo({
            accommodationId: LISTING,
            assetId: row.id,
            provider,
            store: ctx.store,
            now: new Date(1_000)
        });

        expect(outcome).toEqual({ ok: true, data: { deleted: true, providerRemoved: false } });
        expect(ctx.rows.get(row.id)?.providerDeleted).toBe(false);
    });
});
