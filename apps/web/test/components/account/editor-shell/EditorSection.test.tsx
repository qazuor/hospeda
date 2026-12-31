import { render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EditorSection } from '@/components/account/editor-shell/EditorSection';
import type { HelpAnchor } from '@/components/account/ui/help-anchor';
import { createT } from '@/lib/i18n';

const sections: readonly [HelpAnchor, string][] = [
    ['section:accommodation.ubicacion', 'host.properties.editor.section.location'],
    ['section:accommodation.politicas', 'host.properties.editor.section.policies'],
    ['section:accommodation.seo', 'host.properties.editor.section.seo'],
    ['section:venue.ubicacion', 'listing.owner.editor.sectionNav.location'],
    ['section:experience.punto-de-encuentro', 'listing.owner.editor.sectionNav.meetingPoint'],
    // P-237: each manager's own title key, so a copy change that makes it differ shows here.
    ['section:venue.carta', 'venue.owner.editor.menuManager.title'],
    ['section:venue.menu-del-dia', 'venue.owner.editor.dailySpecials.title'],
    ['section:venue.promociones', 'venue.owner.editor.promotionsManager.title'],
    ['section:experience.promociones', 'venue.owner.editor.promotionsManager.title'],
    ['section:venue.de-noche', 'listing.owner.editor.sectionNav.nightInfo'],
    ['section:experience.salidas', 'listing.departures.title'],
    ['section:accommodation.preguntas-ia', 'host.properties.editor.section.aiQuestions'],
    ['section:venue.preguntas-ia', 'host.properties.editor.section.aiQuestions'],
    ['section:experience.preguntas-ia', 'host.properties.editor.section.aiQuestions']
];

describe('EditorSection', () => {
    it.each([
        'es',
        'en',
        'pt'
    ] as const)('omits duplicate route headings during SSR in %s, keeping the surface named', (locale) => {
        const t = createT(locale);
        for (const [helpId, key] of sections) {
            const html = renderToString(
                <EditorSection
                    locale={locale}
                    helpId={helpId}
                    title={t(key)}
                    description="Supporting description"
                    actions={<button type="button">Help</button>}
                >
                    <input aria-label="Field" />
                </EditorSection>
            );
            expect(html).not.toMatch(/<h[23]\b/);
            expect(html).toContain(`aria-label="${t(key).replaceAll("'", '&#x27;')}"`);
            expect(html).not.toContain('aria-labelledby');
            expect(html).toContain('Supporting description');
            expect(html).toContain('Help');
            expect(html).toContain('data-kit-section');
        }
    });

    it('knows the title a complex or hotel gives its page (HOS-55)', () => {
        const title = createT('es')('accommodation-units.editor.sectionTitle.APARTMENT');
        const html = (subject?: { family: 'COMPLEX'; unitNoun: 'APARTMENT' }) =>
            renderToString(
                <EditorSection
                    locale="es"
                    helpId="section:accommodation.unidades"
                    title={title}
                    subject={subject}
                >
                    <p>Units</p>
                </EditorSection>
            );

        expect(html()).toMatch(/<h2\b/);
        expect(html({ family: 'COMPLEX', unitNoun: 'APARTMENT' })).not.toMatch(/<h2\b/);
    });

    it('preserves distinct subheadings and their accessible references', () => {
        render(
            <EditorSection
                locale="en"
                helpId="section:venue.ubicacion"
                title="Postal address"
            >
                <p>Fields</p>
            </EditorSection>
        );
        expect(
            screen.getByRole('heading', { name: 'Postal address', level: 2 })
        ).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Postal address' })).toHaveAttribute(
            'aria-labelledby'
        );
    });
});
