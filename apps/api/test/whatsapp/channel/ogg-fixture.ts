/**
 * Builders of synthetic OGG/Opus clips for the HOS-2923 tests. Not a test file.
 * Pages carry a real CRC-32, so they pass the strict reader unless a test
 * breaks them on purpose.
 */

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let r = i << 24;
        for (let bit = 0; bit < 8; bit++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
        table[i] = r >>> 0;
    }
    return table;
})();

function crc32(bytes: Uint8Array): number {
    let crc = 0;
    for (const byte of bytes) {
        crc = ((crc << 8) ^ (CRC_TABLE[((crc >>> 24) ^ byte) & 0xff] ?? 0)) >>> 0;
    }
    return crc;
}

/** Options of one page. */
export interface OggPageInput {
    readonly granule: bigint;
    readonly packet: Uint8Array;
    readonly bos?: boolean;
    readonly eos?: boolean;
    readonly serial?: number;
    /** Leaves the CRC field wrong. */
    readonly badCrc?: boolean;
}

/** Builds one OGG page around a single packet, CRC included. */
export function oggPage(input: OggPageInput): Uint8Array {
    const segments: number[] = [];
    let remaining = input.packet.length;
    while (remaining >= 255) {
        segments.push(255);
        remaining -= 255;
    }
    segments.push(remaining);
    const page = new Uint8Array(27 + segments.length + input.packet.length);
    const view = new DataView(page.buffer);
    page.set([0x4f, 0x67, 0x67, 0x53], 0);
    page[5] = (input.bos ? 0x02 : 0) | (input.eos ? 0x04 : 0);
    view.setBigUint64(6, input.granule, true);
    view.setUint32(14, input.serial ?? 0x1234, true);
    page[26] = segments.length;
    page.set(segments, 27);
    page.set(input.packet, 27 + segments.length);
    view.setUint32(22, input.badCrc ? 0xdeadbeef : crc32(page), true);
    return page;
}

/** An OpusHead identification packet with the given pre-skip. */
export function opusHead(preSkip: number): Uint8Array {
    const packet = new Uint8Array(19);
    packet.set(new TextEncoder().encode('OpusHead'), 0);
    packet[8] = 1;
    packet[9] = 1;
    new DataView(packet.buffer).setUint16(10, preSkip, true);
    new DataView(packet.buffer).setUint32(12, 48_000, true);
    return packet;
}

/** Concatenates byte arrays. */
export function concat(...parts: Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

/** A complete, valid OGG/Opus clip lasting `seconds` (pre-skip 312). */
export function oggClip(seconds: number): Uint8Array {
    return concat(
        oggPage({ granule: 0n, packet: opusHead(312), bos: true }),
        oggPage({ granule: 0n, packet: new TextEncoder().encode('OpusTags') }),
        oggPage({
            granule: BigInt(Math.round(seconds * 48_000) + 312),
            packet: new Uint8Array(300).fill(7),
            eos: true
        })
    );
}
