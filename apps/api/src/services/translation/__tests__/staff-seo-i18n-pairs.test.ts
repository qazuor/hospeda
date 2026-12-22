/**
 * Unit tests for the SeoEditor MANUAL pair write (HOS-3199).
 *
 * The writer is mocked; the pre-update read and the post-write re-read are
 * mocked at `getDb().select(...)...limit()`, in that order.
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

const { getDb } = await import('@repo/db');
const { writeTranslationPairs } = await import('../translation-pair-writer.js');
const { diffSeoI18nPairs, prepareStaffSeoI18nPairs } = await import('../staff-seo-i18n-pairs.js');

const ID = '11111111-1111-4111-8111-111111111111';
const ES_SEO = {
    title: 'Colón, Entre Ríos: playas, termas y mucho más',
    description:
        'Planificá tu viaje a Colón: playas de río, termas, el parque nacional y dónde alojarte cerca.'
};
const EN_AI_TITLE = 'Colón, Entre Ríos: beaches, hot springs and more';
const EN_TYPED_TITLE = 'Colón: river beaches and hot springs in Entre Ríos';
const PT_TITLE = 'Colón, Entre Ríos: praias, termas e muito mais';
const STORED = { en: { title: EN_AI_TITLE }, pt: { title: PT_TITLE } };

const limit = vi.fn();

function mockDb(...rows: Array<Record<string, unknown> | undefined>): void {
    for (const row of rows) limit.mockResolvedValueOnce(row ? [row] : []);
    (getDb as Mock).mockReturnValue({
        select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({ limit })
            })
        })
    });
}

function writes(): Array<Record<string, unknown>> {
    return (writeTranslationPairs as Mock).mock.calls[0]?.[0]?.writes ?? [];
}

beforeEach(() => {
    vi.clearAllMocks();
    limit.mockReset();
    (writeTranslationPairs as Mock).mockResolvedValue({
        written: [],
        skippedManual: [],
        found: true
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

    it('treats a null seoI18n as clearing every stored pair', () => {
        // Act / Assert
        expect(diffSeoI18nPairs({ before: STORED, sent: null })).toHaveLength(2);
    });
});

describe('prepareStaffSeoI18nPairs', () => {
    it('records MANUAL meta only for the pair the SeoEditor changed', async () => {
        // Arrange: editing `en`; the editor resends the stored `pt` untouched.
        const reread = {
            seoI18n: { en: { title: EN_TYPED_TITLE }, pt: { title: PT_TITLE } },
            translationMeta: { seoTitle: { en: { autoTranslated: false } } }
        };
        mockDb({ seoI18n: STORED }, reread);
        const body = { seoI18n: { en: { title: EN_TYPED_TITLE }, pt: { title: PT_TITLE } } };

        // Act
        const pairs = await prepareStaffSeoI18nPairs({
            entityType: 'destination',
            entityId: ID,
            body
        });
        const { entity, written } = await pairs.apply({
            updated: { id: ID, seo: ES_SEO, seoI18n: body.seoI18n }
        });

        // Assert
        expect(writes()).toEqual([
            {
                field: 'seoTitle',
                locale: 'en',
                value: EN_TYPED_TITLE,
                origin: 'manual',
                sourceHash: computeTranslationSourceHash({ text: ES_SEO.title }).hash
            }
        ]);
        expect(written).toHaveLength(1);
        expect(entity).toMatchObject({ id: ID, ...reread });
    });

    it('records a cleared value as a MANUAL empty pair', async () => {
        // Arrange: `pt` cleared; the editor sends only `en`.
        mockDb({ seoI18n: STORED }, { seoI18n: { en: { title: EN_AI_TITLE } } });
        const body = { seoI18n: { en: { title: EN_AI_TITLE } } };

        // Act
        const pairs = await prepareStaffSeoI18nPairs({
            entityType: 'destination',
            entityId: ID,
            body
        });
        await pairs.apply({ updated: { id: ID, seo: ES_SEO } });

        // Assert
        expect(writes()).toEqual([
            expect.objectContaining({
                field: 'seoTitle',
                locale: 'pt',
                value: '',
                origin: 'manual'
            })
        ]);
    });

    it('does nothing, not even a read, when the body carries no seoI18n', async () => {
        // Arrange
        mockDb();

        // Act
        const pairs = await prepareStaffSeoI18nPairs({
            entityType: 'destination',
            entityId: ID,
            body: { seo: ES_SEO }
        });
        const { entity } = await pairs.apply({ updated: { id: ID } });

        // Assert
        expect(limit).not.toHaveBeenCalled();
        expect(writeTranslationPairs).not.toHaveBeenCalled();
        expect(entity).toEqual({ id: ID });
    });

    it('writes nothing when the sent seoI18n equals the stored one', async () => {
        // Arrange
        mockDb({ seoI18n: STORED });

        // Act
        const pairs = await prepareStaffSeoI18nPairs({
            entityType: 'destination',
            entityId: ID,
            body: { seoI18n: STORED }
        });
        await pairs.apply({ updated: { id: ID, seo: ES_SEO } });

        // Assert
        expect(writeTranslationPairs).not.toHaveBeenCalled();
    });
});
