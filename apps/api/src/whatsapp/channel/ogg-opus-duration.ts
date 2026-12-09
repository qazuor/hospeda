/**
 * Duration of an OGG/Opus voice note (HOS-2923), read from the container
 * alone: no decoder, no dependency.
 *
 * Opus in OGG always counts granule positions at 48 kHz. The playable
 * duration is the last page's granule position minus the encoder pre-skip
 * declared in the `OpusHead` packet (RFC 7845 §4 and §5.1).
 *
 * Used to enforce the 2-minute cap after download and to price the call when
 * the transcription provider reports no duration. Anything that is not a
 * well-formed OGG/Opus stream answers `undefined` and the caller decides.
 *
 * @module whatsapp/channel/ogg-opus-duration
 */

/** Opus granule rate (RFC 7845 §4). */
const OPUS_GRANULE_RATE = 48_000;

/** Fixed part of an OGG page header, before the segment table. */
const PAGE_HEADER_BYTES = 27;

/** Granule position of a page on which no packet ends. */
const NO_GRANULE = 0xffff_ffff_ffff_ffffn;

/** "OggS" capture pattern. */
const CAPTURE = [0x4f, 0x67, 0x67, 0x53] as const;

/** "OpusHead" magic. */
const OPUS_HEAD = [0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64] as const;

/** Tells whether `pattern` occurs in `bytes` at `offset`. */
function matchesAt(bytes: Uint8Array, offset: number, pattern: readonly number[]): boolean {
    if (offset < 0 || offset + pattern.length > bytes.length) return false;
    return pattern.every((value, i) => bytes[offset + i] === value);
}

/** Size of the page header at `offset` (fixed part + segment table), if it fits. */
function headerSizeAt(bytes: Uint8Array, offset: number): number | undefined {
    if (!matchesAt(bytes, offset, CAPTURE) || bytes[offset + 4] !== 0) return undefined;
    const segmentCount = bytes[offset + 26];
    if (segmentCount === undefined) return undefined;
    const size = PAGE_HEADER_BYTES + segmentCount;
    return offset + size <= bytes.length ? size : undefined;
}

/** Reads the pre-skip from the first page's `OpusHead` packet. */
function readPreSkip(bytes: Uint8Array, view: DataView): number | undefined {
    const headerSize = headerSizeAt(bytes, 0);
    if (headerSize === undefined) return undefined;
    if (!matchesAt(bytes, headerSize, OPUS_HEAD) || headerSize + 12 > bytes.length) {
        return undefined;
    }
    return view.getUint16(headerSize + 10, true);
}

/** Granule position of the last page that carries one, scanning backwards. */
function readLastGranule(bytes: Uint8Array, view: DataView): bigint | undefined {
    for (let offset = bytes.length - PAGE_HEADER_BYTES; offset >= 0; offset--) {
        if (headerSizeAt(bytes, offset) === undefined) continue;
        const granule = view.getBigUint64(offset + 6, true);
        if (granule !== NO_GRANULE) return granule;
    }
    return undefined;
}

/**
 * Reads the playable duration of an OGG/Opus clip.
 *
 * @param input - `bytes`: the whole clip.
 * @returns Seconds (fractional), or `undefined` when the clip is not a
 *   well-formed OGG/Opus stream.
 *
 * @example
 * ```ts
 * const seconds = readOggOpusDurationSeconds({ bytes });
 * if (seconds !== undefined && seconds > 120) return 'too_long';
 * ```
 */
export function readOggOpusDurationSeconds(input: {
    readonly bytes: Uint8Array;
}): number | undefined {
    const { bytes } = input;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const preSkip = readPreSkip(bytes, view);
    if (preSkip === undefined) return undefined;
    const granule = readLastGranule(bytes, view);
    if (granule === undefined) return undefined;
    const samples = Number(granule) - preSkip;
    return samples > 0 ? samples / OPUS_GRANULE_RATE : 0;
}
