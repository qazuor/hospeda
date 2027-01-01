/** Renders Spanish IA labels in document titles. */

import { describe, expect, it } from 'vitest';
import { SectionSchema } from '@/config/ia/schema';
import { getDocumentTitle } from '@/lib/nav/document-title';

describe('config labels (AC-F3-5.4)', () => {
    it('the document title shows the section label', () => {
        const section = SectionSchema.parse({
            id: 'catalogo',
            label: 'Etiqueta',
            icon: 'HomeIcon',
            route: '/catalogo/alojamientos',
            sidebar: null
        });

        expect(
            getDocumentTitle({
                pathname: '/catalogo/alojamientos/1',
                sections: { catalogo: section }
            })
        ).toBe('Etiqueta · Hospeda Admin');
    });

    it('falls back to the base title outside every section', () => {
        expect(getDocumentTitle({ pathname: '/nowhere', sections: {} })).toBe('Hospeda Admin');
    });
});
