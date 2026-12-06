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
});
