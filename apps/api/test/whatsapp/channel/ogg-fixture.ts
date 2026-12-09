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

/** Options of a raw page whose lacing table is given as is. */
export interface OggRawPageInput {
    readonly granule: bigint;
    /** Lacing values, written verbatim. */
    readonly segments: readonly number[];
    /** The body; its length must equal the sum of `segments`. */
    readonly body: Uint8Array;
    readonly bos?: boolean;
    readonly eos?: boolean;
    /** Header flag 0x01: the first packet continues one from the previous page. */
    readonly continued?: boolean;
    readonly serial?: number;
}

/** Builds one OGG page with an explicit lacing table, CRC included. */
export function oggRawPage(input: OggRawPageInput): Uint8Array {
    const page = new Uint8Array(27 + input.segments.length + input.body.length);
    const view = new DataView(page.buffer);
    page.set([0x4f, 0x67, 0x67, 0x53], 0);
    page[5] = (input.continued ? 0x01 : 0) | (input.bos ? 0x02 : 0) | (input.eos ? 0x04 : 0);
    view.setBigUint64(6, input.granule, true);
    view.setUint32(14, input.serial ?? 0x1234, true);
    page[26] = input.segments.length;
    page.set(input.segments, 27);
    page.set(input.body, 27 + input.segments.length);
    view.setUint32(22, crc32(page), true);
    return page;
}

/** Lacing values of whole packets laid end to end. */
function lacingOf(packets: readonly Uint8Array[]): number[] {
    const segments: number[] = [];
    for (const packet of packets) {
        let remaining = packet.length;
        while (remaining >= 255) {
            segments.push(255);
            remaining -= 255;
        }
        segments.push(remaining);
    }
    return segments;
}

/** Builds one OGG page holding several whole packets. */
export function oggPacketsPage(input: {
    readonly granule: bigint;
    readonly packets: readonly Uint8Array[];
    readonly eos?: boolean;
}): Uint8Array {
    return oggRawPage({
        granule: input.granule,
        segments: lacingOf(input.packets),
        body: concat(...input.packets),
        ...(input.eos ? { eos: true } : {})
    });
}

/** The `OpusTags` comment packet (vendor string left empty). */
export function opusTags(): Uint8Array {
    const packet = new Uint8Array(16);
    packet.set(new TextEncoder().encode('OpusTags'), 0);
    return packet;
}

/**
 * A valid stream whose final granule claims `granuleSeconds` while it carries
 * `packetCount` copies of `packet` (pre-skip 312, at most 255 packets a page).
 * With the 2-byte DTX packet `[0x1b, 0x02]` (SILK 60 ms, code 3, 2 frames =
 * 120 ms) 15,000 packets are 1,800 s of audio in about 46 KB.
 */
export function oggPacketStream(input: {
    readonly granuleSeconds: number;
    readonly packet: Uint8Array;
    readonly packetCount: number;
}): Uint8Array {
    const pages = [
        oggPage({ granule: 0n, packet: opusHead(312), bos: true }),
        oggPage({ granule: 0n, packet: opusTags() })
    ];
    for (let left = input.packetCount; left > 0; ) {
        const count = Math.min(255, left);
        left -= count;
        const last = left === 0;
        pages.push(
            oggPacketsPage({
                granule: last ? BigInt(Math.round(input.granuleSeconds * 48_000) + 312) : 1n,
                packets: Array.from({ length: count }, () => input.packet),
                eos: last
            })
        );
    }
    return concat(...pages);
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
