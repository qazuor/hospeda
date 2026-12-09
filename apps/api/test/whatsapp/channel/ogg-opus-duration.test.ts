/**
 * OGG/Opus duration reader (HOS-2923): duration from the final page's granule
 * position minus the OpusHead pre-skip, at 48 kHz, and fail-closed on anything
 * that is not one complete, well-formed stream. Buffers are synthetic.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readOggOpusDurationSeconds } from '../../../src/whatsapp/channel/ogg-opus-duration';
import { concat, oggClip, oggPage, opusHead } from './ogg-fixture';

const AUDIO = new Uint8Array(300).fill(7);
const head = (preSkip = 312) => oggPage({ granule: 0n, packet: opusHead(preSkip), bos: true });

describe('readOggOpusDurationSeconds', () => {
    it('reads a real libopus file (CRC, flags and pre-skip as an encoder writes them)', () => {
        // Arrange: 2.5 s sine encoded by ffmpeg/libopus; ffprobe reports 2.5065 s.
        const bytes = new Uint8Array(
            readFileSync(new URL('./fixtures/voice-note-2.5s.ogg', import.meta.url))
        );

        // Act + Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBeCloseTo(2.5, 1);
    });

    it('refuses the same real file once its last byte is cut (no complete final page)', () => {
        const bytes = new Uint8Array(
            readFileSync(new URL('./fixtures/voice-note-2.5s.ogg', import.meta.url))
        );
        expect(readOggOpusDurationSeconds({ bytes: bytes.slice(0, -1) })).toBeUndefined();
    });

    it('computes (final granule - pre-skip) / 48000', () => {
        expect(readOggOpusDurationSeconds({ bytes: oggClip(12.5) })).toBeCloseTo(12.5, 5);
    });

    it('measures a note above the 120 s cap', () => {
        expect(readOggOpusDurationSeconds({ bytes: oggClip(121) })).toBe(121);
    });

    it('returns undefined without an end-of-stream page (truncated download)', () => {
        // Arrange
        const bytes = concat(head(), oggPage({ granule: 600_312n, packet: AUDIO }));

        // Act + Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBeUndefined();
    });

    it('returns undefined when a page CRC does not match (crafted granule)', () => {
        // Arrange
        const bytes = concat(
            head(),
            oggPage({ granule: 48_000n, packet: AUDIO, eos: true, badCrc: true })
        );

        // Act + Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBeUndefined();
    });

    it('ignores an OggS lookalike inside a payload and refuses trailing garbage', () => {
        // Arrange: a fake short page appended after the real end-of-stream.
        const bytes = concat(oggClip(300), oggPage({ granule: 48_000n, packet: AUDIO, eos: true }));

        // Act + Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBeUndefined();
    });

    it('returns undefined when a page belongs to another stream (multiplexed)', () => {
        // Arrange
        const bytes = concat(
            head(),
            oggPage({ granule: 48_000n, packet: AUDIO, eos: true, serial: 99 })
        );

        // Act + Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBeUndefined();
    });

    it('returns undefined when the final page carries no granule position', () => {
        // Arrange
        const bytes = concat(
            head(),
            oggPage({ granule: 0xffff_ffff_ffff_ffffn, packet: AUDIO, eos: true })
        );

        // Act + Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBeUndefined();
    });

    it('returns undefined when the first page is not flagged beginning-of-stream', () => {
        // Arrange
        const bytes = concat(
            oggPage({ granule: 0n, packet: opusHead(0) }),
            oggPage({ granule: 48_000n, packet: AUDIO, eos: true })
        );

        // Act + Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBeUndefined();
    });

    it('returns undefined for an OGG stream that is not Opus (e.g. Vorbis)', () => {
        // Arrange
        const vorbisHead = concat(new Uint8Array([1]), new TextEncoder().encode('vorbis'));
        const bytes = concat(
            oggPage({ granule: 0n, packet: vorbisHead, bos: true }),
            oggPage({ granule: 44_100n, packet: AUDIO, eos: true })
        );

        // Act + Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBeUndefined();
    });

    it('returns undefined for a non-OGG buffer', () => {
        expect(
            readOggOpusDurationSeconds({ bytes: new TextEncoder().encode('ID3 mp3 data') })
        ).toBeUndefined();
    });

    it('returns undefined for a buffer cut inside a page', () => {
        expect(readOggOpusDurationSeconds({ bytes: oggClip(5).slice(0, 40) })).toBeUndefined();
    });

    it('returns undefined for an empty buffer', () => {
        expect(readOggOpusDurationSeconds({ bytes: new Uint8Array() })).toBeUndefined();
    });
});
