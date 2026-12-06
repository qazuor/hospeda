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

function tkhd(input: { width: number; height: number }): Buffer {
    const p = Buffer.alloc(84);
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

function stsd(input: { width: number; height: number }): Buffer {
    const entry = Buffer.alloc(78);
    entry.writeUInt16BE(input.width, 32 - 8);
    entry.writeUInt16BE(input.height, 34 - 8);
    const entryBox = box('avc1', entry);
    const header = Buffer.alloc(8);
    header.writeUInt32BE(1, 4);
    return box('stsd', Buffer.concat([header, entryBox]));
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
    /** Dimensions claimed by the `stsd` sample entry, when different from `tkhd`. */
    readonly stsdWidth?: number;
    readonly stsdHeight?: number;
    /** Adds a second video track. */
    readonly secondVideoTrack?: boolean;
    /** Adds an audio track whose `mdhd` claims this duration. */
    readonly audioMdhdSeconds?: number;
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
    const track = (inputTrack: {
        readonly handler: string;
        readonly mediaSeconds?: number;
        readonly entry?: { width: number; height: number };
    }): Buffer => {
        const mdiaParts = [
            inputTrack.mediaSeconds === undefined
                ? Buffer.alloc(0)
                : mdhd({ timescale: 1000, duration: inputTrack.mediaSeconds * 1000 }),
            hdlr(inputTrack.handler),
            inputTrack.entry ? box('minf', box('stbl', stsd(inputTrack.entry))) : Buffer.alloc(0)
        ];
        return box(
            'trak',
            Buffer.concat([tkhd({ width, height }), box('mdia', Buffer.concat(mdiaParts))])
        );
    };
    const tracks = [
        track({
            handler,
            mediaSeconds: options.mdhdSeconds,
            entry:
                options.stsdWidth !== undefined && options.stsdHeight !== undefined
                    ? { width: options.stsdWidth, height: options.stsdHeight }
                    : undefined
        })
    ];
    if (options.secondVideoTrack) tracks.push(track({ handler: 'vide' }));
    if (options.audioMdhdSeconds !== undefined) {
        tracks.push(track({ handler: 'soun', mediaSeconds: options.audioMdhdSeconds }));
    }
    const moov = box(
        'moov',
        Buffer.concat([
            withMvhd
                ? mvhd({ timescale: 1000, duration: durationSeconds * 1000 })
                : Buffer.alloc(0),
            ...tracks
        ])
    );
    return Buffer.concat([
        box('ftyp', ftypPayload),
        withMoov ? moov : Buffer.alloc(0),
        box('mdat', Buffer.alloc(padBytes))
    ]);
}
