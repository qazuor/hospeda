/**
 * The FULL centre-mark decode sweep (HOS-2803, T-2.2).
 *
 * Every allowed level, at its own largest disc, over every URL of the sweep corpus
 * and of the hold-out set, at every size of `SWEEP_SIZES`. This is the part of
 * `qr-center-logo.decode.test.ts` that took ~100 s in CI and hit 120 s timeouts, so
 * it no longer runs in the unit suite: the unit file keeps one representative size
 * per level plus the negative control, and THIS file keeps the rest.
 *
 * Deliberately not named `*.test.ts`: the default vitest config only collects
 * `*.test.ts`, so this file runs only through `pnpm --filter hospeda-api test:qr-sweep`
 * (`vitest.config.qr-sweep.ts`), from `.github/workflows/qr-sweep.yml` (weekly,
 * on demand, and on PRs that touch the QR code).
 *
 * @module test/utils/qr-center-logo.sweep
 */

import { QrCodeCenterLogoEnum, QrCodeErrorCorrectionLevelEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    HOLDOUT_URLS,
    SWEEP_SIZES,
    SWEEP_URLS
} from '../../scripts/qr-center-logo-sweep-corpus.js';
import { renderQrPng } from '../../src/utils/qr-render.js';
import {
    decode,
    expectDecodesWithMark,
    LEVELS_THE_GATE_ALLOWS,
    MARGIN
} from './qr-center-logo.decode-support.js';

const DATA = 'https://hospeda.com.ar/q/k7Qm2XbT';

/** Own budget: the sweep is slow by design and runs alone, not in the unit shards. */
const SWEEP_CASE_TIMEOUT_MS = 300_000;

describe('the full centre-mark decode sweep', () => {
    describe.each([
        { label: 'the sweep corpus', urls: SWEEP_URLS },
        { label: 'HOLD-OUT urls the sweep never saw', urls: HOLDOUT_URLS }
    ])('over $label', ({ urls }) => {
        it.each(LEVELS_THE_GATE_ALLOWS)(
            'decodes with the mark at %s at its own largest disc, at every sweep size',
            async (errorCorrectionLevel) => {
                const checked = await expectDecodesWithMark({
                    errorCorrectionLevel,
                    urls,
                    sizes: SWEEP_SIZES,
                    expect
                });
                expect(checked).toBe(urls.length * SWEEP_SIZES.length);
            },
            SWEEP_CASE_TIMEOUT_MS
        );
    });

    /**
     * Moved from the unit file (HOS-2829): the pristine decode at EVERY level (the unit
     * file keeps L and H) and the unmarked control at every size.
     */
    it.each([
        QrCodeErrorCorrectionLevelEnum.L,
        QrCodeErrorCorrectionLevelEnum.M,
        QrCodeErrorCorrectionLevelEnum.Q,
        QrCodeErrorCorrectionLevelEnum.H
    ])(
        'still decodes at %s on a pristine render',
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
        SWEEP_CASE_TIMEOUT_MS
    );

    it(
        'decodes without the mark at every sweep size',
        async () => {
            for (const size of SWEEP_SIZES) {
                expect(await renderQrPng({ data: DATA, options: { size } }).then(decode)).toBe(
                    DATA
                );
            }
        },
        SWEEP_CASE_TIMEOUT_MS
    );
});
