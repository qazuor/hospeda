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
    | 'MULTIPLE_VIDEO_TRACKS'
    | 'FRAGMENTED_MP4';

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

/** Total boxes the parser reads in one file; a crafted file cannot make it walk millions. */
const MAX_BOXES = 10_000;

/** Shared box counter of one inspection. */
interface BoxBudget {
    remaining: number;
}

/**
 * Reads the sibling boxes between two offsets. Returns `null` when a box header is
 * truncated, its declared size leaves the parent, or the box budget is spent.
 */
function readBoxes(input: {
    readonly buffer: Buffer;
    readonly from: number;
    readonly to: number;
    readonly budget: BoxBudget;
}): readonly Box[] | null {
    const { buffer, from, to, budget } = input;
    const boxes: Box[] = [];
    let offset = from;
    while (offset < to) {
        if (offset + 8 > to) return null;
        budget.remaining -= 1;
        if (budget.remaining < 0) return null;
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

const corrupt = { ok: false, reason: 'CORRUPT' } as const;

/**
 * Inspects an in-memory file and reports whether it is a usable MP4 video.
 *
 * Every duration the container declares (`mvhd`, each track's `tkhd` and `mdhd`) is read and
 * the LONGEST is enforced; every dimension claim (`tkhd`, the `stsd` sample entry) likewise.
 * A track the parser cannot fully read is REJECTED, never skipped: skipping is how a crafted
 * file hides a longer or larger stream from the limits. A video track must carry a recognised
 * sample entry and at least one sample.
 *
 * @param input.buffer - The whole uploaded file.
 * @returns Duration and dimensions on success; a closed-set reason otherwise. A file with
 *   no readable duration is refused (`NO_DURATION`): the duration limit fails closed.
 */
export function inspectMp4(input: { readonly buffer: Buffer }): Mp4InspectionResult {
    const { buffer } = input;
    if (buffer.length < 16) return { ok: false, reason: 'NOT_MP4' };
    const budget: BoxBudget = { remaining: MAX_BOXES };

    const top = readBoxes({ buffer, from: 0, to: buffer.length, budget });
    if (top === null) {
        // A valid prefix with a damaged tail is corrupt; anything else is not an MP4.
        return buffer.toString('latin1', 4, 8) === 'ftyp'
            ? corrupt
            : { ok: false, reason: 'NOT_MP4' };
    }
    const ftyp = findBox(top, 'ftyp');
    if (!ftyp || ftyp.end - ftyp.start < 8) return { ok: false, reason: 'NOT_MP4' };
    const major = buffer.toString('latin1', ftyp.start, ftyp.start + 4);
    if (!MP4_MAJOR_BRANDS.has(major)) return { ok: false, reason: 'NOT_MP4' };

    // A fragmented MP4 keeps its real timing in `moof`/`traf` boxes this parser does not read
    // (a hybrid file reported 1 s against a real 2.17 s): refuse it instead of trusting `moov`.
    if (top.some((box) => box.type === 'moof' || box.type === 'mfra')) {
        return { ok: false, reason: 'FRAGMENTED_MP4' };
    }
    const moov = findBox(top, 'moov');
    if (!moov) return corrupt;
    const moovChildren = readBoxes({ buffer, from: moov.start, to: moov.end, budget });
    if (moovChildren === null) return corrupt;
    if (findBox(moovChildren, 'mvex')) return { ok: false, reason: 'FRAGMENTED_MP4' };

    const mvhd = findBox(moovChildren, 'mvhd');
    if (!mvhd) return { ok: false, reason: 'NO_DURATION' };
    const movie = readHeaderTimes({ buffer, box: mvhd });
    if (movie === null || movie.durationMs <= 0) return { ok: false, reason: 'NO_DURATION' };

    let maxDurationMs = movie.durationMs;
    let video: { width: number; height: number } | null = null;
    let videoTracks = 0;
    for (const trak of moovChildren.filter((box) => box.type === 'trak')) {
        const trakChildren = readBoxes({ buffer, from: trak.start, to: trak.end, budget });
        if (trakChildren === null) return corrupt;
        const mdia = findBox(trakChildren, 'mdia');
        const tkhd = findBox(trakChildren, 'tkhd');
        if (!mdia || !tkhd) return corrupt;
        const mdiaChildren = readBoxes({ buffer, from: mdia.start, to: mdia.end, budget });
        if (mdiaChildren === null) return corrupt;

        const track = readTrackHeader({ buffer, box: tkhd, movieTimescale: movie.timescale });
        if (track === null) return corrupt;
        maxDurationMs = Math.max(maxDurationMs, track.durationMs);

        const mdhd = findBox(mdiaChildren, 'mdhd');
        const media = mdhd ? readHeaderTimes({ buffer, box: mdhd }) : null;
        if (media === null) return corrupt;
        maxDurationMs = Math.max(maxDurationMs, media.durationMs);

        const hdlr = findBox(mdiaChildren, 'hdlr');
        if (!hdlr || hdlr.end - hdlr.start < 12) return corrupt;
        if (buffer.toString('latin1', hdlr.start + 8, hdlr.start + 12) !== 'vide') continue;

        videoTracks += 1;
        const entry = readVideoSampleTable({
            buffer,
            mdiaChildren,
            budget,
            mdatBytes: top
                .filter((box) => box.type === 'mdat')
                .reduce((total, box) => total + (box.end - box.start), 0)
        });
        if (entry === 'corrupt') return corrupt;
        if (entry === 'no-samples') return { ok: false, reason: 'NO_VIDEO_STREAM' };
        video = {
            width: Math.max(track.width, entry.width),
            height: Math.max(track.height, entry.height)
        };
    }
    if (videoTracks > 1) return { ok: false, reason: 'MULTIPLE_VIDEO_TRACKS' };
    if (video === null) return { ok: false, reason: 'NO_VIDEO_STREAM' };
    if (!top.some((box) => box.type === 'mdat' && box.end > box.start)) {
        return { ok: false, reason: 'NO_VIDEO_STREAM' };
    }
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
 * Reads the largest dimensions declared by the visual sample descriptions and checks
 * the sample size table. `'corrupt'` when `stsd` is missing, empty, malformed, its
 * declared entry count disagrees with its size, or the entry type is not a recognised
 * visual one; `'no-samples'` when `stsz`/`stz2` is absent or declares zero samples.
 */
function readVideoSampleTable(input: {
    readonly buffer: Buffer;
    readonly mdiaChildren: readonly Box[];
    readonly budget: BoxBudget;
    /** Total payload bytes of the file's `mdat` boxes: the ceiling for the track's samples. */
    readonly mdatBytes: number;
}): { readonly width: number; readonly height: number } | 'corrupt' | 'no-samples' {
    const { buffer, budget } = input;
    let children: readonly Box[] = input.mdiaChildren;
    for (const type of ['minf', 'stbl']) {
        const next = findBox(children, type);
        if (!next) return 'corrupt';
        const read = readBoxes({ buffer, from: next.start, to: next.end, budget });
        if (read === null) return 'corrupt';
        children = read;
    }
    const stsd = findBox(children, 'stsd');
    if (!stsd || stsd.end - stsd.start < 8) return 'corrupt';
    const entryCount = buffer.readUInt32BE(stsd.start + 4);
    // Each entry is at least a box header: a count the size cannot hold is a lie.
    if (entryCount < 1 || entryCount * 8 > stsd.end - stsd.start - 8) return 'corrupt';
    const entries = readBoxes({ buffer, from: stsd.start + 8, to: stsd.end, budget });
    if (entries === null || entries.length !== entryCount) return 'corrupt';
    let width = 0;
    let height = 0;
    for (const entry of entries) {
        if (!VISUAL_ENTRY_TYPES.has(entry.type) || entry.end - entry.start < 78) return 'corrupt';
        // Visual sample entry payload: 6 reserved + 2 index + 16 predefined, then width, height.
        const entryWidth = buffer.readUInt16BE(entry.start + 24);
        const entryHeight = buffer.readUInt16BE(entry.start + 26);
        if (entryWidth === 0 || entryHeight === 0) return 'corrupt';
        width = Math.max(width, entryWidth);
        height = Math.max(height, entryHeight);
    }

    const sizes = findBox(children, 'stsz') ?? findBox(children, 'stz2');
    if (!sizes) return 'no-samples';
    if (sizes.end - sizes.start < 12 || buffer.readUInt8(sizes.start) !== 0) return 'corrupt';
    const count = buffer.readUInt32BE(sizes.start + 8);
    if (count === 0) return 'no-samples';
    let tableBytes: number;
    if (sizes.type === 'stsz') {
        tableBytes = buffer.readUInt32BE(sizes.start + 4) === 0 ? count * 4 : 0;
    } else {
        const bits = buffer.readUInt8(sizes.start + 7);
        if (bits !== 4 && bits !== 8 && bits !== 16) return 'corrupt';
        tableBytes = Math.ceil((count * bits) / 8);
    }
    if (sizes.end - sizes.start !== 12 + tableBytes) return 'corrupt';

    // Sample bounds: the samples must fit the media data, and every chunk must start inside
    // the file. A track that declares more samples than the file can hold, or chunks that
    // point outside it, is lying about its own size.
    let sampleBytes = 0;
    if (sizes.type === 'stsz') {
        const fixed = buffer.readUInt32BE(sizes.start + 4);
        if (fixed === 0) {
            for (let i = 0; i < count; i += 1) {
                sampleBytes += buffer.readUInt32BE(sizes.start + 12 + i * 4);
            }
        } else {
            sampleBytes = fixed * count;
        }
        // No media data at all is reported as a missing stream by the caller, not as a lie here.
        if (input.mdatBytes > 0 && sampleBytes > input.mdatBytes) return 'corrupt';
    }
    const offsets = findBox(children, 'stco') ?? findBox(children, 'co64');
    if (!offsets || offsets.end - offsets.start < 8 || buffer.readUInt8(offsets.start) !== 0) {
        return 'corrupt';
    }
    const width64 = offsets.type === 'co64';
    const chunkCount = buffer.readUInt32BE(offsets.start + 4);
    if (chunkCount === 0 || offsets.end - offsets.start !== 8 + chunkCount * (width64 ? 8 : 4)) {
        return 'corrupt';
    }
    for (let i = 0; i < chunkCount; i += 1) {
        const at = offsets.start + 8 + i * (width64 ? 8 : 4);
        const offset = width64 ? Number(buffer.readBigUInt64BE(at)) : buffer.readUInt32BE(at);
        if (!Number.isFinite(offset) || offset >= buffer.length) return 'corrupt';
    }
    return { width, height };
}

/** Result of reading a `mvhd`/`mdhd` box. */
interface HeaderTimes {
    readonly timescale: number;
    readonly durationMs: number;
}

/** Reads `timescale` and `duration` from a `mvhd` or `mdhd` box (version 0 and 1). */
function readHeaderTimes(input: {
    readonly buffer: Buffer;
    readonly box: Box;
}): HeaderTimes | null {
    const { buffer, box } = input;
    if (box.end - box.start < 4) return null;
    const version = buffer.readUInt8(box.start);
    if (version !== 0 && version !== 1) return null;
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
    return { timescale, durationMs: Math.round((duration / timescale) * 1000) };
}

/**
 * Reads a `tkhd`: its duration (in MOVIE timescale units) and the 16.16 fixed point width
 * and height at its end. `null` when truncated.
 */
function readTrackHeader(input: {
    readonly buffer: Buffer;
    readonly box: Box;
    readonly movieTimescale: number;
}): { readonly durationMs: number; readonly width: number; readonly height: number } | null {
    const { buffer, box, movieTimescale } = input;
    if (box.end - box.start < 4) return null;
    const version = buffer.readUInt8(box.start);
    if (version !== 0 && version !== 1) return null;
    const minimum = version === 1 ? 96 : 84;
    if (box.end - box.start < minimum) return null;
    const duration =
        version === 1
            ? Number(buffer.readBigUInt64BE(box.start + 28))
            : buffer.readUInt32BE(box.start + 20);
    if (!Number.isFinite(duration)) return null;
    const width = buffer.readUInt32BE(box.start + minimum - 8) / 65536;
    const height = buffer.readUInt32BE(box.start + minimum - 4) / 65536;
    if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
    return {
        durationMs: Math.round((duration / movieTimescale) * 1000),
        width: Math.round(width),
        height: Math.round(height)
    };
}
