/**
 * HOS-55 U9.7: the Markdown twin of a listing with units says what its page says (AC-8.13), and
 * the twin of a common listing does not change by one byte.
 */
import { marked } from 'marked';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/endpoints-slug-redirects', () => ({
    slugRedirectsApi: { resolve: vi.fn() }
}));

vi.mock('@/lib/env', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, getSiteUrl: () => 'https://hospeda.com.ar/', getNoindexHosts: () => '' };
});

import { serveEntityMarkdown } from '@/lib/markdown-export/markdown-response';
import { buildCommonAreas, buildUnitGroupSection } from '@/lib/units/unit-group-view';
import { commonArea, complexUnits, DORM, hostelUnits, unitGroup } from '../../helpers/unit-listing';
import { PAYLOADS } from './markdown-fixtures';

/** The twin the endpoint answers for this payload. */
async function twin(data: Record<string, unknown>, lang = 'es'): Promise<string> {
    const response = await serveEntityMarkdown({
        entityType: 'accommodation',
        lang,
        slug: 'casa-del-rio',
        request: new Request(`https://hospeda.com.ar/${lang}/alojamientos/casa-del-rio.md`),
        fetchDetail: async () => ({ ok: true, data })
    });
    return response.text();
}

/** A common listing as the detail endpoint answers it since HOS-55: the unit fields, empty. */
const COMMON = {
    ...PAYLOADS.accommodation,
    family: 'SINGLE',
    unitNoun: null,
    unitCount: 0,
    unitGroups: [],
    commonAreas: []
};

describe('the twin of a common listing does not change', () => {
    it.each(['es', 'en', 'pt'])('is byte for byte the same in %s', async (lang) => {
        expect(await twin(COMMON, lang)).toMatchSnapshot();
    });
});

/** A complex or hotel: its unit fields over the columns derived from them. */
function multiple(units: Record<string, unknown>, type = 'CABIN'): Record<string, unknown> {
    return { ...PAYLOADS.accommodation, type, ...units };
}

/** The document without Markdown escapes and with plain spaces, to compare with page texts. */
const plain = (markdown: string): string =>
    markdown.replace(/\\(?=\W)/g, '').replace(/\u00a0/g, ' ');

describe('the twin of a complex', () => {
    it('lists each group with its count, capacity, beds, bathroom, amenities and price', async () => {
        const document = plain(await twin(multiple(complexUnits())));

        expect(document).toContain('## Elegí tu cabaña {#unidades}');
        expect(document).toContain(
            '6 cabañas para 4 y 2 cabañas para 2, todas en el mismo predio.'
        );
        expect(document).toContain(
            [
                '### Cabaña Coral',
                '',
                '- Hay 6 iguales, 2 dormitorios',
                '- Hasta 4 personas',
                '- 1 cama doble y 2 simples',
                '- 1 baño',
                '- 45 m²',
                '- **Comodidades:** Aire acondicionado',
                '- **Precio:** $ 70.000 por noche',
                '',
                'Con deck y vista al río.'
            ].join('\n')
        );
        expect(document).toContain('- **Categoría:** Complejo');
        expect(document).toContain('**Desde:** $ 50.000 /noche');
    });

    it('says no single capacity, bedrooms, beds or bathrooms', async () => {
        const document = await twin(multiple(complexUnits()));

        for (const label of ['Capacidad (personas)', 'Dormitorios:', 'Camas:', 'Baños:']) {
            expect(document).not.toContain(`**${label}`);
        }
    });

    it('lists the common areas with their hours and whether they cost extra', async () => {
        const units = complexUnits({
            commonAreas: [
                commonArea(),
                commonArea({ name: 'Quincho', schedule: null, isPaidExtra: false })
            ]
        });

        const document = plain(await twin(multiple(units)));

        expect(document).toContain('## Áreas comunes {#areas-comunes}');
        expect(document).toContain(
            '### Pileta climatizada\n\n- Horario: de 9 a 21\n- Con costo\n\nCon solárium.'
        );
        expect(document).toContain('### Quincho\n\n- Incluida');
    });

    it('invents no price for a group without one', async () => {
        const units = complexUnits({ unitGroups: [unitGroup({ price: null })] });

        const document = await twin(multiple(units));

        expect(document).not.toContain('Precio');
        expect(document).not.toContain('## Precios');
        expect(document).not.toContain('$');
    });

    it.each(['es', 'en', 'pt'] as const)('says what the page says in %s', async (locale) => {
        const units = complexUnits({
            unitGroups: [
                unitGroup({
                    operativeCount: 1,
                    nameI18n: { es: 'Coral', en: 'Coral cabin', pt: 'Cabana Coral' }
                })
            ]
        });
        const page = buildUnitGroupSection({ units, locale });
        const [card] = page?.groups ?? [];
        const [area] = buildCommonAreas({ areas: units.commonAreas, locale });

        const document = plain(await twin(multiple(units), locale));

        for (const text of [
            page?.summary,
            card?.name.text,
            card?.countLabel,
            card?.guestsLabel,
            card?.bedsLabel,
            `${card?.price?.amount} ${card?.price?.unit}`,
            area?.costLabel
        ]) {
            expect(document).toContain(plain(text ?? 'missing'));
        }
        expect(document).not.toMatch(/accommodations\.|common\.markdownExport/);
    });
});

describe('the twin of a hostel', () => {
    it('sells the dorm per bed and night, and never adds beds to rooms', async () => {
        const document = plain(await twin(multiple(hostelUnits(), 'HOSTEL')));

        expect(document).toContain('6 camas en un dormi y 3 habitaciones privadas.');
        expect(document).toContain('### Dormi mixto\n\n- Dormi de 6 camas');
        expect(document).toContain('- **Precio:** $ 15.000 por cama y por noche');
        expect(document).toContain('**Desde:** $ 15.000 por cama');
        expect(document).toContain('- **Categoría:** Hostal');
        expect(document).not.toMatch(/\b9 (camas|habitaciones)\b/);
    });
});

describe('the twin of a listing with units carries nothing internal', () => {
    it('drops ids, unit names, states, caps and photos', async () => {
        const secrets = {
            units: [{ id: 'unit-id-secreto', name: 'Unidad Secreta 7', status: 'STORED' }],
            plannedCount: 9173,
            storedCount: 9174,
            maxUnits: 9175,
            internalNotes: 'nota secreta'
        };
        const units = complexUnits({ family: 'HOTEL', unitGroups: [DORM, unitGroup()] });
        const leaking = {
            ...units,
            unitGroups: units.unitGroups.map((group) => ({ ...group, ...secrets })),
            commonAreas: units.commonAreas.map((area) => ({ ...area, ...secrets })),
            ...secrets
        };

        const document = await twin(multiple(leaking, 'HOTEL'));

        expect(document).toContain('Cabaña Coral');
        for (const leak of [
            '00000000-0000-4000',
            'unit-id-secreto',
            'Unidad Secreta',
            'STORED',
            '9173',
            '9174',
            '9175',
            'nota secreta',
            'photos.example.com',
            'POOL'
        ]) {
            expect(document).not.toContain(leak);
        }
    });
});

describe('owner texts cannot break the twin', () => {
    const HOSTILE =
        'A | B # C [x](javascript:alert(1))\n## Falso {#precios}\n- item </script><b>n</b>';

    it('stay as text inside their own block', async () => {
        const units = complexUnits({
            unitGroups: [unitGroup({ name: HOSTILE, description: `# ${HOSTILE}` })],
            commonAreas: [
                commonArea({ name: HOSTILE, description: HOSTILE, schedule: `${HOSTILE} |` })
            ]
        });

        const document = await twin(multiple(units));
        const html = marked.parse(document, { async: false });
        const headings = document.split('\n').filter((line) => /^#{1,6} /.test(line));
        const ofDepth = (depth: number) =>
            headings.filter((line) => line.startsWith(`${'#'.repeat(depth)} `));

        expect(ofDepth(1)).toHaveLength(1);
        expect(ofDepth(2).join()).not.toContain('Falso');
        // The group, the area and the one FAQ of the listing.
        expect(ofDepth(3).filter((line) => line.includes('Falso'))).toHaveLength(2);
        expect(headings.filter((line) => line.endsWith('{#precios}'))).toHaveLength(1);
        for (const unsafe of ['<script', '</script', '<b>', 'href="javascript'])
            expect(html).not.toContain(unsafe);
        expect(html).not.toContain('<table');
    });

    it.each([
        'Coral {#precios}',
        'Coral {: #precios}',
        'Coral { .x #precios }'
    ])('a group called "%s" declares no anchor', async (name) => {
        const units = complexUnits({
            unitGroups: [unitGroup({ name })],
            commonAreas: [commonArea({ name })]
        });

        const document = await twin(multiple(units));
        const named = document.split('\n').filter((line) => line.startsWith('### Coral'));

        expect(named).toHaveLength(2);
        for (const line of named) expect(line).not.toMatch(/(?<!\\)\{/);
        // A reader still sees the name as it was written.
        expect(marked.parse(named[0] ?? '', { async: false })).toContain(name);
    });
});
