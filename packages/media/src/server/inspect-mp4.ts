/**
 * Minimal, dependency-free MP4 (ISO base media) container inspector (HOS-2033).
 *
 * The browser-declared MIME type and the provider's report are not trusted: this reads the
 * container itself to learn that the bytes are an MP4, that it holds a video track, and how
 * long and how large the video is. Only the boxes needed are parsed (`ftyp`, `moov`,
 * `mvhd`, `trak`, `tkhd`, `mdia`, `hdlr`); every read is bounds-checked so a corrupt or
 * hostile file fails closed instead of throwing.
 *
 * @module inspect-mp4
 */

/** Why an inspection refused the file. */
export type Mp4RejectionReason =
    | 'NOT_MP4'
    | 'CORRUPT'
    | 'NO_VIDEO_STREAM'
    | 'NO_DURATION'
    | 'MULTIPLE_VIDEO_TRACKS';

/** Successful inspection. */
export interface Mp4InspectionOk {
    readonly ok: true;
    /** Movie duration in milliseconds, from the `mvhd` box. */
    readonly durationMs: number;
    /** Width of the first video track in whole pixels. */
    readonly width: number;
    /** Height of the first video track in whole pixels. */
    readonly height: number;
}

/** Refused inspection. */
export interface Mp4InspectionFailure {
    readonly ok: false;
    readonly reason: Mp4RejectionReason;
}

/** Result of {@link inspectMp4}. */
export type Mp4InspectionResult = Mp4InspectionOk | Mp4InspectionFailure;

interface Box {
    readonly type: string;
    /** Offset of the first payload byte. */
    readonly start: number;
    /** Offset just after the last payload byte. */
    readonly end: number;
}

/** Brands that identify an MP4 family file (`ftyp` major brand). */
const MP4_MAJOR_BRANDS: ReadonlySet<string> = new Set([
    'isom',
    'iso2',
    'iso4',
    'iso5',
    'iso6',
    'mp41',
    'mp42',
    'avc1',
    'dash',
    'M4V ',
    'f4v ',
    'MSNV',
    'ndas'
]);

/**
 * Reads the sibling boxes between two offsets. Returns `null` when a box header is
 * truncated or its declared size leaves the parent.
 */
function readBoxes(input: {
    readonly buffer: Buffer;
    readonly from: number;
    readonly to: number;
}): readonly Box[] | null {
    const { buffer, from, to } = input;
    const boxes: Box[] = [];
    let offset = from;
    while (offset < to) {
        if (offset + 8 > to) return null;
        let size = buffer.readUInt32BE(offset);
        const type = buffer.toString('latin1', offset + 4, offset + 8);
        let header = 8;
        if (size === 1) {
            if (offset + 16 > to) return null;
            const big = buffer.readBigUInt64BE(offset + 8);
            if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
            size = Number(big);
            header = 16;
        } else if (size === 0) {
            size = to - offset;
        }
        if (size < header || offset + size > to) return null;
        boxes.push({ type, start: offset + header, end: offset + size });
        offset += size;
    }
    return boxes;
}

function findBox(boxes: readonly Box[], type: string): Box | undefined {
    return boxes.find((box) => box.type === type);
}

/**
 * Inspects an in-memory file and reports whether it is a usable MP4 video.
 *
 * @param input.buffer - The whole uploaded file.
 * @returns Duration and dimensions on success; a closed-set reason otherwise. A file with
 *   no readable duration is refused (`NO_DURATION`): the duration limit fails closed.
 */
export function inspectMp4(input: { readonly buffer: Buffer }): Mp4InspectionResult {
    const { buffer } = input;
    if (buffer.length < 16) return { ok: false, reason: 'NOT_MP4' };

    const top = readBoxes({ buffer, from: 0, to: buffer.length });
    if (top === null) {
        // A valid prefix with a damaged tail is corrupt; anything else is not an MP4.
        return buffer.toString('latin1', 4, 8) === 'ftyp'
            ? { ok: false, reason: 'CORRUPT' }
            : { ok: false, reason: 'NOT_MP4' };
    }
    const ftyp = findBox(top, 'ftyp');
    if (!ftyp || ftyp.end - ftyp.start < 8) return { ok: false, reason: 'NOT_MP4' };
    const major = buffer.toString('latin1', ftyp.start, ftyp.start + 4);
    if (!MP4_MAJOR_BRANDS.has(major)) return { ok: false, reason: 'NOT_MP4' };

    const moov = findBox(top, 'moov');
    if (!moov) return { ok: false, reason: 'CORRUPT' };
    const moovChildren = readBoxes({ buffer, from: moov.start, to: moov.end });
    if (moovChildren === null) return { ok: false, reason: 'CORRUPT' };

    const mvhd = findBox(moovChildren, 'mvhd');
    if (!mvhd) return { ok: false, reason: 'NO_DURATION' };
    const durationMs = readMovieDurationMs({ buffer, box: mvhd });
    if (durationMs === null || durationMs <= 0) return { ok: false, reason: 'NO_DURATION' };

    // The movie header, every track header and every media header each carry a duration:
    // a crafted file can understate one of them, so the LONGEST claim is the one enforced.
    let maxDurationMs = durationMs;
    let video: { width: number; height: number } | null = null;
    let videoTracks = 0;
    for (const trak of moovChildren.filter((box) => box.type === 'trak')) {
        const trakChildren = readBoxes({ buffer, from: trak.start, to: trak.end });
        if (trakChildren === null) return { ok: false, reason: 'CORRUPT' };
        const mdia = findBox(trakChildren, 'mdia');
        const tkhd = findBox(trakChildren, 'tkhd');
        if (!mdia || !tkhd) continue;
        const mdiaChildren = readBoxes({ buffer, from: mdia.start, to: mdia.end });
        if (mdiaChildren === null) return { ok: false, reason: 'CORRUPT' };
        const mdhd = findBox(mdiaChildren, 'mdhd');
        if (mdhd) {
            const mediaMs = readMovieDurationMs({ buffer, box: mdhd });
            if (mediaMs !== null) maxDurationMs = Math.max(maxDurationMs, mediaMs);
        }
        const hdlr = findBox(mdiaChildren, 'hdlr');
        if (!hdlr || hdlr.end - hdlr.start < 12) continue;
        if (buffer.toString('latin1', hdlr.start + 8, hdlr.start + 12) !== 'vide') continue;
        videoTracks += 1;
        const size = readTrackSize({ buffer, box: tkhd });
        if (size === null) return { ok: false, reason: 'CORRUPT' };
        const entry = readSampleEntrySize({ buffer, mdiaChildren });
        if (entry === 'corrupt') return { ok: false, reason: 'CORRUPT' };
        video = {
            width: Math.max(size.width, entry?.width ?? 0),
            height: Math.max(size.height, entry?.height ?? 0)
        };
    }
    if (videoTracks > 1) return { ok: false, reason: 'MULTIPLE_VIDEO_TRACKS' };
    if (video === null) return { ok: false, reason: 'NO_VIDEO_STREAM' };
    return { ok: true, durationMs: maxDurationMs, ...video };
}

/** Visual sample entry types whose width and height sit at a fixed offset. */
const VISUAL_ENTRY_TYPES: ReadonlySet<string> = new Set([
    'avc1',
    'avc3',
    'hvc1',
    'hev1',
    'vp09',
    'av01',
    'mp4v'
]);

/**
 * Reads width and height from the first visual sample entry of `minf/stbl/stsd`.
 * `null` when the path or entry type is absent (tkhd alone then applies); `'corrupt'`
 * when a declared box is truncated.
 */
function readSampleEntrySize(input: {
    readonly buffer: Buffer;
    readonly mdiaChildren: readonly Box[];
}): { readonly width: number; readonly height: number } | 'corrupt' | null {
    const { buffer } = input;
    let children: readonly Box[] = input.mdiaChildren;
    for (const type of ['minf', 'stbl']) {
        const next = findBox(children, type);
        if (!next) return null;
        const read = readBoxes({ buffer, from: next.start, to: next.end });
        if (read === null) return 'corrupt';
        children = read;
    }
    const stsd = findBox(children, 'stsd');
    if (!stsd || stsd.end - stsd.start < 8 + 36) return null;
    const entryStart = stsd.start + 8;
    const entryType = buffer.toString('latin1', entryStart + 4, entryStart + 8);
    if (!VISUAL_ENTRY_TYPES.has(entryType)) return null;
    return {
        width: buffer.readUInt16BE(entryStart + 32),
        height: buffer.readUInt16BE(entryStart + 34)
    };
}

/** Reads `timescale` and `duration` from a `mvhd` or `mdhd` box (version 0 and 1). */
function readMovieDurationMs(input: { readonly buffer: Buffer; readonly box: Box }): number | null {
    const { buffer, box } = input;
    if (box.end - box.start < 4) return null;
    const version = buffer.readUInt8(box.start);
    let timescale: number;
    let duration: number;
    if (version === 1) {
        if (box.end - box.start < 32) return null;
        timescale = buffer.readUInt32BE(box.start + 20);
        const big = buffer.readBigUInt64BE(box.start + 24);
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
        duration = Number(big);
    } else {
        if (box.end - box.start < 20) return null;
        timescale = buffer.readUInt32BE(box.start + 12);
        duration = buffer.readUInt32BE(box.start + 16);
    }
    if (timescale <= 0) return null;
    return Math.round((duration / timescale) * 1000);
}

/** Reads the 16.16 fixed point width and height at the end of a `tkhd` box. */
function readTrackSize(input: {
    readonly buffer: Buffer;
    readonly box: Box;
}): { readonly width: number; readonly height: number } | null {
    const { buffer, box } = input;
    if (box.end - box.start < 84) return null;
    const width = buffer.readUInt32BE(box.end - 8) / 65536;
    const height = buffer.readUInt32BE(box.end - 4) / 65536;
    if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
    return { width: Math.round(width), height: Math.round(height) };
}
