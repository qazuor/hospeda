/**
 * Helpers shared by the centre-mark decode tests (HOS-2803, T-2.2).
 *
 * The decode check is split in two files so the slow part can leave the unit suite:
 * `qr-center-logo.decode.test.ts` (one size per level, runs on every PR) and
 * `qr-center-logo.sweep.ts` (the full size x url x level sweep, run by
 * `pnpm test:qr-sweep`). Both use the code below, so the two cannot drift apart.
 *
 * Not a test file (no `.test.` in the name), so vitest does not collect it.
 *
 * @module test/utils/qr-center-logo.decode-support
 */

import {
    QR_CODE_CENTER_LOGO_DIAMETER_RATIO,
    QrCodeCenterLogoEnum,
    QrCodeErrorCorrectionLevelEnum
} from '@repo/schemas';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { renderQrPng } from '../../src/utils/qr-render.js';

/** Quiet-zone width, in modules, used by every decode render. */
export const MARGIN = 4;

/**
 * The gate's verdict, restated so the test files can be read on their own: since
 * the disc (HOS-2672) every level but L carries the mark. Pinned as a literal AND
 * checked against the real gate in the unit file, so neither can drift without
 * the other.
 */
export const LEVELS_THE_GATE_ALLOWS = [
    QrCodeErrorCorrectionLevelEnum.M,
    QrCodeErrorCorrectionLevelEnum.Q,
    QrCodeErrorCorrectionLevelEnum.H
] as const;

/** Feeds a PNG buffer to a real QR decoder. */
export function decode(buffer: Buffer): string | null {
    const png = PNG.sync.read(buffer);
    const result = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
    return result?.data ?? null;
}

/** Input of {@link expectDecodesWithMark}. */
export interface ExpectDecodesWithMarkInput {
    readonly errorCorrectionLevel: (typeof LEVELS_THE_GATE_ALLOWS)[number];
    readonly urls: readonly string[];
    readonly sizes: readonly number[];
    /** The `expect` of the calling test, so failures are attributed to it. */
    readonly expect: (value: unknown, message?: string) => { toBe: (expected: unknown) => void };
}

/**
 * Renders every url at every size, at the level's own largest disc, and demands
 * each decodes back to the original url.
 *
 * @returns how many renders were checked (callers assert it is `urls x sizes`)
 */
export async function expectDecodesWithMark(input: ExpectDecodesWithMarkInput): Promise<number> {
    const { errorCorrectionLevel, urls, sizes, expect } = input;
    let checked = 0;
    for (const url of urls) {
        for (const size of sizes) {
            const buffer = await renderQrPng({
                data: url,
                options: {
                    errorCorrectionLevel,
                    centerLogo: QrCodeCenterLogoEnum.HOSPEDA,
                    margin: MARGIN,
                    size
                }
            });

            expect(
                decode(buffer),
                `A ${errorCorrectionLevel} code for ${url} at ${size}px (disc ratio ` +
                    `${QR_CODE_CENTER_LOGO_DIAMETER_RATIO[errorCorrectionLevel]}) stopped ` +
                    'decoding with the mark on. The gate approves this configuration, so ' +
                    'this is a code the panel will happily let somebody print.'
            ).toBe(url);
            checked += 1;
        }
    }
    return checked;
}
