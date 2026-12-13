/**
 * Builds minimal synthetic MP4 buffers for tests (HOS-2033). Never touches the network.
 */
function box(type: string, payload: Buffer): Buffer {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(payload.length + 8, 0);
    header.write(type, 4, 'latin1');
    return Buffer.concat([header, payload]);
}

function mvhd(input: { timescale: number; duration: number }): Buffer {
    const p = Buffer.alloc(100);
    p.writeUInt32BE(input.timescale, 12);
    p.writeUInt32BE(input.duration, 16);
    return box('mvhd', p);
}

function tkhd(input: { width: number; height: number; duration: number }): Buffer {
    const p = Buffer.alloc(84);
    p.writeUInt32BE(input.duration, 20);
    p.writeUInt32BE(input.width * 65536, 76);
    p.writeUInt32BE(input.height * 65536, 80);
    return box('tkhd', p);
}

function mdhd(input: { timescale: number; duration: number }): Buffer {
    const p = Buffer.alloc(24);
    p.writeUInt32BE(input.timescale, 12);
    p.writeUInt32BE(input.duration, 16);
    return box('mdhd', p);
}

function hdlr(handler: string): Buffer {
    const p = Buffer.alloc(24);
    p.write(handler, 8, 'latin1');
    return box('hdlr', p);
}

/** Options of {@link buildMp4}. */
export interface BuildMp4Options {
    readonly durationSeconds?: number;
    readonly width?: number;
    readonly height?: number;
    readonly brand?: string;
    readonly handler?: string;
    readonly withMvhd?: boolean;
    readonly withMoov?: boolean;
    readonly padBytes?: number;
    /** Duration claimed by the video track's `mdhd`, when different from the movie header. */
    readonly mdhdSeconds?: number;
    /** Duration claimed by the video track's `tkhd` (movie timescale), default 0 (unset). */
    readonly tkhdSeconds?: number;
    /** Dimensions claimed by the `stsd` sample entry, when different from `tkhd`. */
    readonly stsdWidth?: number;
    readonly stsdHeight?: number;
    /** Adds a second video track. */
    readonly secondVideoTrack?: boolean;
    /** Adds an audio track whose `mdhd` claims this duration. */
    readonly audioMdhdSeconds?: number;
    readonly omitAudioMdhd?: boolean;
    /** Leaves the video track without an `mdhd`. */
    readonly omitMdhd?: boolean;
    /** `stsd` with zero entries (count 0). */
    readonly emptyStsd?: boolean;
    /** `stsd` declaring this many entries while holding one. */
    readonly stsdDeclaredCount?: number;
    /** Sample entry type of the video track (default `avc1`). */
    readonly entryType?: string;
    readonly secondEntryWidth?: number;
    /** Leaves out `stsz`. */
    readonly omitStsz?: boolean;
    /** `stsz` declaring zero samples. */
    readonly zeroSamples?: boolean;
    /** Leaves out the chunk offset table. */
    readonly omitStco?: boolean;
    /** Chunk offset written into `stco` (default 0, inside the file). */
    readonly chunkOffset?: number;
    /** `stco` declaring this many chunks while holding one. */
    readonly stcoDeclaredCount?: number;
    /** `stsz` fixed sample size and count (default 1 and 1). */
    readonly sampleSize?: number;
    readonly sampleCount?: number;
    /** Adds a top-level `moof` box (a fragment). */
    readonly withMoof?: boolean;
    /** Adds an `mvex` box inside `moov` (fragmented movie). */
    readonly withMvex?: boolean;
    /** Adds this many empty `free` boxes inside `moov` (box budget tests). */
    readonly extraBoxes?: number;
}

/** Builds a tiny but structurally valid MP4 (`ftyp` + `moov` + optional `mdat` padding). */
export function buildMp4(options: BuildMp4Options = {}): Buffer {
    const {
        durationSeconds = 10,
        width = 1280,
        height = 720,
        brand = 'isom',
        handler = 'vide',
        withMvhd = true,
        withMoov = true,
        padBytes = 0
    } = options;
    const ftypPayload = Buffer.alloc(8);
    ftypPayload.write(brand, 0, 'latin1');

    const stbl = (): Buffer => {
        const entryWidth = options.stsdWidth ?? width;
        const entryHeight = options.stsdHeight ?? height;
        const entryPayload = Buffer.alloc(78);
        entryPayload.writeUInt16BE(entryWidth, 24);
        entryPayload.writeUInt16BE(entryHeight, 26);
        const header = Buffer.alloc(8);
        const entries = [box(options.entryType ?? 'avc1', entryPayload)];
        if (options.secondEntryWidth !== undefined) {
            const second = Buffer.from(entryPayload);
            second.writeUInt16BE(options.secondEntryWidth, 24);
            entries.push(box('avc1', second));
        }
        header.writeUInt32BE(
            options.emptyStsd ? 0 : (options.stsdDeclaredCount ?? entries.length),
            4
        );
        const stsd = box('stsd', options.emptyStsd ? header : Buffer.concat([header, ...entries]));
        const stszPayload = Buffer.alloc(12);
        stszPayload.writeUInt32BE(options.sampleSize ?? 1, 4);
        stszPayload.writeUInt32BE(options.zeroSamples ? 0 : (options.sampleCount ?? 1), 8);
        const stcoPayload = Buffer.alloc(12);
        stcoPayload.writeUInt32BE(options.stcoDeclaredCount ?? 1, 4);
        stcoPayload.writeUInt32BE(options.chunkOffset ?? 0, 8);
        return box(
            'stbl',
            Buffer.concat([
                stsd,
                options.omitStsz ? Buffer.alloc(0) : box('stsz', stszPayload),
                options.omitStco ? Buffer.alloc(0) : box('stco', stcoPayload)
            ])
        );
    };

    const track = (input: {
        readonly handler: string;
        readonly mediaSeconds: number;
        readonly omitMdhd?: boolean;
        readonly tkhdSeconds?: number;
        readonly withTable: boolean;
    }): Buffer => {
        const mdiaParts = [
            input.omitMdhd
                ? Buffer.alloc(0)
                : mdhd({ timescale: 1000, duration: input.mediaSeconds * 1000 }),
            hdlr(input.handler),
            input.withTable ? box('minf', stbl()) : Buffer.alloc(0)
        ];
        return box(
            'trak',
            Buffer.concat([
                tkhd({ width, height, duration: (input.tkhdSeconds ?? 0) * 1000 }),
                box('mdia', Buffer.concat(mdiaParts))
            ])
        );
    };
    const tracks = [
        track({
            handler,
            mediaSeconds: options.mdhdSeconds ?? durationSeconds,
            omitMdhd: options.omitMdhd,
            tkhdSeconds: options.tkhdSeconds,
            withTable: handler === 'vide'
        })
    ];
    if (options.secondVideoTrack) {
        tracks.push(track({ handler: 'vide', mediaSeconds: durationSeconds, withTable: true }));
    }
    if (options.audioMdhdSeconds !== undefined) {
        tracks.push(
            track({
                handler: 'soun',
                mediaSeconds: options.audioMdhdSeconds,
                omitMdhd: options.omitAudioMdhd,
                withTable: false
            })
        );
    }
    const filler = Array.from({ length: options.extraBoxes ?? 0 }, () =>
        box('free', Buffer.alloc(0))
    );
    const moov = box(
        'moov',
        Buffer.concat([
            withMvhd
                ? mvhd({ timescale: 1000, duration: durationSeconds * 1000 })
                : Buffer.alloc(0),
            ...tracks,
            ...(options.withMvex ? [box('mvex', Buffer.alloc(0))] : []),
            ...filler
        ])
    );
    return Buffer.concat([
        box('ftyp', ftypPayload),
        withMoov ? moov : Buffer.alloc(0),
        box('mdat', Buffer.alloc(1 + padBytes)),
        ...(options.withMoof ? [box('moof', Buffer.alloc(8))] : [])
    ]);
}
