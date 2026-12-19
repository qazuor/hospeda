import { DestinationFaqSchema, DestinationSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    departmentsPayload,
    destinationFaqIdFor,
    destinationIdFor,
    meta,
    up
} from '../../src/data-migrations/0237-hos-3154-entre-rios-departments';
import {
    ACTOR,
    baseline,
    buildCtx,
    type DestinationRow,
    HOS_3153_SUMMARY,
    type Live,
    liveRowsBeforeMigration,
    ORIGINAL_SUMMARY,
    seededHierarchy,
    snapshot,
    URUGUAY_KEY
} from './__helpers__/0237-destination-tree-fake';

describe('0237 HOS-3154 Entre Ríos departments: payload parity with the baseline', () => {
    it('is a non-destructive required migration', () => {
        expect(meta).toEqual({
            name: '0237-hos-3154-entre-rios-departments',
            group: 'required',
            destructive: false
        });
    });

    it('creates exactly the department fixtures the baseline seeds', () => {
        // Arrange
        const fixtureDepartments = [...baseline.values()].filter(
            (fixture) => fixture.destinationType === 'DEPARTMENT' && fixture.id !== URUGUAY_KEY
        );

        // Assert
        expect(departmentsPayload.departments.map(({ seedKey }) => seedKey)).toEqual(
            fixtureDepartments.map(({ id }) => id)
        );
        for (const department of departmentsPayload.departments) {
            const fixture = baseline.get(department.seedKey) as unknown as Record<string, unknown>;
            expect(department).toEqual({
                seedKey: fixture.id,
                slug: fixture.slug,
                name: fixture.name,
                summary: fixture.summary,
                description: fixture.description,
                location: fixture.location,
                media: fixture.media,
                seo: fixture.seo,
                // 0239 owns the new i18n keys; 0237 parity remains its Spanish writes.
                faqs: fixture.faqs.map(({ question, answer, category }) => ({
                    question,
                    answer,
                    category
                }))
            });
        }
    });

    it('rewrites the Uruguay node to exactly the baseline text', () => {
        // Arrange
        const fixture = baseline.get(URUGUAY_KEY);

        // Assert
        expect(departmentsPayload.uruguay.content).toEqual({
            summary: fixture?.summary,
            description: fixture?.description,
            seo: fixture?.seo,
            faqs: fixture?.faqs.map(({ question, answer, category }) => ({
                question,
                answer,
                category
            }))
        });
        expect(departmentsPayload.uruguay.previousSummaries).toEqual([
            ORIGINAL_SUMMARY,
            HOS_3153_SUMMARY
        ]);
    });

    it('moves exactly the cities the baseline no longer hangs from Uruguay', () => {
        // Arrange
        const moved = [...baseline.values()]
            .filter(
                (fixture) =>
                    fixture.destinationType === 'CITY' &&
                    fixture.parentDestinationId !== URUGUAY_KEY
            )
            .map((fixture) => ({
                citySeedKey: fixture.id,
                citySlug: fixture.slug,
                departmentSeedKey: fixture.parentDestinationId
            }));

        // Assert
        expect(departmentsPayload.reassignments).toEqual(moved);
        expect(moved).toHaveLength(19);
    });
});

describe('0237 HOS-3154 Entre Ríos departments: up()', () => {
    it('brings a live database to exactly the hierarchy and text the baseline seeds', async () => {
        // Arrange
        const live = liveRowsBeforeMigration();
        const expected = await seededHierarchy();

        // Act
        const result = await up(buildCtx(live));

        // Assert
        expect(result.counts).toEqual({
            departmentsCreated: 9,
            faqsCreated: departmentsPayload.departments.reduce((n, d) => n + d.faqs.length, 0),
            citiesMoved: 19,
            descendantsMoved: 0,
            uruguayRewritten: 1,
            uruguayFaqsWritten: 5
        });
        for (const fixture of expected.values()) {
            const row = live.rows.get(destinationIdFor(fixture.id));
            expect(row, fixture.id).toMatchObject({
                parentDestinationId: fixture.parentDestinationId ?? null,
                path: fixture.path,
                pathIds: fixture.pathIds,
                level: fixture.level,
                slug: fixture.slug
            });
            if (fixture.destinationType === 'DEPARTMENT') {
                expect(row).toMatchObject({
                    name: fixture.name,
                    summary: fixture.summary,
                    description: fixture.description,
                    seo: fixture.seo,
                    destinationType: 'DEPARTMENT',
                    updatedById: ACTOR
                });
                const faqs = [...live.faqRows.values()]
                    .filter(({ destinationId }) => destinationId === row?.id)
                    .sort((a, b) => a.displayOrder - b.displayOrder)
                    .map(({ question, answer, category }) => ({ question, answer, category }));
                expect(faqs).toEqual(
                    fixture.faqs.map(({ question, answer, category }) => ({
                        question,
                        answer,
                        category
                    }))
                );
                for (const faq of live.faqRows.values()) {
                    if (faq.destinationId !== row?.id) continue;
                    expect(faq.updatedById).toBe(ACTOR);
                    expect(faq.updatedAt).toBeInstanceOf(Date);
                }
                if (fixture.id !== URUGUAY_KEY) {
                    expect(row?.createdById).toBe(ACTOR);
                    expect(row?.createdAt).toBeInstanceOf(Date);
                    for (const faq of live.faqRows.values()) {
                        if (faq.destinationId !== row?.id) continue;
                        expect(faq.createdById).toBe(ACTOR);
                        expect(faq.createdAt).toBeInstanceOf(Date);
                    }
                }
            }
            const movedCity =
                fixture.destinationType === 'CITY' &&
                baseline.get(fixture.id)?.parentDestinationId !== URUGUAY_KEY;
            const untouched =
                fixture.destinationType === 'COUNTRY' ||
                fixture.destinationType === 'REGION' ||
                fixture.destinationType === 'PROVINCE' ||
                (fixture.destinationType === 'CITY' && !movedCity);
            if (movedCity) {
                expect(row?.updatedById, fixture.id).toBe(ACTOR);
                expect(row?.updatedAt, fixture.id).toBeInstanceOf(Date);
            }
            if (untouched) {
                expect(row?.updatedById, fixture.id).toBe('seed');
                expect(row?.updatedAt, fixture.id).toBe('seeded-at');
            }
        }
        const uruguayFifthFaq = live.faqRows.get(destinationFaqIdFor(URUGUAY_KEY, 4));
        expect(uruguayFifthFaq?.createdById).toBe(ACTOR);
        expect(uruguayFifthFaq?.createdAt).toBeInstanceOf(Date);
        // Everything written must parse with the schemas the API uses.
        const textSchema = DestinationSchema.pick({ summary: true, description: true, seo: true });
        for (const row of live.rows.values()) {
            if (row.destinationType !== 'DEPARTMENT') continue;
            expect(textSchema.safeParse(row).error?.issues ?? [], row.slug).toEqual([]);
        }
        const faqSchema = DestinationFaqSchema.pick({ question: true, answer: true });
        for (const faq of live.faqRows.values()) {
            expect(faqSchema.safeParse(faq).error?.issues ?? []).toEqual([]);
        }
    });

    it('leaves the three Uruguay cities and the upper nodes untouched', async () => {
        // Arrange
        const live = liveRowsBeforeMigration();
        const before = snapshot(live);

        // Act
        await up(buildCtx(live));

        // Assert
        for (const key of [
            '100-destination-argentina',
            '101-destination-litoral',
            '102-destination-entre-rios',
            '011-destination-concepcion-del-uruguay',
            '017-destination-san-justo',
            '018-destination-caseros'
        ]) {
            const id = destinationIdFor(key);
            expect(live.rows.get(id), key).toEqual(before.rows.get(id));
        }
    });

    it('is idempotent: a second run writes nothing', async () => {
        // Arrange
        const live = liveRowsBeforeMigration();
        await up(buildCtx(live));
        const afterFirst = snapshot(live);

        // Act
        const result = await up(buildCtx(live));

        // Assert
        expect(result.counts).toEqual({
            departmentsCreated: 0,
            faqsCreated: 0,
            citiesMoved: 0,
            descendantsMoved: 0,
            uruguayRewritten: 0,
            uruguayFaqsWritten: 0
        });
        expect(snapshot(live)).toEqual(afterFirst);
    });

    it('accepts the HOS-3153 summary as seeded text too', async () => {
        // Arrange
        const live = liveRowsBeforeMigration({ uruguaySummary: HOS_3153_SUMMARY });

        // Act
        const result = await up(buildCtx(live));

        // Assert
        expect(result.counts?.uruguayRewritten).toBe(1);
        expect(live.rows.get(destinationIdFor(URUGUAY_KEY))?.summary).toBe(
            baseline.get(URUGUAY_KEY)?.summary
        );
    });

    it('keeps an editor-changed Uruguay summary and its FAQs, but still fixes the tree', async () => {
        // Arrange
        const live = liveRowsBeforeMigration({ uruguaySummary: 'Texto de un editor.' });
        const before = snapshot(live);

        // Act
        const result = await up(buildCtx(live));

        // Assert
        const uruguayId = destinationIdFor(URUGUAY_KEY);
        expect(live.rows.get(uruguayId)).toEqual(before.rows.get(uruguayId));
        const uruguayFaqs = (faqRows: Live['faqRows']) =>
            [...faqRows.values()].filter(({ destinationId }) => destinationId === uruguayId);
        expect(uruguayFaqs(live.faqRows)).toEqual(uruguayFaqs(before.faqRows));
        expect(uruguayFaqs(live.faqRows)).toHaveLength(4);
        expect(result.counts).toMatchObject({
            departmentsCreated: 9,
            citiesMoved: 19,
            uruguayRewritten: 0,
            uruguayFaqsWritten: 0
        });
    });

    it('clears stale Uruguay translations when it rewrites the Spanish text', async () => {
        // Arrange
        const live = liveRowsBeforeMigration();
        const uruguay = live.rows.get(destinationIdFor(URUGUAY_KEY));
        if (!uruguay) throw new Error('Missing Uruguay row');
        uruguay.summaryI18n = { es: ORIGINAL_SUMMARY, en: 'Old English summary' };
        uruguay.descriptionI18n = { en: 'Old English description' };

        // Act
        await up(buildCtx(live));

        // Assert
        expect(uruguay).toMatchObject({
            summaryI18n: null,
            descriptionI18n: null,
            updatedById: ACTOR
        });
    });

    it('keeps an editor-changed Uruguay FAQ and a translated one', async () => {
        // Arrange
        const live = liveRowsBeforeMigration();
        const edited = live.faqRows.get(destinationFaqIdFor(URUGUAY_KEY, 1));
        const translated = live.faqRows.get(destinationFaqIdFor(URUGUAY_KEY, 2));
        if (!edited || !translated) throw new Error('Missing FAQ rows');
        edited.answer = 'Respuesta de un editor.';
        translated.questionI18n = { en: 'Translated' };
        const before = snapshot(live);

        // Act
        const result = await up(buildCtx(live));

        // Assert
        expect(result.counts?.uruguayFaqsWritten).toBe(3);
        expect(edited).toEqual(before.faqRows.get(edited.id));
        expect(translated).toEqual(before.faqRows.get(translated.id));
        expect(live.faqRows.get(destinationFaqIdFor(URUGUAY_KEY, 0))?.question).toBe(
            baseline.get(URUGUAY_KEY)?.faqs?.[0]?.question
        );
    });

    it('leaves a city an editor already moved', async () => {
        // Arrange
        const live = liveRowsBeforeMigration();
        const colon = live.rows.get(destinationIdFor('002-destination-colon'));
        if (!colon) throw new Error('Missing Colón row');
        colon.parentDestinationId = destinationIdFor('102-destination-entre-rios');
        const before = structuredClone(colon);

        // Act
        const result = await up(buildCtx(live));

        // Assert
        expect(colon).toEqual(before);
        expect(result.counts?.citiesMoved).toBe(18);
    });

    it('cascades the new path and pathIds to a city descendant', async () => {
        // Arrange
        const live = liveRowsBeforeMigration();
        const colon = live.rows.get(destinationIdFor('002-destination-colon'));
        if (!colon) throw new Error('Missing Colón row');
        const town: DestinationRow = {
            ...structuredClone(colon),
            id: 'town-under-colon',
            slug: 'un-barrio',
            destinationType: 'TOWN',
            parentDestinationId: colon.id,
            path: `${colon.path}/un-barrio`,
            pathIds: `${colon.pathIds}/${colon.id}`,
            level: 5
        };
        live.rows.set(town.id, town);

        // Act
        const result = await up(buildCtx(live));

        // Assert
        expect(result.counts?.descendantsMoved).toBe(1);
        expect(town.path).toBe('/argentina/litoral/entre-rios/departamento-colon/colon/un-barrio');
        expect(town.pathIds).toBe(`${colon.pathIds}/${colon.id}`);
        expect(town.pathIds.split('/')).toContain(
            destinationIdFor('104-destination-departamento-colon')
        );
        expect(town.parentDestinationId).toBe(colon.id);
        // Both the moved city and its descendant carry the migration's audit stamp.
        for (const row of [colon, town]) {
            expect(row.updatedById, row.slug).toBe(ACTOR);
            expect(row.updatedAt, row.slug).toBeInstanceOf(Date);
        }
    });

    it('skips a department whose slug an editor already took, and keeps its cities', async () => {
        // Arrange
        const live = liveRowsBeforeMigration();
        const entreRios = live.rows.get(destinationIdFor('102-destination-entre-rios'));
        if (!entreRios) throw new Error('Missing Entre Ríos row');
        live.rows.set('editor-colon', {
            ...structuredClone(entreRios),
            id: 'editor-colon',
            slug: 'departamento-colon',
            destinationType: 'DEPARTMENT',
            parentDestinationId: entreRios.id,
            path: `${entreRios.path}/departamento-colon`
        });

        // Act
        const result = await up(buildCtx(live));

        // Assert
        expect(live.rows.has(destinationIdFor('104-destination-departamento-colon'))).toBe(false);
        expect(result.counts).toMatchObject({ departmentsCreated: 8, citiesMoved: 14 });
        expect(live.rows.get(destinationIdFor('002-destination-colon'))?.parentDestinationId).toBe(
            destinationIdFor(URUGUAY_KEY)
        );
    });

    it('does nothing on a database without the Entre Ríos node', async () => {
        // Arrange
        const live = liveRowsBeforeMigration();
        live.rows.delete(destinationIdFor('102-destination-entre-rios'));
        const before = snapshot(live);

        // Act
        const result = await up(buildCtx(live));

        // Assert
        expect(result.counts?.departmentsCreated).toBe(0);
        expect(snapshot(live)).toEqual(before);
    });
});
