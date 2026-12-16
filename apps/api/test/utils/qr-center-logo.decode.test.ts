/**
 * Does a code with the mark on it still SCAN? (HOS-981 PR 5)
 *
 * ## Why a real decoder, and not arithmetic
 *
 * The gate in `@repo/schemas` is a calculation: coverage against a share of a
 * measured tolerance. A calculation can be self-consistently wrong — the
 * numbers agree with each other and every symbol it approves is unreadable. The
 * only thing that answers the question the issue actually asks is a decoder
 * pointed at the bytes the platform ships. So this file feeds `jsqr` the exact
 * buffer `renderQrPng` returns and demands the original URL back.
 *
 * `jsqr` was chosen over `@zxing/library` for two reasons that both matter
 * here: it is a dependency-free ~30 KB pure-JS decoder (zxing pulls a large
 * tree and peers), and it takes raw RGBA — which is precisely what `pngjs`
 * hands back from a REAL PNG. That pairing is what lets this test decode the
 * shipped artefact rather than a reconstruction of it. `pngjs` is not a new
 * package in the tree either: `qrcode@1.5.4` already depends on `pngjs@5.0.0`,
 * so declaring it as a direct dependency downloaded nothing (`pnpm add` reported
 * `downloaded 0, added 0`).
 *
 * ## What is proved here, and what is NOT
 *
 * PROVED: the PNG that `renderQrPng` returns, with the mark painted on it,
 * decodes to the encoded URL, at every level the gate allows, at that level's
 * own largest disc (here at one representative size; the full size sweep runs in
 * `qr-center-logo.sweep.ts` via `pnpm test:qr-sweep`), on TWO independent sets of URLs: the ten of the sweep corpus
 * that set the ceilings (50 renders per level; necessarily a weak check, since
 * the ratios were derived from them) and eight HOLD-OUT URLs the sweep never saw,
 * including maximum-length slugs on both hosts (40 renders per level). The
 * hold-out set is what makes the decode check non-circular.
 *
 * NOT PROVED, and worth saying because a green suite invites the opposite
 * reading: that a marked code decodes for EVERY string. The failure point moves
 * with the content, because the string chooses the QR version and therefore how
 * much a given area costs in codewords. Eighteen URLs are a sample, and even
 * the sweep shows the transition is a band rather than a line (see
 * `QR_CODE_ERROR_CORRECTION_DECODE_CEILING`).
 *
 * NOT PROVED: the same for the SVG as a document. The SVG is covered a different
 * way, in `qr-center-logo.svg.test.ts`: its disc and logo box are parsed out of the
 * markup and shown to cover the SAME MODULES the PNG's paint actually touched,
 * measured from pixels. (Since HOS-2672 the API does ship an SVG rasteriser,
 * `@resvg/resvg-js`, but it is used to PAINT the PNG logo; rasterising the whole
 * SVG here would test resvg's rendering of the library's output rather than the
 * decision about which modules are covered.) So the chain is: the PNG decodes,
 * and the SVG damages the same modules as the PNG. That is one inference short
 * of a direct proof, and it is stated rather than glossed.
 *
 * @module test/utils/qr-center-logo.decode
 */

import {
    QR_CODE_CENTER_LOGO_DIAMETER_RATIO,
    QrCodeCenterLogoEnum,
    QrCodeErrorCorrectionLevelEnum,
    qrCodeCenterLogoFits
} from '@repo/schemas';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { HOLDOUT_URLS, SWEEP_URLS } from '../../scripts/qr-center-logo-sweep-corpus.js';
import { centerLogoCoverage, paintCenterLogoOnPng } from '../../src/utils/qr-center-logo.js';
import { renderQrMatrix, renderQrPng } from '../../src/utils/qr-render.js';
import {
    decode,
    expectDecodesWithMark,
    LEVELS_THE_GATE_ALLOWS,
    MARGIN
} from './qr-center-logo.decode-support.js';

const DATA = 'https://hospeda.com.ar/q/k7Qm2XbT';
const SIZES = [256, 512, 1024] as const;

/**
 * The unit suite checks ONE size per level. The full size sweep (`SWEEP_SIZES`)
 * took ~100 s here and hit 120 s timeouts, so it moved to
 * `qr-center-logo.sweep.ts`, run by `pnpm test:qr-sweep` (HOS-2803, T-2.2).
 */
const REPRESENTATIVE_SIZE = 512;

/**
 * The unit suite renders a SUBSET of each URL set (HOS-2829, AC-F2-3): a short,
 * a mid-length and a maximum-length URL from each. Every URL of both sets, at every
 * size including {@link REPRESENTATIVE_SIZE}, is decoded by `qr-center-logo.sweep.ts`.
 * The subset keeps one case per level and per URL-length class, which is what the
 * level-specific ratios and the QR version steps depend on.
 */
const pick = (urls: readonly string[], indexes: readonly number[]): readonly string[] =>
    indexes.map((index) => urls[index] as string);
const SWEEP_URLS_SUBSET = pick(SWEEP_URLS, [0, 2, 8]);
const HOLDOUT_URLS_SUBSET = pick(HOLDOUT_URLS, [2, 3, 6]);

/**
 * Per-test cap for the tests that render and decode real PNGs. Decoding is pure
 * CPU, and under the on-demand coverage run (instrumented code, five shards
 * sharing a runner) the H-level corpus test took 31.4 s against the 30 s suite
 * default (run 48840014829), while plain runs finish in a fraction of that.
 * The cap is generous on purpose: a decode that never returns is a hang, not a
 * slow test, and 120 s still catches it.
 */
const DECODE_TIMEOUT_MS = 120_000;

/**
 * The two ends of the ladder: L (the level the gate refuses) and H (the strongest).
 * M and Q on a pristine render run in the sweep (`qr-center-logo.sweep.ts`).
 */
const PRISTINE_LEVELS = [
    QrCodeErrorCorrectionLevelEnum.L,
    QrCodeErrorCorrectionLevelEnum.H
] as const;

describe('a code carrying the mark still scans', () => {
    it(
        'decodes without the mark, which is the control for everything below',
        async () => {
            let checked = 0;
            for (const size of SIZES) {
                expect(await renderQrPng({ data: DATA, options: { size } }).then(decode)).toBe(
                    DATA
                );
                checked += 1;
            }
            expect(checked).toBe(SIZES.length);
        },
        DECODE_TIMEOUT_MS
    );

    it('the pinned allowed set is exactly what the real gate approves', () => {
        const approved = [
            QrCodeErrorCorrectionLevelEnum.L,
            QrCodeErrorCorrectionLevelEnum.M,
            QrCodeErrorCorrectionLevelEnum.Q,
            QrCodeErrorCorrectionLevelEnum.H
        ].filter((errorCorrectionLevel) =>
            qrCodeCenterLogoFits({ centerLogo: QrCodeCenterLogoEnum.HOSPEDA, errorCorrectionLevel })
        );

        expect(approved).toStrictEqual([...LEVELS_THE_GATE_ALLOWS]);
    });

    /**
     * EVERY allowed level, at ITS OWN largest disc, over a set of URLs at ONE
     * representative size. The corpus set proves the shipped ratios decode on the
     * symbols that set them; the hold-out set (below) is the one that can actually
     * fail for a reason the sweep did not anticipate. The remaining sizes live in
     * the dedicated sweep job (`qr-center-logo.sweep.ts`).
     */
    describe.each([
        { label: 'the sweep corpus', urls: SWEEP_URLS_SUBSET },
        { label: 'HOLD-OUT urls the sweep never saw', urls: HOLDOUT_URLS_SUBSET }
    ])('over $label', ({ urls }) => {
        it.each(LEVELS_THE_GATE_ALLOWS)(
            'decodes with the mark at %s at its own largest disc',
            async (errorCorrectionLevel) => {
                const checked = await expectDecodesWithMark({
                    errorCorrectionLevel,
                    urls,
                    sizes: [REPRESENTATIVE_SIZE],
                    expect
                });
                expect(checked).toBe(urls.length);
            },
            DECODE_TIMEOUT_MS
        );
    });

    it('keeps the hold-out set disjoint from the sweep corpus, and rich in large symbols', () => {
        expect(HOLDOUT_URLS.filter((url) => SWEEP_URLS.includes(url))).toStrictEqual([]);
        // Maximum-length slugs on both hosts: the biggest symbols the product emits.
        expect(
            HOLDOUT_URLS.some((url) => url.startsWith('https://hospeda.com.ar/') && url.length > 90)
        ).toBe(true);
        expect(
            HOLDOUT_URLS.some(
                (url) => url.startsWith('https://staging.hospeda.com.ar/') && url.length > 90
            )
        ).toBe(true);
    });

    /**
     * The level the gate REFUSES (L) also decodes on a pristine render, and saying
     * so is the honest reading of the measurement.
     *
     * The gate is not "L produces an unreadable symbol". At its budgeted ratio it
     * decodes from a clean 1024-px buffer. What the gate refuses is a mark SMALLER
     * than the minimum worth drawing (L's budget is 0.125 of the side, under the
     * 0.15 floor): a smudge, not a logo. Pinning the fact here stops a future
     * reader from concluding the gate is a decode check on the strength of a
     * screen test.
     */
    it.each(PRISTINE_LEVELS)(
        'still decodes at %s on a pristine render — the gate is about MARGIN, not about this',
        async (errorCorrectionLevel) => {
            const buffer = await renderQrPng({
                data: DATA,
                options: {
                    errorCorrectionLevel,
                    centerLogo: QrCodeCenterLogoEnum.HOSPEDA,
                    margin: MARGIN,
                    size: 1024
                }
            });

            expect(decode(buffer)).toBe(DATA);
        },
        DECODE_TIMEOUT_MS
    );
});

/**
 * The negative control, without which none of the above proves anything.
 *
 * "It decodes" is only evidence if the same measurement can also come back
 * NEGATIVE. A decoder that returned the URL no matter what was painted over the
 * symbol — or a painter that quietly drew nothing — would satisfy every
 * assertion in the block above. So: paint an oversized disc onto the same real
 * buffer, through the same painter, and demand the decode FAIL.
 *
 * The oversized case goes through `paintCenterLogoOnPng` with an explicit
 * `diameterRatio` rather than through `renderQrPng`, because `renderQrPng` has no
 * way to be asked for a bad logo — which is the correct shape for production
 * code and the reason the seam exists.
 */
describe('the negative control: an oversized mark must STOP decoding', () => {
    it(
        'fails to decode once the disc covers a third of the symbol',
        async () => {
            const errorCorrectionLevel = QrCodeErrorCorrectionLevelEnum.H;
            const moduleCount = renderQrMatrix({ data: DATA, errorCorrectionLevel }).size;

            const buffer = await renderQrPng({
                data: DATA,
                options: { errorCorrectionLevel, margin: MARGIN, size: 1024 }
            });
            const png = PNG.sync.read(buffer);

            // Sanity: the very same buffer decodes before it is damaged. Without
            // this, a decode failure below could be a broken fixture rather than
            // the damage doing its job.
            expect(decode(PNG.sync.write(png))).toBe(DATA);

            // 0.6, not 0.5. The 2026-11-27 sweep showed the failure is GRADUAL (see
            // `QR_CODE_ERROR_CORRECTION_DECODE_CEILING`), and at H a disc of 0.5 of
            // the side sits at 21.9% of modules, inside the partial band where 6 of
            // 35 sampled renders still decoded. A negative control parked on a band
            // edge is a flake waiting for a different URL. 0.6 lands past 30%, well
            // beyond the step where nothing survived at all (0.53).
            const diameterRatio = 0.6;
            paintCenterLogoOnPng({
                png,
                moduleCount,
                margin: MARGIN,
                backgroundColor: '#ffffff',
                diameterRatio
            });

            const coverage = centerLogoCoverage({ moduleCount, diameterRatio });
            expect(coverage).toBeGreaterThan(0.3);

            expect(
                decode(PNG.sync.write(png)),
                `A disc covering ${(coverage * 100).toFixed(1)}% of the symbol still decoded. That ` +
                    'does not mean QR codes are indestructible — it means this test cannot tell a ' +
                    'readable code from an unreadable one, and every "it decodes" assertion in this ' +
                    'file is therefore worth nothing.'
            ).toBeNull();
        },
        DECODE_TIMEOUT_MS
    );

    /**
     * The shipped mark sits well below the point where damage starts to bite,
     * measured at the level the gate approves. A number, not a feeling: the
     * breaking disc touches more than three times the modules the shipped one
     * does before this symbol stops decoding outright.
     *
     * "Outright" is doing work in that sentence. The failure is gradual, so the
     * honest statement is a ratio against the coverage where NOTHING survived,
     * not against a threshold — see `QR_CODE_ERROR_CORRECTION_DECODE_CEILING`
     * for the band this glosses over.
     */
    it('leaves a wide gap between the shipped coverage and the failure point', () => {
        const moduleCount = renderQrMatrix({
            data: DATA,
            errorCorrectionLevel: QrCodeErrorCorrectionLevelEnum.H
        }).size;

        const shipped = centerLogoCoverage({
            moduleCount,
            diameterRatio: QR_CODE_CENTER_LOGO_DIAMETER_RATIO[QrCodeErrorCorrectionLevelEnum.H]
        });
        const breaking = centerLogoCoverage({ moduleCount, diameterRatio: 0.6 });

        expect(shipped).toBeGreaterThan(0);
        expect(breaking / shipped).toBeGreaterThan(3);
    });
});
