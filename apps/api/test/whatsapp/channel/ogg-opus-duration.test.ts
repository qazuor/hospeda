/**
 * OGG/Opus duration reader (HOS-2923): duration from the last page's granule
 * position minus the OpusHead pre-skip, at 48 kHz. Buffers are synthetic.
 */
import { describe, expect, it } from 'vitest';
import { readOggOpusDurationSeconds } from '../../../src/whatsapp/channel/ogg-opus-duration';

/** Builds one OGG page around a single packet. */
function oggPage(input: { readonly granule: bigint; readonly packet: Uint8Array }): Uint8Array {
    const segments: number[] = [];
    let remaining = input.packet.length;
    while (remaining >= 255) {
        segments.push(255);
        remaining -= 255;
    }
    segments.push(remaining);
    const header = new Uint8Array(27 + segments.length);
    header.set([0x4f, 0x67, 0x67, 0x53], 0); // "OggS"
    header[4] = 0; // version
    header[5] = 0; // header type
    new DataView(header.buffer).setBigUint64(6, input.granule, true);
    header[26] = segments.length;
    header.set(segments, 27);
    const page = new Uint8Array(header.length + input.packet.length);
    page.set(header, 0);
    page.set(input.packet, header.length);
    return page;
}

/** An OpusHead identification packet with the given pre-skip. */
function opusHead(preSkip: number): Uint8Array {
    const packet = new Uint8Array(19);
    packet.set(new TextEncoder().encode('OpusHead'), 0);
    packet[8] = 1;
    packet[9] = 1;
    new DataView(packet.buffer).setUint16(10, preSkip, true);
    new DataView(packet.buffer).setUint32(12, 48_000, true);
    return packet;
}

function concat(...parts: Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

const AUDIO_PACKET = new Uint8Array(300).fill(7);

describe('readOggOpusDurationSeconds', () => {
    it('computes (last granule - pre-skip) / 48000', () => {
        // Arrange: 12.5 s of audio after a 312-sample pre-skip.
        const bytes = concat(
            oggPage({ granule: 0n, packet: opusHead(312) }),
            oggPage({ granule: 0n, packet: new TextEncoder().encode('OpusTags') }),
            oggPage({ granule: 300_000n, packet: AUDIO_PACKET }),
            oggPage({ granule: 600_312n, packet: AUDIO_PACKET })
        );

        // Act + Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBeCloseTo(12.5, 5);
    });

    it('skips a trailing page whose granule is -1 (no packet ends on it)', () => {
        // Arrange
        const bytes = concat(
            oggPage({ granule: 0n, packet: opusHead(0) }),
            oggPage({ granule: 96_000n, packet: AUDIO_PACKET }),
            oggPage({ granule: 0xffff_ffff_ffff_ffffn, packet: AUDIO_PACKET })
        );

        // Act + Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBe(2);
    });

    it('measures a two-minute-plus note above the 120 s cap', () => {
        // Arrange
        const bytes = concat(
            oggPage({ granule: 0n, packet: opusHead(312) }),
            oggPage({ granule: BigInt(48_000 * 121 + 312), packet: AUDIO_PACKET })
        );

        // Act + Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBe(121);
    });

    it('returns undefined for a non-OGG buffer', () => {
        expect(
            readOggOpusDurationSeconds({ bytes: new TextEncoder().encode('ID3 mp3 data') })
        ).toBeUndefined();
    });

    it('returns undefined for an OGG stream that is not Opus (e.g. Vorbis)', () => {
        // Arrange
        const vorbisHead = concat(new Uint8Array([1]), new TextEncoder().encode('vorbis'));
        const bytes = concat(
            oggPage({ granule: 0n, packet: vorbisHead }),
            oggPage({ granule: 44_100n, packet: AUDIO_PACKET })
        );

        // Act + Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBeUndefined();
    });

    it('returns undefined for a truncated buffer', () => {
        // Arrange
        const bytes = oggPage({ granule: 0n, packet: opusHead(0) }).slice(0, 20);

        // Act + Assert
        expect(readOggOpusDurationSeconds({ bytes })).toBeUndefined();
    });

    it('returns undefined for an empty buffer', () => {
        expect(readOggOpusDurationSeconds({ bytes: new Uint8Array() })).toBeUndefined();
    });
});
