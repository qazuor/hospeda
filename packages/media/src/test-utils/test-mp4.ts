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
    const mdia = box('mdia', hdlr(handler));
    const trak = box('trak', Buffer.concat([tkhd({ width, height }), mdia]));
    const moov = box(
        'moov',
        Buffer.concat([
            withMvhd
                ? mvhd({ timescale: 1000, duration: durationSeconds * 1000 })
                : Buffer.alloc(0),
            trak
        ])
    );
    return Buffer.concat([
        box('ftyp', ftypPayload),
        withMoov ? moov : Buffer.alloc(0),
        box('mdat', Buffer.alloc(padBytes))
    ]);
}
