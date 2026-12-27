/** HOS-4023 (HOS-55, AC-3.4) — the guard keeps out every photo read that does not say whose photos it wants. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    findOwnerlessReads,
    RAW_READ_EXCEPTIONS,
    type RawReadException,
    run
} from '../check-accommodation-media-owner';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';

const FILE = 'packages/service-core/src/services/accommodation/reader.ts';
const IMPORT =
    "import { AccommodationMediaModel, accommodationMedia, accommodationMediaModel } from '@repo/db';\n";
const OK_CALL = `${IMPORT}await accommodationMediaModel.findFeatured({ accommodationId, owner: 'listing' });\n`;

/** The source of a `sql` template: a text and the expression interpolated after it. */
function sqlTag([text, expression]: readonly [string, string]): string {
    return `sql\`${text}\${${expression}}\`;`;
}

const tempDirs: string[] = [];
afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The rule and line of each finding in a file that starts with the import (line 1). */
function rules(body: string, header = IMPORT): readonly string[] {
    return findOwnerlessReads({ file: FILE, source: header + body }).findings.map(
        ({ rule, line }) => `${rule}:${line}`
    );
}

function check(
    files: Readonly<Record<string, string>>,
    exceptions: readonly RawReadException[] = []
) {
    const root = mkdtempSync(path.join(tmpdir(), 'hos-4023-'));
    tempDirs.push(root);
    execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'pipe' });
    for (const [file, source] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), source);
    }
    return run({ root, exceptions });
}

describe('direct reads of the table', () => {
    it.each([
        ['from', 'db.select().from(accommodationMedia);'],
        ['join', 'db.select().from(x).leftJoin(accommodationMedia, eq(a, b));'],
        ['namespace', 'db.select().from(schema.accommodationMedia);'],
        ['alias', "const m = alias(accommodationMedia, 'm');"],
        ['relational query', 'db.query.accommodationMedia.findMany();'],
        ['relational query by string', "db.query['accommodationMedia'].findMany();"],
        [
            'relation of the listing',
            'db.query.accommodations.findFirst({ with: { media: true } });'
        ],
        ['sql text', sqlTag(['SELECT url FROM accommodation_media WHERE id = ', 'id'])],
        ['sql join', "sql.raw('SELECT 1 FROM a JOIN public.accommodation_media m ON true');"],
        ['sql with the table object', sqlTag(['SELECT 1 FROM ', 'accommodationMedia'])],
        ['table name to build sql', "sql.identifier('accommodation_media');"]
    ])('rejects %s', (_name, body) => {
        expect(rules(body)).toEqual(['raw:2']);
    });

    it('rejects the table imported under another name', () => {
        const header = "import { accommodationMedia as photos } from '@repo/db';\n";
        expect(rules('db.select().from(photos);', header)).toEqual(['raw:2']);
    });

    it('accepts writes, columns, and the tables of other verticals', () => {
        const body = [
            'db.update(accommodationMedia).set({ sortOrder: 1 });',
            'const id = accommodationMedia.id;',
            'db.select().from(venueMedia);',
            'db.query.accommodations.findFirst({ with: { destination: true } });',
            "const reason = 'accommodation_media_owner';"
        ].join('\n');
        expect(rules(body)).toEqual([]);
    });
});

describe('finders of the model', () => {
    it.each([
        ['the singleton', 'accommodationMediaModel.findByAccommodation({ accommodationId });'],
        ['a new instance', 'new AccommodationMediaModel().findFeatured({ accommodationId });'],
        [
            'a variable',
            'const m = new AccommodationMediaModel(); m.findFeatured({ accommodationId });'
        ],
        [
            'a member',
            'class S { f() { return this._accommodationMediaModel.findFeatured({ id }); } }'
        ],
        [
            'a member with another name',
            'class S { constructor(private readonly photos: AccommodationMediaModel) {} f() { return this.photos.findFeatured({ id }); } }'
        ],
        [
            'a parameter',
            'function f(m: AccommodationMediaModel) { return m.findFeatured({ id }); }'
        ],
        [
            'a Pick through a local type',
            "type P = Pick<AccommodationMediaModel, 'findFeatured'>; function f(m: P) { return m.findFeatured({ id }); }"
        ],
        ['an unknown receiver of the exclusive method', 'reader.findByAccommodations({ ids });'],
        ['owner hidden in a spread', 'accommodationMediaModel.findFeatured({ id, ...filter });'],
        ['a variable argument', 'accommodationMediaModel.findFeatured(input);']
    ])('rejects %s without owner', (_name, body) => {
        expect(rules(body)).toEqual(['owner:2']);
    });

    it('rejects the model imported under another name', () => {
        const header = "import { accommodationMediaModel as photos } from '@repo/db';\n";
        expect(rules('photos.findFeatured({ id });', header)).toEqual(['owner:2']);
    });

    it('accepts a written owner in any of its forms', () => {
        const body = [
            "accommodationMediaModel.findByAccommodation({ accommodationId, owner: 'listing' });",
            'accommodationMediaModel.findByAccommodations({ ids, owner: { unitGroupId } });',
            'accommodationMediaModel.findFeatured({ accommodationId, owner });'
        ].join('\n');
        expect(rules(body)).toEqual([]);
    });

    it('accepts the methods of the same name of other models', () => {
        const body = [
            'venueMediaModel.findFeatured({ venueId });',
            'const media = new EventMediaModel(); media.findFeatured({ eventId });',
            'occupancyModel.findByAccommodation({ accommodationId });',
            'class S { f() { return this.model.findAll({ ownerId }); } }'
        ].join('\n');
        expect(rules(body)).toEqual([]);
    });
});

describe('inherited reads', () => {
    it.each([
        'findAll',
        'findOne',
        'count',
        'findWithRelations',
        'findOneWithRelations',
        'findAllWithRelations'
    ])('rejects %s without unitGroupId, and accepts it with one', (method) => {
        expect(rules(`accommodationMediaModel.${method}({ accommodationId });`)).toEqual([
            'inherited:2'
        ]);
        expect(
            rules(`accommodationMediaModel.${method}({ accommodationId, unitGroupId: null });`)
        ).toEqual([]);
    });
});

describe('the model handed to a helper', () => {
    const port = (rest: string) =>
        `run({ mediaModel: this._accommodationMediaModel, ownerKey: 'accommodationId'${rest} });`;

    it('asks for a gallery scope that names the group', () => {
        expect(rules(port(''))).toEqual(['port:2']);
        expect(rules(port(', galleryScope: {}'))).toEqual(['port:2']);
        expect(rules(port(', galleryScope: { unitGroupId: null }'))).toEqual([]);
        expect(rules("run({ mediaModel, ownerKey: 'venueId' });")).toEqual([]);
    });
});

describe('the run over a tree', () => {
    const RAW = `${IMPORT}db.select().from(accommodationMedia);\n`;
    const LOADER = 'packages/service-core/src/loader.ts';

    it('names the file and the line of a call without owner', () => {
        const { exitCode, output } = check({
            [FILE]: OK_CALL,
            'apps/api/src/routes/similar.ts': `${IMPORT}\n\naccommodationMediaModel.findByAccommodations({ ids });\n`
        });
        expect(exitCode).toBe(1);
        expect(output).toContain('FAIL (owner) apps/api/src/routes/similar.ts:4');
    });

    it('accepts a listed direct read, and rejects a second one in the same file', () => {
        const exceptions = [{ file: LOADER, reads: 1, why: 'x' }];
        expect(check({ [FILE]: OK_CALL, [LOADER]: RAW }, exceptions).exitCode).toBe(0);
        const twice = check({ [FILE]: OK_CALL, [LOADER]: `${RAW}${RAW}` }, exceptions);
        expect(twice.exitCode).toBe(1);
        expect(twice.output).toContain(`FAIL (exception) ${LOADER}`);
    });

    it('does not let an exception cover a call without owner', () => {
        const source = `${RAW}accommodationMediaModel.findFeatured({ id });\n`;
        const { output } = check({ [FILE]: OK_CALL, [LOADER]: source }, [
            { file: LOADER, reads: 1, why: 'x' }
        ]);
        expect(output).toContain(`FAIL (owner) ${LOADER}:3`);
    });

    it('rejects an exception that no longer matches a read or a file', () => {
        for (const file of [FILE, 'packages/db/src/gone.ts']) {
            const { exitCode, output } = check({ [FILE]: OK_CALL }, [{ file, reads: 1, why: 'x' }]);
            expect(exitCode).toBe(1);
            expect(output).toContain(`FAIL (exception) ${file}`);
        }
    });

    it('fails when it finds no call to check', () => {
        const { exitCode, output } = check({ [FILE]: 'export const x = 1;\n' });
        expect(exitCode).toBe(1);
        expect(output).toContain('FAIL (scan)');
    });

    it('ignores tests, the model and the schemas', () => {
        const { exitCode } = check({
            [FILE]: OK_CALL,
            'packages/service-core/src/reader.test.ts': RAW,
            'packages/db/src/models/accommodation/accommodationMedia.model.ts': RAW,
            'packages/db/src/schemas/accommodation/media.ts': RAW
        });
        expect(exitCode).toBe(0);
    });

    it('gives every exception a reason', () => {
        expect(RAW_READ_EXCEPTIONS.every(({ why }) => why.length > 20)).toBe(true);
    });

    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:accommodation-media-owner' }))(
        'passes over this repository',
        () => {
            const { exitCode, output } = run();
            expect(output).toContain('OK accommodation-media-owner');
            expect(exitCode).toBe(0);
        }
    );
});
