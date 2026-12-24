/**
 * Unit tests for the SeoEditor `seoI18n` write (HOS-3199, HOS-3201).
 *
 * The writer is mocked, and `withServiceTransaction` runs its callback with a
 * fake transaction whose `select(...).from(...).where(...)` answers the locked
 * read (`.for('update')`) and the re-read (`.limit(1)`). The real database
 * path — rollback included — is covered by
 * `test/integration/translation/seo-editor-pairs.test.ts`.
 */
import { computeTranslationSourceHash } from '@repo/service-core';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

vi.mock('@repo/db', () => ({ getDb: vi.fn() }));
vi.mock('@repo/db/schemas', () => ({
    accommodations: { id: { name: 'id' } },
    destinations: {
        id: { name: 'id' },
        seoI18n: { name: 'seo_i18n' },
        translationMeta: { name: 'translation_meta' }
    },
    events: { id: { name: 'id' } },
    posts: { id: { name: 'id' } },
    pointsOfInterest: { id: { name: 'id' } },
    venues: { id: { name: 'id' } },
    experiences: { id: { name: 'id' } }
}));
vi.mock('../translation-pair-writer.js', () => ({ writeTranslationPairs: vi.fn() }));

const forUpdate = vi.fn();
const limit = vi.fn();
const fakeTx = {
    execute: vi.fn().mockResolvedValue(undefined),
    select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({ for: forUpdate, limit })
        })
    })
};
const withServiceTransaction = vi.fn(async (fn: (ctx: unknown) => Promise<unknown>) =>
    fn({ tx: fakeTx, hookState: {} })
);
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    withServiceTransaction: (fn: (ctx: unknown) => Promise<unknown>) => withServiceTransaction(fn)
}));

const { writeTranslationPairs } = await import('../translation-pair-writer.js');
const { diffSeoI18nPairs, mergeSeoI18nPatch, updateWithStaffSeoI18n } = await import(
    '../staff-seo-i18n-pairs.js'
);

const ID = '11111111-1111-4111-8111-111111111111';
const ES_SEO = {
    title: 'Colón, Entre Ríos: playas, termas y mucho más',
    description:
        'Planificá tu viaje a Colón: playas de río, termas, el parque nacional y dónde alojarte cerca.'
};
const EN_AI_TITLE = 'Colón, Entre Ríos: beaches, hot springs and more';
const EN_TYPED_TITLE = 'Colón: river beaches and hot springs in Entre Ríos';
const PT_AI_TITLE = 'Colón, Entre Ríos: praias, termas e muito mais';
const STORED = { en: { title: EN_AI_TITLE }, pt: { title: PT_AI_TITLE } };

function writes(): Array<Record<string, unknown>> {
    return (writeTranslationPairs as Mock).mock.calls[0]?.[0]?.writes ?? [];
}

beforeEach(() => {
    vi.clearAllMocks();
    forUpdate.mockReset();
    limit.mockReset();
    (writeTranslationPairs as Mock).mockResolvedValue({
        written: [],
        skippedManual: [],
        found: true
    });
});

describe('mergeSeoI18nPatch', () => {
    it('keeps a locale the body does not carry exactly as stored (HOS-3201 race)', () => {
        // Act: the editor saves `en`; `pt` was filled by the batch after the page loaded.
        const { seoI18n } = mergeSeoI18nPatch({
            stored: STORED,
            sent: { en: { title: EN_TYPED_TITLE } }
        });

        // Assert
        expect(seoI18n).toEqual({ en: { title: EN_TYPED_TITLE }, pt: { title: PT_AI_TITLE } });
    });

    it("keeps an uncarried key, clears a key sent as '' and a locale sent as null", () => {
        // Act
        const { seoI18n } = mergeSeoI18nPatch({
            stored: { en: { title: EN_AI_TITLE, description: 'x'.repeat(80) }, pt: STORED.pt },
            sent: { en: { title: '' }, pt: null }
        });

        // Assert
        expect(seoI18n).toEqual({
            en: { title: '', description: 'x'.repeat(80) },
            pt: { title: '' }
        });
    });

    it('clears everything for a null seoI18n', () => {
        expect(mergeSeoI18nPatch({ stored: STORED, sent: null }).seoI18n).toBeNull();
    });
});

describe('diffSeoI18nPairs', () => {
    it('lists only the pairs whose value changed, clears included', () => {
        // Act
        const changed = diffSeoI18nPairs({
            before: STORED,
            sent: { en: { title: EN_TYPED_TITLE }, pt: {} }
        });

        // Assert
        expect(changed).toEqual([
            { field: 'seoTitle', locale: 'en', value: EN_TYPED_TITLE },
            { field: 'seoTitle', locale: 'pt', value: '' }
        ]);
    });
});

describe('updateWithStaffSeoI18n', () => {
    it('merges, updates in the transaction and records MANUAL only the edited pair', async () => {
        // Arrange
        forUpdate.mockResolvedValueOnce([{ seoI18n: STORED }]);
        const reread = {
            seoI18n: { en: { title: EN_TYPED_TITLE }, pt: { title: PT_AI_TITLE } },
            translationMeta: { seoTitle: { en: { autoTranslated: false } } }
        };
        limit.mockResolvedValueOnce([reread]);
        const update = vi.fn().mockResolvedValue({ data: { id: ID, seo: ES_SEO } });

        // Act
        const result = await updateWithStaffSeoI18n({
            entityType: 'destination',
            entityId: ID,
            body: { seoI18n: { en: { title: EN_TYPED_TITLE } } },
            update
        });

        // Assert
        expect(update).toHaveBeenCalledWith({
            data: { seoI18n: { en: { title: EN_TYPED_TITLE }, pt: { title: PT_AI_TITLE } } },
            ctx: expect.objectContaining({ tx: fakeTx })
        });
        expect(writes()).toEqual([
            {
                field: 'seoTitle',
                locale: 'en',
                value: EN_TYPED_TITLE,
                origin: 'manual',
                sourceHash: computeTranslationSourceHash({ text: ES_SEO.title }).hash
            }
        ]);
        expect((writeTranslationPairs as Mock).mock.calls[0]?.[0]?.tx).toBe(fakeTx);
        expect(forUpdate).toHaveBeenCalledWith('update');
        expect(result.data).toMatchObject({ id: ID, ...reread });
    });

    it('returns the service error and writes no pair when the update is refused', async () => {
        // Arrange
        forUpdate.mockResolvedValueOnce([]);
        const refused = { error: { code: 'NOT_FOUND', message: 'Destination not found' } };
        const update = vi.fn().mockResolvedValue(refused);

        // Act
        const result = await updateWithStaffSeoI18n({
            entityType: 'destination',
            entityId: ID,
            body: { seoI18n: { en: { title: EN_TYPED_TITLE } } },
            update
        });

        // Assert
        expect(result).toBe(refused);
        expect(writeTranslationPairs).not.toHaveBeenCalled();
    });

    it('takes the plain path, with no transaction and no read, without seoI18n', async () => {
        // Arrange
        const update = vi.fn().mockResolvedValue({ data: { id: ID } });

        // Act
        const result = await updateWithStaffSeoI18n({
            entityType: 'destination',
            entityId: ID,
            body: { seo: ES_SEO },
            update
        });

        // Assert
        expect(update).toHaveBeenCalledWith({ data: { seo: ES_SEO }, ctx: undefined });
        expect(withServiceTransaction).not.toHaveBeenCalled();
        expect(writeTranslationPairs).not.toHaveBeenCalled();
        expect(result).toEqual({ data: { id: ID } });
    });

    it('writes nothing when the merge changes no pair', async () => {
        // Arrange
        forUpdate.mockResolvedValueOnce([{ seoI18n: STORED }]);
        const update = vi.fn().mockResolvedValue({ data: { id: ID, seo: ES_SEO } });

        // Act
        await updateWithStaffSeoI18n({
            entityType: 'destination',
            entityId: ID,
            body: { seoI18n: { en: {} } },
            update
        });

        // Assert
        expect(writeTranslationPairs).not.toHaveBeenCalled();
    });

    it('returns the service error when the transaction wraps the rollback in a DbError', async () => {
        // Arrange: the real withTransaction wraps an unknown error, keeping it as `cause`.
        withServiceTransaction.mockImplementationOnce(async (fn) => {
            try {
                return await fn({ tx: fakeTx, hookState: {} });
            } catch (error) {
                throw new Error('Transaction failed: wrapped', { cause: error });
            }
        });
        forUpdate.mockResolvedValueOnce([{ seoI18n: STORED }]);
        const refused = { error: { code: 'VALIDATION_ERROR', message: 'Invalid event dates' } };
        const update = vi.fn().mockResolvedValue(refused);

        // Act
        const result = await updateWithStaffSeoI18n({
            entityType: 'destination',
            entityId: ID,
            body: { seoI18n: { en: { title: EN_TYPED_TITLE } } },
            update
        });

        // Assert
        expect(result).toBe(refused);
        expect(writeTranslationPairs).not.toHaveBeenCalled();
    });

    it('sets no session timeout of its own (the pool timeouts must keep their order)', async () => {
        // Arrange
        forUpdate.mockResolvedValueOnce([{ seoI18n: STORED }]);
        const update = vi.fn().mockResolvedValue({ data: { id: ID, seo: ES_SEO } });
        limit.mockResolvedValueOnce([]);

        // Act
        await updateWithStaffSeoI18n({
            entityType: 'destination',
            entityId: ID,
            body: { seoI18n: { en: { title: EN_TYPED_TITLE } } },
            update
        });

        // Assert
        expect(fakeTx.execute).not.toHaveBeenCalled();
    });
});
