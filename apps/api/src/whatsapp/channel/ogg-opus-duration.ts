/**
 * Duration of an OGG/Opus voice note (HOS-2923), read from the container
 * alone: no decoder, no dependency.
 *
 * Two independent measures are taken (RFC 7845, RFC 6716):
 * - the GRANULE duration: the final page's granule position minus the encoder
 *   pre-skip declared in `OpusHead` (RFC 7845 §4 and §5.1). The sender writes
 *   that number, so on its own it can understate a clip at will;
 * - the PACKET duration: every audio packet is split out of the pages' lacing
 *   tables and its length in samples is read from its TOC byte (RFC 6716 §3.1):
 *   the frame size from `config = toc >> 3` and the frame count from `toc & 3`
 *   (byte 1 `& 0x3f` for code 3). A decoder would play exactly those samples,
 *   so padding hours of low-bitrate or DTX packets behind a short granule is
 *   measured for what it is.
 *
 * The reader returns the LARGER of the two. It does not reject a mismatch:
 * genuine encoders differ by the pre-skip and the end trim (a few ms), and a
 * lie in either direction can only make the answer longer, which the 2-minute
 * cap then refuses and the metering bills. A packet longer than 120 ms (the
 * Opus maximum), an empty packet or a code-3 packet with zero frames is
 * malformed.
 *
 * The cap depends on this number, so the reader FAILS CLOSED: it walks every
 * page from the first byte and answers `undefined` unless the whole buffer is
 * one well-formed logical stream: every page with the `OggS` capture, version
 * 0, a segment table and body that fit, a valid CRC-32 and the same serial
 * number; continuation flags that match the packets the lacing left open; the
 * first page flagged beginning-of-stream and carrying `OpusHead`; the second
 * packet `OpusTags`; the last page ending exactly at the end of the
 * buffer, closing its last packet and carrying a granule position. The last
 * page is NOT required to carry the end-of-stream flag (WhatsApp voice notes
 * do not set it; see {@link readOggOpusDurationSeconds}), but no page may
 * follow one that does. A truncated, crafted or multiplexed file therefore has no
 * duration, and the caller refuses it.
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
const FLAG_CONTINUED = 0x01;
const FLAG_BOS = 0x02;
const FLAG_EOS = 0x04;

/** "OggS" capture pattern. */
const CAPTURE = [0x4f, 0x67, 0x67, 0x53] as const;

/** "OpusHead" magic. */
const OPUS_HEAD = [0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64] as const;

/** "OpusTags" magic. */
const OPUS_TAGS = [0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73] as const;

/** Longest legal Opus packet: 120 ms at 48 kHz (RFC 6716 §3.2.5). */
const MAX_PACKET_SAMPLES = 5_760;

/** Frame sizes in 48 kHz samples by TOC mode (RFC 6716 §3.1, Table 2). */
const SILK_FRAME_SAMPLES = [480, 960, 1_920, 2_880] as const; // 10, 20, 40, 60 ms
const HYBRID_FRAME_SAMPLES = [480, 960] as const; // 10, 20 ms
const CELT_FRAME_SAMPLES = [120, 240, 480, 960] as const; // 2.5, 5, 10, 20 ms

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
    /** Offset of the segment (lacing) table. */
    readonly segmentStart: number;
    readonly segmentCount: number;
    readonly bodyStart: number;
    readonly end: number;
}

/** Reads and validates the page at `offset`; `undefined` when malformed. */
function readPage(bytes: Uint8Array, view: DataView, offset: number): OggPage | undefined {
    if (offset + PAGE_HEADER_BYTES > bytes.length) return undefined;
    if (!matchesAt(bytes, offset, CAPTURE) || bytes[offset + 4] !== 0) return undefined;
    const segmentStart = offset + PAGE_HEADER_BYTES;
    const segmentCount = bytes[offset + 26] ?? 0;
    const bodyStart = segmentStart + segmentCount;
    if (bodyStart > bytes.length) return undefined;
    let bodyLength = 0;
    for (let i = 0; i < segmentCount; i++) bodyLength += bytes[segmentStart + i] ?? 0;
    const end = bodyStart + bodyLength;
    if (end > bytes.length) return undefined;
    if (pageCrc(bytes, offset, end) !== view.getUint32(offset + 22, true)) return undefined;
    return {
        flags: bytes[offset + 5] ?? 0,
        granule: view.getBigUint64(offset + 6, true),
        serial: view.getUint32(offset + 14, true),
        segmentStart,
        segmentCount,
        bodyStart,
        end
    };
}

/** Samples of one frame of TOC configuration `config` (0..31). */
function frameSamples(config: number): number {
    if (config < 12) return SILK_FRAME_SAMPLES[config % 4] ?? 0;
    if (config < 16) return HYBRID_FRAME_SAMPLES[config % 2] ?? 0;
    return CELT_FRAME_SAMPLES[config % 4] ?? 0;
}

/**
 * Samples one audio packet decodes to, from its first two bytes and length
 * (RFC 6716 §3.1-§3.2); `undefined` when the packet is malformed or longer
 * than 120 ms.
 */
function audioPacketSamples(head: readonly number[], length: number): number | undefined {
    const toc = head[0];
    if (toc === undefined || length < 1) return undefined;
    const code = toc & 0x03;
    let frames: number;
    if (code === 0) frames = 1;
    else if (code === 3) {
        const countByte = head[1];
        if (countByte === undefined || length < 2) return undefined;
        frames = countByte & 0x3f;
        if (frames === 0) return undefined;
    } else frames = 2;
    const samples = frames * frameSamples(toc >> 3);
    return samples > 0 && samples <= MAX_PACKET_SAMPLES ? samples : undefined;
}

/** A packet being reassembled from lacing values: its first bytes and its length. */
interface PacketInProgress {
    readonly head: number[];
    length: number;
}

/** Bytes of a packet kept: enough for the `OpusTags` magic and the TOC. */
const PACKET_HEAD_BYTES = 8;

/**
 * Walks the packets of all pages and sums the samples of the audio packets.
 * Packet 0 must be `OpusHead`, packet 1 `OpusTags`; the rest are audio.
 *
 * @returns Total audio samples, or `undefined` when a packet or the lacing is malformed.
 */
function sumAudioPacketSamples(bytes: Uint8Array, pages: readonly OggPage[]): number | undefined {
    let packetIndex = 0;
    let samples = 0;
    let open: PacketInProgress | null = null;
    for (const page of pages) {
        const continued = (page.flags & FLAG_CONTINUED) !== 0;
        if (continued !== (open !== null)) return undefined;
        let position = page.bodyStart;
        for (let i = 0; i < page.segmentCount; i++) {
            const lacing = bytes[page.segmentStart + i] ?? 0;
            const packet: PacketInProgress = open ?? { head: [], length: 0 };
            for (let k = 0; k < lacing && packet.head.length < PACKET_HEAD_BYTES; k++) {
                packet.head.push(bytes[position + k] ?? 0);
            }
            packet.length += lacing;
            position += lacing;
            open = packet;
            if (lacing === 255) continue;
            // The packet ends here.
            if (packetIndex === 0) {
                if (!OPUS_HEAD.every((value, j) => packet.head[j] === value)) return undefined;
            } else if (packetIndex === 1) {
                if (!OPUS_TAGS.every((value, j) => packet.head[j] === value)) return undefined;
            } else {
                const packetSamples = audioPacketSamples(packet.head, packet.length);
                if (packetSamples === undefined) return undefined;
                samples += packetSamples;
            }
            packetIndex += 1;
            open = null;
        }
    }
    return open === null ? samples : undefined;
}

/**
 * Reads the playable duration of an OGG/Opus clip: the larger of the granule
 * duration and the packet duration (see the module doc).
 *
 * The end-of-stream flag on the last page is optional: WhatsApp (Android)
 * voice notes end on a page without it (measured, 2026-12-10). Dropping the
 * requirement cannot bypass the 2-minute cap: the flag never fed the measure.
 * The reader still walks the whole buffer, sums every packet's TOC duration
 * and takes the granule of the page that actually ends the buffer, so a clip
 * cannot be made to read shorter than it plays. Truncation is still caught
 * because the last page must be complete (it must end exactly at the buffer
 * end with a valid CRC), must close its last packet (no open lacing), and
 * must carry a real granule.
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

    const pages: OggPage[] = [first];
    let last = first;
    let offset = first.end;
    while (offset < bytes.length) {
        if ((last.flags & FLAG_EOS) !== 0) return undefined; // data after end-of-stream
        const page = readPage(bytes, view, offset);
        if (page === undefined || page.serial !== first.serial) return undefined;
        pages.push(page);
        last = page;
        offset = page.end;
    }
    if (last.granule === NO_GRANULE) return undefined;

    const packetSamples = sumAudioPacketSamples(bytes, pages);
    if (packetSamples === undefined) return undefined;

    const granuleSamples = Number(last.granule) - preSkip;
    const decodedSamples = packetSamples - preSkip;
    return Math.max(granuleSamples, decodedSamples, 0) / OPUS_GRANULE_RATE;
}
