/**
 * @file event.model.contact-info-merge.test.ts
 * @description A partial `contactInfo` PATCH on `events` must NOT wipe the
 * column (HOS-3877, AC-F1-2.2).
 *
 * `events.contact` (DATABASE column name) is one JSONB column that holds the
 * shared `ContactInfo` shape. Until this change the Drizzle property was
 * declared as `contact`, which no schema, service or form ever sent — Drizzle
 * dropped the unknown `contactInfo` key on both write and read, so a contact
 * edit silently saved nothing. The property now matches the schema key
 * `contactInfo` while the DATABASE column keeps its historical name, so no
 * migration is produced.
 *
 * `BaseModelImpl.update()` replaces a JSONB column wholesale unless the model
 * opts the column into merge semantics via `mergeableJsonbColumns` — the
 * property rename alone is not enough: a patch of
 * `{ contactInfo: { mobilePhone: '...' } }` would still have deleted the
 * stored email. `EventModel` now declares `contactInfo` mergeable, so the
 * stored siblings survive a phone-only save and a cleared field travels as an
 * explicit per-key `null`.
 *
 * These assertions are about the SQL the model emits, so they need no
 * database: the merge path is observable as (a) a transaction being opened,
 * and (b) the `SET` value for `contactInfo` being a
 * `COALESCE(existing,'{}') || patch` SQL fragment rather than the plain patch
 * object — mirroring `eventOrganizer.model.contact-info-merge.test.ts`.
 *
 * @module models/event/event.model.contact-info-merge
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as clientModule from '../../src/client';
import { setDb } from '../../src/client';
import { EventModel } from '../../src/models/event/event.model';
import { events } from '../../src/schemas/event/event.dbschema';
import type { DrizzleClient } from '../../src/types';
import { buildMergeSetClause } from '../../src/utils/jsonb-merge';

/** The exact shape a "save my phone" PATCH sends. */
const PHONE_PATCH = { mobilePhone: '+541112345678' } as const;

/** The actor id `BaseCrudService` staples onto every update payload. */
const ACTOR_ID = '00000000-0000-4000-8000-000000000001';

/**
 * Minimal transaction-client stub supporting the two calls the merge path
 * makes: `execute()` for the `SELECT ... FOR UPDATE` lock and
 * `update().set().where().returning()` for the write itself.
 */
function buildMockInnerTx() {
    const returning = vi.fn().mockResolvedValue([{ id: 'event-1' }]);
    const where = vi.fn(() => ({ returning }));
    const set = vi.fn(() => ({ where }));
    const update = vi.fn(() => ({ set }));
    const execute = vi.fn().mockResolvedValue({ rows: [{ id: 'event-1' }] });

    return { execute, update, set, where, returning };
}

/** Minimal non-transactional client for the plain-replacement path. */
function buildMockPlainDb() {
    const returning = vi.fn().mockResolvedValue([{ id: 'event-1' }]);
    const where = vi.fn(() => ({ returning }));
    const set = vi.fn(() => ({ where }));
    const update = vi.fn(() => ({ set }));

    return { update, set };
}

/** Every string chunk of a Drizzle SQL fragment, flattened. */
function sqlStringChunks(fragment: unknown): string[] {
    const chunks = (fragment as { queryChunks?: unknown[] })?.queryChunks ?? [];
    const out: string[] = [];
    for (const chunk of chunks) {
        if (typeof chunk === 'string') {
            out.push(chunk);
            continue;
        }
        const value = (chunk as { value?: unknown })?.value;
        if (typeof value === 'string') out.push(value);
        if (Array.isArray(value)) {
            for (const v of value) if (typeof v === 'string') out.push(v);
        }
    }
    return out;
}

/**
 * The fragment's chunks as an ORDER-BEARING token list.
 *
 * {@link sqlStringChunks} silently DROPS the column chunk — a Drizzle column
 * carries no `.value` — so a shape derived from it cannot tell
 * `COALESCE(column, '{}')` from `COALESCE('{}', column)`, nor the left
 * operand of `||` from the right.
 */
function sqlShape(fragment: unknown): string[] {
    const chunks = (fragment as { queryChunks?: unknown[] })?.queryChunks ?? [];
    return chunks.map((chunk) => {
        if (typeof chunk === 'string') return `<value:${chunk}>`;
        const value = (chunk as { value?: unknown })?.value;
        if (Array.isArray(value)) return value.join('');
        if (typeof value === 'string') return value;
        const name = (chunk as { name?: unknown })?.name;
        if (typeof name === 'string') return `<column:${name}>`;
        return '<unknown>';
    });
}

describe('EventModel — `contactInfo` is a mergeable JSONB column (HOS-3877)', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        setDb(null as unknown as DrizzleClient);
    });

    it('declares exactly `media` and `contactInfo` as mergeable', () => {
        // Non-vacuity pin: catches both "declaration removed" and "list
        // silently widened to every JSONB column" mutations.
        const mergeable = (
            new EventModel() as unknown as { mergeableJsonbColumns: readonly string[] }
        ).mergeableJsonbColumns;

        expect([...mergeable]).toStrictEqual(['media', 'contactInfo']);
    });

    it('opens a transaction for a partial `contactInfo` patch instead of replacing the column', async () => {
        // Arrange
        const innerTx = buildMockInnerTx();
        const withTransaction = vi
            .spyOn(clientModule, 'withTransaction')
            .mockImplementation(async (callback) => callback(innerTx as unknown as DrizzleClient));
        setDb({} as unknown as DrizzleClient);

        // Act
        await new EventModel().update({ id: 'event-1' }, { contactInfo: PHONE_PATCH });

        // Assert — the merge path is the one that locks the row first.
        expect(withTransaction).toHaveBeenCalledOnce();
        expect(innerTx.execute).toHaveBeenCalledOnce();
        expect(innerTx.update).toHaveBeenCalledOnce();
    });

    it('takes the merge path for the MIXED payload production actually sends', async () => {
        // Arrange — nothing ever reaches this model with `{ contactInfo }`
        // alone: `BaseCrudService` staples `updatedById` onto every update.
        const innerTx = buildMockInnerTx();
        const withTransaction = vi
            .spyOn(clientModule, 'withTransaction')
            .mockImplementation(async (callback) => callback(innerTx as unknown as DrizzleClient));
        setDb(buildMockPlainDb() as unknown as DrizzleClient);

        // Act
        await new EventModel().update({ id: 'event-1' }, {
            contactInfo: PHONE_PATCH,
            updatedById: ACTOR_ID
        } as unknown as Parameters<EventModel['update']>[1]);

        // Assert — the merge path, not the replacement path.
        expect(withTransaction).toHaveBeenCalledOnce();
        const setPayload = innerTx.set.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(
            Array.isArray((setPayload?.contactInfo as { queryChunks?: unknown[] })?.queryChunks)
        ).toBe(true);
        // ...and the sibling key rides along as a plain replacement.
        expect(setPayload?.updatedById).toBe(ACTOR_ID);
    });

    it('writes `contactInfo` as a merge fragment, never as the bare patch object', async () => {
        // Arrange
        const innerTx = buildMockInnerTx();
        vi.spyOn(clientModule, 'withTransaction').mockImplementation(async (callback) =>
            callback(innerTx as unknown as DrizzleClient)
        );
        setDb({} as unknown as DrizzleClient);

        // Act
        await new EventModel().update({ id: 'event-1' }, { contactInfo: PHONE_PATCH });

        // Assert — a plain object here would wipe every other contact field.
        const setPayload = innerTx.set.mock.calls[0]?.[0] as Record<string, unknown>;
        const contactValue = setPayload?.contactInfo as { queryChunks?: unknown[] };

        expect(Array.isArray(contactValue?.queryChunks)).toBe(true);

        const emitted = sqlStringChunks(contactValue).join(' ');
        expect(emitted).toContain('||');
        expect(emitted).toContain('COALESCE');
    });

    it('saving a phone serialises ONLY the phone — the stored email survives the `||` merge', () => {
        // Arrange: the real `events` table and the real mergeable list.
        const mergeable = (
            new EventModel() as unknown as { mergeableJsonbColumns: readonly string[] }
        ).mergeableJsonbColumns;

        // Act
        const result = buildMergeSetClause({ contactInfo: PHONE_PATCH }, events, mergeable);

        // Assert — the patch travels verbatim; the stored `personalEmail` is
        // never named in the SET, so `||` preserves it.
        const chunks = sqlStringChunks(result.contactInfo);
        expect(chunks).toStrictEqual(expect.arrayContaining([JSON.stringify(PHONE_PATCH)]));
        const emitted = chunks.join(' ');
        expect(emitted).not.toContain('personalEmail');
        expect(emitted).not.toContain('whatsapp');
        expect(emitted).not.toContain('website');
    });

    it('merges onto the DATABASE column named `contact` — the TS rename produced no migration', () => {
        // The rename is TS-only: the column chunk must still be the historical
        // `contact`, or a migration would be required.
        const mergeable = (
            new EventModel() as unknown as { mergeableJsonbColumns: readonly string[] }
        ).mergeableJsonbColumns;

        const result = buildMergeSetClause({ contactInfo: PHONE_PATCH }, events, mergeable);

        expect(sqlShape(result.contactInfo)).toStrictEqual([
            'COALESCE(',
            '<column:contact>',
            ", '{}'::jsonb) || ",
            `<value:${JSON.stringify(PHONE_PATCH)}>`,
            '::jsonb'
        ]);
    });

    it('carries an explicit per-key `null` through, so a contact field stays clearable', () => {
        const mergeable = (
            new EventModel() as unknown as { mergeableJsonbColumns: readonly string[] }
        ).mergeableJsonbColumns;

        const result = buildMergeSetClause(
            { contactInfo: { mobilePhone: null } },
            events,
            mergeable
        );

        const chunks = sqlStringChunks(result.contactInfo);
        expect(chunks).toStrictEqual(expect.arrayContaining(['{"mobilePhone":null}']));
    });

    it('still clears the WHOLE column when the patch value itself is null', async () => {
        const innerTx = buildMockInnerTx();
        vi.spyOn(clientModule, 'withTransaction').mockImplementation(async (callback) =>
            callback(innerTx as unknown as DrizzleClient)
        );
        setDb({} as unknown as DrizzleClient);

        await new EventModel().update({ id: 'event-1' }, {
            contactInfo: null
        } as unknown as Parameters<EventModel['update']>[1]);

        const setPayload = innerTx.set.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(setPayload?.contactInfo).toBeNull();
    });

    it('still replaces a non-mergeable column, so this did not become a blanket merge', async () => {
        // Arrange — `adminInfo` is NOT declared mergeable on this model.
        const plainDb = buildMockPlainDb();
        const withTransaction = vi.spyOn(clientModule, 'withTransaction');
        setDb(plainDb as unknown as DrizzleClient);

        // Act
        await new EventModel().update({ id: 'event-1' }, {
            adminInfo: { notes: 'x' }
        } as unknown as Parameters<EventModel['update']>[1]);

        // Assert
        expect(withTransaction).not.toHaveBeenCalled();
        const setPayload = plainDb.set.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(setPayload?.adminInfo).toStrictEqual({ notes: 'x' });
    });
});
