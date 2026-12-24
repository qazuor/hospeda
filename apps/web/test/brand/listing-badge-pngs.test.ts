/**
 * @file listing-badge-pngs.test.ts
 * @description HOS-3190: the PNG exports of the «Encontranos en Hospeda» badge.
 *
 * Builders that take no HTML (Wix, for one) need an image to upload, so each
 * SVG in `public/badge/` has a PNG next to it, rasterised by
 * `scripts/generate-badge-pngs.sh` at {@link LISTING_BADGE_PNG_SCALE}x. This
 * test keeps the committed files honest:
 *
 * - one PNG per theme × size the panel can offer for download, and no other
 *   file in the folder besides the SVGs;
 * - each one is a real PNG whose pixel size is exactly the scale times the
 *   size the snippet declares, read from the IHDR chunk with no dependency.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    buildListingBadgeImagePath,
    buildListingBadgePngFilename,
    buildListingBadgePngPath,
    LISTING_BADGE_PNG_SCALE,
    LISTING_BADGE_SIZE_IDS,
    LISTING_BADGE_SIZES,
    LISTING_BADGE_THEMES
} from '@/lib/badge/listing-badge';

const publicRoot = resolve(__dirname, '../../public');
const badgeDir = resolve(publicRoot, 'badge');

/** The eight bytes every PNG file starts with. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const variants = LISTING_BADGE_THEMES.flatMap((theme) =>
    LISTING_BADGE_SIZE_IDS.map((size) => ({ theme, size }))
);

/**
 * Reads the pixel size of a PNG from its header. The IHDR chunk is always the
 * first one: signature (8 bytes), chunk length (4), chunk type `IHDR` (4), then
 * width and height as big-endian 32-bit integers.
 */
function readPngHeader(input: { readonly bytes: Buffer }): {
    readonly isPng: boolean;
    readonly width: number;
    readonly height: number;
} {
    const { bytes } = input;
    const isPng =
        bytes.length >= 24 &&
        bytes.subarray(0, 8).equals(PNG_SIGNATURE) &&
        bytes.toString('ascii', 12, 16) === 'IHDR';
    return {
        isPng,
        width: isPng ? bytes.readUInt32BE(16) : 0,
        height: isPng ? bytes.readUInt32BE(20) : 0
    };
}

describe('public badge PNGs', () => {
    it('ships exactly one PNG per theme and size, next to the SVGs and nothing else', () => {
        // Arrange
        const expected = variants
            .flatMap((variant) => [
                buildListingBadgePngFilename(variant),
                buildListingBadgeImagePath(variant).replace('/badge/', '')
            ])
            .sort();
        // Act
        const actual = readdirSync(badgeDir).sort();
        // Assert
        expect(actual).toEqual(expected);
        expect(actual.filter((file) => file.endsWith('.png'))).toHaveLength(6);
    });

    it('exports at twice the intrinsic size', () => {
        expect(LISTING_BADGE_PNG_SCALE).toBe(2);
    });

    it.each(variants)('exports the $theme/$size badge at 2x its size', ({ theme, size }) => {
        // Arrange
        const bytes = readFileSync(
            resolve(publicRoot, `.${buildListingBadgePngPath({ theme, size })}`)
        );
        const { width, height } = LISTING_BADGE_SIZES[size];
        // Act
        const header = readPngHeader({ bytes });
        // Assert
        expect(header.isPng).toBe(true);
        expect(header.width).toBe(width * LISTING_BADGE_PNG_SCALE);
        expect(header.height).toBe(height * LISTING_BADGE_PNG_SCALE);
    });

    it('keeps each PNG small enough to upload anywhere', () => {
        for (const variant of variants) {
            const bytes = readFileSync(
                resolve(publicRoot, `.${buildListingBadgePngPath(variant)}`)
            );
            expect(bytes.length).toBeLessThan(40 * 1024);
        }
    });
});
