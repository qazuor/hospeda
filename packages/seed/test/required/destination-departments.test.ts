/**
 * HOS-3154: the `required` destination tree places every Entre Ríos city under
 * its real department (DGEC Entre Ríos, Cuadro 3, Censo 2022), and every
 * department page carries curated, in-limit SEO.
 *
 * Drives the real `preProcessDestination` over the real fixtures in the real
 * manifest order, so the assertion is about the hierarchy the seed writes, not
 * about a re-implementation of it.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DestinationSchema } from '@repo/schemas';
import { beforeAll, describe, expect, it } from 'vitest';
import {
    getDestinationFixtureId,
    preProcessDestination,
    resetDestinationHierarchyCache
} from '../../src/required/destinations.seed.js';
import type { SeedContext } from '../../src/utils/seedContext.js';

const SEED_SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../src');

/** City fixture → official department name, frozen from the approved assignment table. */
const CITY_DEPARTMENT: ReadonlyArray<readonly [string, string]> = [
    ['001-destination-chajari', 'Federación'],
    ['002-destination-colon', 'Colón'],
    ['003-destination-concordia', 'Concordia'],
    ['004-destination-federacion', 'Federación'],
    ['005-destination-gualeguaychu', 'Gualeguaychú'],
    ['006-destination-ibicuy', 'Islas del Ibicuy'],
    ['007-destination-liebig', 'Colón'],
    ['008-destination-paranacito', 'Islas del Ibicuy'],
    ['009-destination-san-jose', 'Colón'],
    ['010-destination-ubajay', 'Colón'],
    ['011-destination-concepcion-del-uruguay', 'Uruguay'],
    ['012-destination-santa-ana', 'Federación'],
    ['013-destination-san-salvador', 'San Salvador'],
    ['014-destination-villaguay', 'Villaguay'],
    ['015-destination-villa-elisa', 'Colón'],
    ['016-destination-rosario-del-tala', 'Tala'],
    ['017-destination-san-justo', 'Uruguay'],
    ['018-destination-caseros', 'Uruguay'],
    ['019-destination-urdinarrain', 'Gualeguaychú'],
    ['020-destination-larroque', 'Gualeguaychú'],
    ['021-destination-gualeguay', 'Gualeguay'],
    ['022-destination-ceibas', 'Islas del Ibicuy']
];

/** City slugs a department slug must never take. */
const CITY_SLUGS_SHARING_A_NAME = [
    'concordia',
    'gualeguay',
    'gualeguaychu',
    'villaguay',
    'federacion',
    'colon',
    'san-salvador'
];

interface Fixture {
    id: string;
    slug: string;
    name: string;
    summary: string;
    description: string;
    destinationType: string;
    parentDestinationId?: string;
    seo?: { title?: string; description?: string; keywords?: string[] };
    faqs?: Array<{ question: string; answer: string; category?: string }>;
    level?: number;
    path?: string;
    pathIds?: string;
}

function readManifestFiles(): string[] {
    const manifest = JSON.parse(
        readFileSync(join(SEED_SRC_DIR, 'manifest-required.json'), 'utf-8')
    ) as Record<string, string[]>;
    return manifest.destinations ?? [];
}

function loadFixture(file: string): Fixture {
    return JSON.parse(readFileSync(join(SEED_SRC_DIR, 'data/destination', file), 'utf-8'));
}

describe('HOS-3154 Entre Ríos departments in the required destination tree', () => {
    const processed = new Map<string, Fixture>();
    const raw = new Map<string, Fixture>();

    beforeAll(async () => {
        resetDestinationHierarchyCache();
        for (const file of readManifestFiles()) {
            const fixture = loadFixture(file);
            raw.set(fixture.id, loadFixture(file));
            await preProcessDestination(fixture, {} as SeedContext);
            processed.set(fixture.id, fixture);
        }
        resetDestinationHierarchyCache();
    });

    const departments = () =>
        [...raw.values()].filter((fixture) => fixture.destinationType === 'DEPARTMENT');

    it('has exactly the ten departments, all children of Entre Ríos', () => {
        // Assert
        expect(
            departments()
                .map(({ name }) => name)
                .sort()
        ).toEqual(
            [
                'Colón',
                'Concordia',
                'Federación',
                'Gualeguay',
                'Gualeguaychú',
                'Islas del Ibicuy',
                'San Salvador',
                'Tala',
                'Uruguay',
                'Villaguay'
            ].map((name) => `Departamento ${name}`)
        );
        for (const department of departments()) {
            expect(department.parentDestinationId).toBe('102-destination-entre-rios');
            expect(department.slug).toMatch(/^departamento-[a-z-]+$/);
            expect(CITY_SLUGS_SHARING_A_NAME).not.toContain(department.slug);
        }
    });

    it.each(CITY_DEPARTMENT)('places %s under Departamento %s', (cityKey, department) => {
        // Arrange
        const city = processed.get(cityKey);
        const target = departments().find(({ name }) => name === `Departamento ${department}`);
        if (!city || !target) throw new Error(`Missing ${cityKey} or ${department}`);

        // Assert
        expect(raw.get(cityKey)?.parentDestinationId).toBe(target.id);
        expect(city.parentDestinationId).toBe(getDestinationFixtureId(target));
        expect(city.level).toBe(4);
        expect(city.path).toBe(`/argentina/litoral/entre-rios/${target.slug}/${city.slug}`);
        expect(city.pathIds?.split('/').at(-1)).toBe(getDestinationFixtureId(target));
    });

    it('covers every city fixture in the manifest', () => {
        // Assert
        const cities = [...raw.values()].filter(
            ({ destinationType }) => destinationType === 'CITY'
        );
        expect(cities.map(({ id }) => id).sort()).toEqual(
            CITY_DEPARTMENT.map(([cityKey]) => cityKey).sort()
        );
    });

    it.each([
        ...new Set(CITY_DEPARTMENT.map(([, department]) => department))
    ])('gives Departamento %s indexable, in-limit curated copy', (official) => {
        // Arrange
        const department = departments().find(({ name }) => name === `Departamento ${official}`);
        if (!department) throw new Error(`Missing Departamento ${official}`);
        const title = department.seo?.title ?? '';
        const seoDescription = department.seo?.description ?? '';
        const texts = [
            department.summary,
            department.description,
            title,
            seoDescription,
            ...(department.faqs ?? []).flatMap(({ question, answer }) => [question, answer])
        ];

        // Assert
        expect(title.length).toBeLessThanOrEqual(60);
        expect(title).toContain(`Departamento ${official}, Entre Ríos`);
        expect(seoDescription.length).toBeGreaterThanOrEqual(120);
        expect(seoDescription.length).toBeLessThanOrEqual(155);
        expect(department.summary).toMatch(/\.$/);
        expect(department.summary.slice(0, -1)).not.toMatch(/[.!?]\s/);
        // A complete sentence, not a nominal fragment («Departamento entrerriano con…»):
        // the department is the subject and a conjugated main verb follows it.
        expect(department.summary).toMatch(
            new RegExp(`^El departamento ${official} (tiene|es|está|reúne|suma|ofrece) `)
        );
        expect(department.faqs?.length ?? 0).toBeGreaterThanOrEqual(3);
        for (const text of texts) {
            expect(text).not.toMatch(/[–—]/);
        }
        const parsed = DestinationSchema.pick({
            name: true,
            summary: true,
            description: true,
            seo: true
        }).safeParse(department);
        expect(parsed.error?.issues ?? []).toEqual([]);
    });
});
