import { describe, expect, it } from 'vitest';
import { buildMp4 } from '../../test-utils/test-mp4.js';
import { inspectMp4 } from '../inspect-mp4.js';

describe('inspectMp4 (HOS-2033)', () => {
    it('reads duration and dimensions of a valid MP4', () => {
        // Arrange
        const buffer = buildMp4({ durationSeconds: 42, width: 1280, height: 720 });

        // Act
        const result = inspectMp4({ buffer });

        // Assert
        expect(result).toEqual({ ok: true, durationMs: 42_000, width: 1280, height: 720 });
    });

    it('refuses bytes that are not an MP4 even when the caller says video/mp4', () => {
        const result = inspectMp4({ buffer: Buffer.from('GIF89a'.padEnd(64, 'x')) });
        expect(result).toEqual({ ok: false, reason: 'NOT_MP4' });
    });

    it('refuses a QuickTime brand (not MP4)', () => {
        expect(inspectMp4({ buffer: buildMp4({ brand: 'qt  ' }) })).toEqual({
            ok: false,
            reason: 'NOT_MP4'
        });
    });

    it('refuses a file shorter than any valid container', () => {
        expect(inspectMp4({ buffer: Buffer.alloc(4) })).toEqual({ ok: false, reason: 'NOT_MP4' });
    });

    it('refuses a corrupt file whose tail is truncated', () => {
        const full = buildMp4({ padBytes: 100 });
        const result = inspectMp4({ buffer: full.subarray(0, full.length - 50) });
        expect(result).toEqual({ ok: false, reason: 'CORRUPT' });
    });

    it('refuses a file without a moov box', () => {
        expect(inspectMp4({ buffer: buildMp4({ withMoov: false }) })).toEqual({
            ok: false,
            reason: 'CORRUPT'
        });
    });

    it('fails closed when the duration is absent', () => {
        expect(inspectMp4({ buffer: buildMp4({ withMvhd: false }) })).toEqual({
            ok: false,
            reason: 'NO_DURATION'
        });
        expect(inspectMp4({ buffer: buildMp4({ durationSeconds: 0 }) })).toEqual({
            ok: false,
            reason: 'NO_DURATION'
        });
    });

    it('refuses an audio-only MP4', () => {
        expect(inspectMp4({ buffer: buildMp4({ handler: 'soun' }) })).toEqual({
            ok: false,
            reason: 'NO_VIDEO_STREAM'
        });
    });

    describe('parser differential hardening', () => {
        it('takes the longest duration when a track mdhd claims more than mvhd', () => {
            const result = inspectMp4({
                buffer: buildMp4({ durationSeconds: 10, mdhdSeconds: 600 })
            });
            expect(result).toMatchObject({ ok: true, durationMs: 600_000 });
        });

        it('counts the mdhd of a non video track too', () => {
            const result = inspectMp4({
                buffer: buildMp4({ durationSeconds: 10, audioMdhdSeconds: 300 })
            });
            expect(result).toMatchObject({ ok: true, durationMs: 300_000 });
        });

        it('takes the larger dimensions when the sample entry disagrees with tkhd', () => {
            const result = inspectMp4({
                buffer: buildMp4({ width: 640, height: 360, stsdWidth: 3840, stsdHeight: 2160 })
            });
            expect(result).toMatchObject({ ok: true, width: 3840, height: 2160 });
        });

        it('keeps the tkhd dimensions when they are the larger claim', () => {
            const result = inspectMp4({
                buffer: buildMp4({ width: 3840, height: 2160, stsdWidth: 640, stsdHeight: 360 })
            });
            expect(result).toMatchObject({ ok: true, width: 3840, height: 2160 });
        });

        it('rejects a file with more than one video track', () => {
            expect(inspectMp4({ buffer: buildMp4({ secondVideoTrack: true }) })).toEqual({
                ok: false,
                reason: 'MULTIPLE_VIDEO_TRACKS'
            });
        });
    });

    describe('preflight hardening (a track the parser cannot read is rejected, never skipped)', () => {
        it('takes the longest duration when the tkhd claims more than every other header', () => {
            const result = inspectMp4({
                buffer: buildMp4({ durationSeconds: 10, tkhdSeconds: 900 })
            });
            expect(result).toMatchObject({ ok: true, durationMs: 900_000 });
        });

        it('rejects a video track without an mdhd', () => {
            expect(inspectMp4({ buffer: buildMp4({ omitMdhd: true }) })).toEqual({
                ok: false,
                reason: 'CORRUPT'
            });
        });

        it('rejects a malformed secondary audio track, while accepting a readable one', () => {
            expect(inspectMp4({ buffer: buildMp4({ audioMdhdSeconds: 10 }) }).ok).toBe(true);
            expect(
                inspectMp4({ buffer: buildMp4({ audioMdhdSeconds: 10, omitAudioMdhd: true }) })
            ).toEqual({ ok: false, reason: 'CORRUPT' });
        });

        it.each(['tkhd', 'mdhd'])('rejects an unsupported %s version', (type) => {
            const buffer = buildMp4();
            buffer.writeUInt8(2, buffer.indexOf(type) + 4);
            expect(inspectMp4({ buffer })).toEqual({ ok: false, reason: 'CORRUPT' });
        });

        it('considers dimensions in every declared sample description', () => {
            expect(inspectMp4({ buffer: buildMp4({ secondEntryWidth: 3840 }) })).toMatchObject({
                ok: true,
                width: 3840
            });
        });

        it('rejects a truncated variable-size sample table', () => {
            const buffer = buildMp4();
            buffer.writeUInt32BE(0, buffer.indexOf('stsz') + 8);
            expect(inspectMp4({ buffer })).toEqual({ ok: false, reason: 'CORRUPT' });
        });

        it('requires media bytes, not just the sample count', () => {
            const buffer = buildMp4();
            expect(inspectMp4({ buffer: buffer.subarray(0, buffer.indexOf('mdat') - 4) })).toEqual({
                ok: false,
                reason: 'NO_VIDEO_STREAM'
            });
        });

        it('rejects an empty stsd', () => {
            expect(inspectMp4({ buffer: buildMp4({ emptyStsd: true }) })).toEqual({
                ok: false,
                reason: 'CORRUPT'
            });
        });

        it('rejects an stsd whose declared entry count disagrees with its size', () => {
            for (const stsdDeclaredCount of [2, 1_000_000]) {
                expect(inspectMp4({ buffer: buildMp4({ stsdDeclaredCount }) })).toEqual({
                    ok: false,
                    reason: 'CORRUPT'
                });
            }
        });

        it('rejects a video track whose sample entry is not a recognised visual one', () => {
            expect(inspectMp4({ buffer: buildMp4({ entryType: 'mp4a' }) })).toEqual({
                ok: false,
                reason: 'CORRUPT'
            });
        });

        it('requires samples: no stsz, or zero samples, is no video stream', () => {
            expect(inspectMp4({ buffer: buildMp4({ omitStsz: true }) })).toEqual({
                ok: false,
                reason: 'NO_VIDEO_STREAM'
            });
            expect(inspectMp4({ buffer: buildMp4({ zeroSamples: true }) })).toEqual({
                ok: false,
                reason: 'NO_VIDEO_STREAM'
            });
        });

        it('rejects a file past the total box budget', () => {
            expect(inspectMp4({ buffer: buildMp4({ extraBoxes: 10_050 }) })).toEqual({
                ok: false,
                reason: 'CORRUPT'
            });
            expect(inspectMp4({ buffer: buildMp4({ extraBoxes: 500 }) }).ok).toBe(true);
        });
    });

    describe('sample bounds (the track cannot claim more than the file holds)', () => {
        it('accepts a track whose samples fit the media data and whose chunk starts inside the file', () => {
            expect(
                inspectMp4({
                    buffer: buildMp4({ sampleSize: 4, sampleCount: 10, padBytes: 100 })
                }).ok
            ).toBe(true);
        });

        it('rejects samples that cannot fit the media data', () => {
            expect(
                inspectMp4({
                    buffer: buildMp4({ sampleSize: 1_000_000, sampleCount: 1_000, padBytes: 10 })
                })
            ).toEqual({ ok: false, reason: 'CORRUPT' });
        });

        it('rejects a chunk offset that points outside the file', () => {
            expect(inspectMp4({ buffer: buildMp4({ chunkOffset: 0x7fffffff }) })).toEqual({
                ok: false,
                reason: 'CORRUPT'
            });
        });

        it('rejects a missing chunk offset table and a count the table cannot hold', () => {
            expect(inspectMp4({ buffer: buildMp4({ omitStco: true }) })).toEqual({
                ok: false,
                reason: 'CORRUPT'
            });
            expect(inspectMp4({ buffer: buildMp4({ stcoDeclaredCount: 50_000 }) })).toEqual({
                ok: false,
                reason: 'CORRUPT'
            });
        });
    });

    describe('fragmented MP4 is refused (its timing lives in boxes the parser does not read)', () => {
        it('rejects a file with a moof fragment', () => {
            expect(inspectMp4({ buffer: buildMp4({ withMoof: true }) })).toEqual({
                ok: false,
                reason: 'FRAGMENTED_MP4'
            });
        });

        it('rejects a movie that declares mvex fragments', () => {
            expect(inspectMp4({ buffer: buildMp4({ withMvex: true }) })).toEqual({
                ok: false,
                reason: 'FRAGMENTED_MP4'
            });
        });

        it('still accepts a plain, non fragmented file', () => {
            expect(inspectMp4({ buffer: buildMp4() }).ok).toBe(true);
        });
    });
});
