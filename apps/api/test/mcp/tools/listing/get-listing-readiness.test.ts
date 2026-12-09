/**
 * HOS-2912 (HOS-2922 AC-15) - what `get_listing` reports about photos, the
 * calendar and publish readiness. The completeness meter and the calendar model
 * are mocked at their module boundary; the projection around them is real.
 *
 * @module test/mcp/tools/listing/get-listing-readiness
 */

import { VerticalEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    evaluate: vi.fn(),
    range: vi.fn()
}));

vi.mock('../../../../src/services/listing-publication/listing-publish-completeness', () => ({
    evaluateListingPublishCompleteness: mocks.evaluate
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    accommodationOccupancyModel: { findByAccommodationAndRange: mocks.range }
}));

import { buildListingReadiness } from '../../../../src/mcp/tools/listing/get-listing-readiness';
import { injectClock } from '../../../../src/utils/clock';

const ID = '9a1f5c2e-6b7d-4e8f-a0b1-c2d3e4f5a6b7';
const image = (url: string) => ({ url });
const row = (media: unknown) => ({ id: ID, media }) as never;

describe('buildListingReadiness', () => {
    beforeAll(() => {
        injectClock({ clock: { now: () => new Date('2026-12-08T15:00:00Z') } });
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.evaluate.mockResolvedValue({ complete: true, missing: [] });
        mocks.range.mockResolvedValue([]);
    });

    it('should report zero photos and a missing photos section for a bare listing (AC-15)', async () => {
        mocks.evaluate.mockResolvedValue({ complete: false, missing: ['mainImage'] });

        const result = await buildListingReadiness({
            row: row(undefined),
            vertical: VerticalEnum.ACCOMMODATION
        });

        expect(result.photos).toEqual({ count: 0, hasMain: false });
        expect(result.publishReadiness).toEqual({
            complete: false,
            missing: [{ item: 'mainImage', section: 'photos' }]
        });
    });

    it('should count the main photo and the gallery', async () => {
        const result = await buildListingReadiness({
            row: row({ featuredImage: image('a'), gallery: [image('b'), image('c')] }),
            vertical: VerticalEnum.VENUE
        });

        expect(result.photos).toEqual({ count: 3, hasMain: true });
    });

    it('should count a gallery with no main photo as having no main one', async () => {
        const result = await buildListingReadiness({
            row: row({ gallery: [image('b')] }),
            vertical: VerticalEnum.EXPERIENCE
        });

        expect(result.photos).toEqual({ count: 1, hasMain: false });
    });

    it('should name the editor section of a venue gap', async () => {
        mocks.evaluate.mockResolvedValue({ complete: false, missing: ['media.featuredImage'] });

        const result = await buildListingReadiness({
            row: row({}),
            vertical: VerticalEnum.VENUE
        });

        expect(result.publishReadiness?.missing).toEqual([
            { item: 'media.featuredImage', section: 'media' }
        ]);
    });

    it('should hand the completeness meter the vertical and the composed media', async () => {
        const media = { featuredImage: image('a') };

        await buildListingReadiness({ row: row(media), vertical: VerticalEnum.VENUE });

        expect(mocks.evaluate).toHaveBeenCalledWith(
            expect.objectContaining({ vertical: VerticalEnum.VENUE, media })
        );
    });

    /** Makes the model answer like the real one: rows with `from <= date < to`. */
    function givenOccupancyDays(days: readonly string[]) {
        mocks.range.mockImplementation(async ({ from, to }: { from: string; to: string }) =>
            days.filter((date) => date >= from && date < to).map((date) => ({ date }))
        );
    }

    it('should say there are no blocked or occupied days when the calendar is empty', async () => {
        givenOccupancyDays([]);

        const result = await buildListingReadiness({
            row: row({}),
            vertical: VerticalEnum.ACCOMMODATION
        });

        expect(result.calendar).toEqual({ hasFutureBlockedOrOccupiedDays: false });
    });

    it('should not count a past-only calendar (only today on counts)', async () => {
        givenOccupancyDays(['2026-12-07', '2025-01-01']);

        const result = await buildListingReadiness({
            row: row({}),
            vertical: VerticalEnum.ACCOMMODATION
        });

        expect(result.calendar).toEqual({ hasFutureBlockedOrOccupiedDays: false });
    });

    it('should count a day from today on, and read from today in Argentina', async () => {
        givenOccupancyDays(['2026-12-08']);

        const result = await buildListingReadiness({
            row: row({}),
            vertical: VerticalEnum.ACCOMMODATION
        });

        expect(result.calendar).toEqual({ hasFutureBlockedOrOccupiedDays: true });
        expect(mocks.range).toHaveBeenCalledWith({
            accommodationId: ID,
            from: '2026-12-08',
            to: expect.any(String)
        });
    });

    it('should not report a calendar for a venue or an experience', async () => {
        const result = await buildListingReadiness({
            row: row({}),
            vertical: VerticalEnum.VENUE
        });

        expect(result).not.toHaveProperty('calendar');
        expect(mocks.range).not.toHaveBeenCalled();
    });

    it('should leave a block null instead of failing when it cannot be read', async () => {
        mocks.evaluate.mockRejectedValue(new Error('db down'));
        mocks.range.mockRejectedValue(new Error('db down'));

        const result = await buildListingReadiness({
            row: row({ featuredImage: image('a') }),
            vertical: VerticalEnum.ACCOMMODATION
        });

        expect(result).toEqual({
            photos: { count: 1, hasMain: true },
            calendar: null,
            publishReadiness: null
        });
    });
});
