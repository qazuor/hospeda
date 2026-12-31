/**
 * Every column that can reference a stored photo is either read by
 * `mediaUsageModel` or excluded with a reason. A new photo column that nobody
 * classified would let its file be deleted while the row still shows it.
 *
 * It sees column NAMES only: a photo reference stored under an unrelated name (a
 * free JSON body, for example) is not caught here.
 */
import { getTableColumns, getTableName, is, Table } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
    MEDIA_USAGE_EXCLUDED_COLUMNS,
    MEDIA_USAGE_SOURCES
} from '../../../src/models/media/media-usage.columns.ts';
import * as schema from '../../../src/schemas/index.ts';

const PHOTO_COLUMN =
    /(^|_)(public_id|media|image|photo|logo|avatar|picture|cover|cloudinary)(_url|_caption|_alt)?$/;

const photoColumns = Object.values(schema)
    .filter((value): value is Table => is(value, Table))
    .flatMap((table) =>
        Object.values(getTableColumns(table)).map(
            (column) => `${getTableName(table)}.${column.name}`
        )
    )
    .filter((name) => PHOTO_COLUMN.test(name.split('.')[1] ?? ''));

const read = MEDIA_USAGE_SOURCES.flatMap(({ table, publicIds, urls }) =>
    [...publicIds, ...urls].map((column) => `${getTableName(table)}.${column.name}`)
);

describe('media usage columns', () => {
    it('classifies every photo column of the schema', () => {
        expect(photoColumns.length).toBeGreaterThan(20);
        const unclassified = [...new Set(photoColumns)].filter(
            (name) => !read.includes(name) && !(name in MEDIA_USAGE_EXCLUDED_COLUMNS)
        );
        expect(unclassified).toEqual([]);
    });

    it('never reads a column it also excludes', () => {
        expect(read.filter((name) => name in MEDIA_USAGE_EXCLUDED_COLUMNS)).toEqual([]);
    });
});
