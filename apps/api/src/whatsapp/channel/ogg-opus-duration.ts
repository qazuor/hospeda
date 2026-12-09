/**
 * Duration of an OGG/Opus voice note (HOS-2923), read from the container
 * alone: no decoder, no dependency.
 *
 * Opus in OGG always counts granule positions at 48 kHz. The playable
 * duration is the final page's granule position minus the encoder pre-skip
 * declared in the `OpusHead` packet (RFC 7845 §4 and §5.1).
 *
 * The 2-minute cap depends on this number, so the reader FAILS CLOSED: it
 * walks every page from the first byte and answers `undefined` unless the
 * whole buffer is one well-formed logical stream: every page with the `OggS`
 * capture, version 0, a segment table and body that fit, a valid CRC-32 and
 * the same serial number; the first page flagged beginning-of-stream and
 * carrying `OpusHead`; the last page flagged end-of-stream, ending exactly at
 * the end of the buffer and carrying a granule position. A truncated, crafted
 * or multiplexed file therefore has no duration, and the caller refuses it.
 *
 * @module whatsapp/channel/ogg-opus-duration
 */

/** Opus granule rate (RFC 7845 §4). */
const OPUS_GRANULE_RATE = 48_000;

/** Fixed part of an OGG page header, before the segment table. */
const PAGE_HEADER_BYTES = 27;

/** Granule position of a page on which no packet ends. */
const NO_GRANULE = 0xffff_ffff_ffff_ffffn;

/** Header-type flags (RFC 3533 §6). */
const FLAG_BOS = 0x02;
const FLAG_EOS = 0x04;

/** "OggS" capture pattern. */
const CAPTURE = [0x4f, 0x67, 0x67, 0x53] as const;

/** "OpusHead" magic. */
const OPUS_HEAD = [0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64] as const;

/** CRC-32 table of the OGG polynomial 0x04c11db7 (no reflection, init 0). */
const CRC_TABLE: Uint32Array = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let r = i << 24;
        for (let bit = 0; bit < 8; bit++) {
            r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
        }
        table[i] = r >>> 0;
    }
    return table;
})();

/** OGG page CRC over `bytes[start, end)` with the 4 CRC bytes counted as zero. */
function pageCrc(bytes: Uint8Array, start: number, end: number): number {
    let crc = 0;
    for (let i = start; i < end; i++) {
        const inCrcField = i >= start + 22 && i < start + 26;
        const byte = inCrcField ? 0 : (bytes[i] ?? 0);
        crc = ((crc << 8) ^ (CRC_TABLE[((crc >>> 24) ^ byte) & 0xff] ?? 0)) >>> 0;
    }
    return crc;
}

/** Tells whether `pattern` occurs in `bytes` at `offset`. */
function matchesAt(bytes: Uint8Array, offset: number, pattern: readonly number[]): boolean {
    if (offset < 0 || offset + pattern.length > bytes.length) return false;
    return pattern.every((value, i) => bytes[offset + i] === value);
}

/** One validated page. */
interface OggPage {
    readonly flags: number;
    readonly granule: bigint;
    readonly serial: number;
    readonly bodyStart: number;
    readonly end: number;
}

/** Reads and validates the page at `offset`; `undefined` when malformed. */
function readPage(bytes: Uint8Array, view: DataView, offset: number): OggPage | undefined {
    if (offset + PAGE_HEADER_BYTES > bytes.length) return undefined;
    if (!matchesAt(bytes, offset, CAPTURE) || bytes[offset + 4] !== 0) return undefined;
    const segmentCount = bytes[offset + 26] ?? 0;
    const bodyStart = offset + PAGE_HEADER_BYTES + segmentCount;
    if (bodyStart > bytes.length) return undefined;
    let bodyLength = 0;
    for (let i = 0; i < segmentCount; i++) bodyLength += bytes[offset + PAGE_HEADER_BYTES + i] ?? 0;
    const end = bodyStart + bodyLength;
    if (end > bytes.length) return undefined;
    if (pageCrc(bytes, offset, end) !== view.getUint32(offset + 22, true)) return undefined;
    return {
        flags: bytes[offset + 5] ?? 0,
        granule: view.getBigUint64(offset + 6, true),
        serial: view.getUint32(offset + 14, true),
        bodyStart,
        end
    };
}

/**
 * Reads the playable duration of an OGG/Opus clip.
 *
 * @param input - `bytes`: the whole clip.
 * @returns Seconds (fractional), or `undefined` when the clip is not one
 *   complete, well-formed OGG/Opus stream (see the module doc).
 *
 * @example
 * ```ts
 * const seconds = readOggOpusDurationSeconds({ bytes });
 * if (seconds === undefined || seconds > 120) refuse();
 * ```
 */
export function readOggOpusDurationSeconds(input: {
    readonly bytes: Uint8Array;
}): number | undefined {
    const { bytes } = input;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    const first = readPage(bytes, view, 0);
    if (first === undefined || (first.flags & FLAG_BOS) === 0) return undefined;
    if (!matchesAt(bytes, first.bodyStart, OPUS_HEAD) || first.bodyStart + 12 > first.end) {
        return undefined;
    }
    const preSkip = view.getUint16(first.bodyStart + 10, true);

    let last = first;
    let offset = first.end;
    while (offset < bytes.length) {
        if ((last.flags & FLAG_EOS) !== 0) return undefined; // data after end-of-stream
        const page = readPage(bytes, view, offset);
        if (page === undefined || page.serial !== first.serial) return undefined;
        last = page;
        offset = page.end;
    }
    if ((last.flags & FLAG_EOS) === 0 || last.granule === NO_GRANULE) return undefined;

    const samples = Number(last.granule) - preSkip;
    return samples > 0 ? samples / OPUS_GRANULE_RATE : 0;
}
