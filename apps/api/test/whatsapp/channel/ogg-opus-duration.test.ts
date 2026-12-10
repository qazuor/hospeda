/**
 * OGG/Opus duration reader (HOS-2923): the larger of the granule duration
 * (final granule minus the OpusHead pre-skip, at 48 kHz) and the packet
 * duration summed from every audio packet's TOC byte, and fail-closed on
 * anything that is not one complete, well-formed stream. Buffers are synthetic
 * except the libopus fixture.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VOICE_NOTE_MAX_BYTES } from '../../../src/whatsapp/agent/voice-note';
import { readOggOpusDurationSeconds } from '../../../src/whatsapp/channel/ogg-opus-duration';
import {
    concat,
    oggClip,
    oggPacketStream,
    oggPacketsPage,
    oggPage,
    oggRawPage,
    opusHead,
    opusTags
} from './ogg-fixture';

const AUDIO = new Uint8Array(300).fill(7);
const NO_GRANULE = 0xffff_ffff_ffff_ffffn;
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

    it('reads a WhatsApp-style note whose last page carries no end-of-stream flag', () => {
        // Arrange: structure measured on a real Android voice note (BOS/OpusHead,
        // OpusTags, two audio pages, the last one WITHOUT the EOS flag).
        const frame = (): Uint8Array => new Uint8Array(40).fill(0x11).fill(0x78, 0, 1); // CELT 20 ms
        const bytes = concat(
            head(),
            oggPage({ granule: 0n, packet: opusTags() }),
            oggPacketsPage({
                granule: 86_712n,
                packets: Array.from({ length: 90 }, frame)
            }),
            oggPacketsPage({
                granule: 115_512n,
                packets: Array.from({ length: 30 }, frame)
            })
        );

        // Act + Assert: (115512 - 312) / 48000 = 2.4 s
        expect(readOggOpusDurationSeconds({ bytes })).toBeCloseTo(2.4, 5);
    });

    it('still refuses a missing-EOS stream whose last packet is left open (truncated download)', () => {
        // Arrange: the last lacing value is 255, so the final packet never closes.
        const bytes = concat(
            head(),
            oggPage({ granule: 0n, packet: opusTags() }),
            oggRawPage({
                granule: 600_312n,
                segments: [255],
                body: new Uint8Array(255).fill(7)
            })
        );

        // Act + Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBeUndefined();
    });

    it('still refuses a missing-EOS stream cut inside its last page', () => {
        const full = concat(
            head(),
            oggPage({ granule: 0n, packet: opusTags() }),
            oggPacketsPage({ granule: 48_312n, packets: [new Uint8Array(40).fill(0x78)] })
        );
        expect(readOggOpusDurationSeconds({ bytes: full.slice(0, -1) })).toBeUndefined();
    });

    it('still refuses data after an end-of-stream page', () => {
        const bytes = concat(oggClip(1), oggPage({ granule: 1n, packet: AUDIO }));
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

describe('readOggOpusDurationSeconds: packet duration (sender-declared granule is not trusted)', () => {
    const tags = () => oggPage({ granule: 0n, packet: opusTags() });
    /** SILK 60 ms, code 3, 2 CBR frames: a 2-byte DTX packet of 120 ms. */
    const DTX_PACKET = new Uint8Array([0x1b, 0x02]);

    it('measures 15,000 DTX packets (1,800 s in ~46 KB) behind a 100 s granule', () => {
        // Arrange
        const bytes = oggPacketStream({
            granuleSeconds: 100,
            packet: DTX_PACKET,
            packetCount: 15_000
        });

        // Act
        const seconds = readOggOpusDurationSeconds({ bytes });

        // Assert
        expect(bytes.length).toBeLessThan(50_000);
        expect(bytes.length).toBeLessThan(VOICE_NOTE_MAX_BYTES);
        expect(seconds).toBeCloseTo(1_800, 1);
    });

    it('measures low-bitrate audio (6 kbps, 640 s) that fits under the byte cap', () => {
        // Arrange: CELT FB 20 ms, code 0, 15 bytes a packet = 6 kbps.
        const packet = new Uint8Array(15).fill(0);
        packet[0] = 0xf8;
        const bytes = oggPacketStream({ granuleSeconds: 60, packet, packetCount: 32_000 });

        // Act
        const seconds = readOggOpusDurationSeconds({ bytes });

        // Assert
        expect(bytes.length).toBeLessThan(VOICE_NOTE_MAX_BYTES);
        expect(seconds).toBeCloseTo(640, 1);
    });

    it('keeps the granule duration when it is the longer one', () => {
        // Arrange: one 20 ms packet behind a 30 s granule.
        const bytes = oggPacketStream({
            granuleSeconds: 30,
            packet: new Uint8Array([0xf8, 0]),
            packetCount: 1
        });

        // Act / Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBeCloseTo(30, 5);
    });

    it('agrees with the granule on the real libopus file', () => {
        // Arrange
        const bytes = new Uint8Array(
            readFileSync(new URL('./fixtures/voice-note-2.5s.ogg', import.meta.url))
        );

        // Act / Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBeLessThan(2.6);
    });

    it('reads a packet that spans two pages through the continuation flag', () => {
        // Arrange: a 300-byte 20 ms packet split 255 | 45 across pages.
        const packet = new Uint8Array(300).fill(1);
        packet[0] = 0xf8;
        const bytes = concat(
            head(),
            tags(),
            oggRawPage({ granule: NO_GRANULE, segments: [255], body: packet.slice(0, 255) }),
            oggRawPage({
                granule: BigInt(48_000 + 312),
                segments: [45],
                body: packet.slice(255),
                continued: true,
                eos: true
            })
        );

        // Act / Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBeCloseTo(1, 5);
    });

    it.each([
        [
            'a page flagged continued with no open packet',
            () =>
                concat(
                    head(),
                    tags(),
                    oggRawPage({
                        granule: 48_312n,
                        segments: [2],
                        body: new Uint8Array([0xf8, 0]),
                        continued: true,
                        eos: true
                    })
                )
        ],
        [
            'a packet left open at end-of-stream',
            () =>
                concat(
                    head(),
                    tags(),
                    oggRawPage({
                        granule: 48_312n,
                        segments: [255],
                        body: new Uint8Array(255).fill(0xf8),
                        eos: true
                    })
                )
        ],
        [
            'an audio packet longer than 120 ms (3 x 60 ms frames)',
            () =>
                oggPacketStream({
                    granuleSeconds: 1,
                    packet: new Uint8Array([0x1b, 0x03]),
                    packetCount: 1
                })
        ],
        [
            'a code-3 packet declaring zero frames',
            () =>
                oggPacketStream({
                    granuleSeconds: 1,
                    packet: new Uint8Array([0x1b, 0x00]),
                    packetCount: 1
                })
        ],
        [
            'a code-3 packet with no frame-count byte',
            () =>
                oggPacketStream({
                    granuleSeconds: 1,
                    packet: new Uint8Array([0x1b]),
                    packetCount: 1
                })
        ],
        [
            'an empty audio packet',
            () => oggPacketStream({ granuleSeconds: 1, packet: new Uint8Array(0), packetCount: 1 })
        ],
        [
            'a stream whose second packet is not OpusTags',
            () =>
                concat(
                    head(),
                    oggPacketsPage({
                        granule: 48_312n,
                        packets: [new Uint8Array([0xf8, 0])],
                        eos: true
                    })
                )
        ]
    ])('returns undefined for %s', (_label, build) => {
        expect(readOggOpusDurationSeconds({ bytes: build() })).toBeUndefined();
    });
});
