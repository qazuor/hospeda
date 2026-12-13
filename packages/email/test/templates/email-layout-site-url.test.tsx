/**
 * HOS-2978: every footer link of both layout variants follows the origin set by
 * `configureEmailAssets`, so staging emails never link to production.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { EmailTitle } from '../../src/components/email-title.js';
import {
    configureEmailAssets,
    EMAIL_PREFERENCES_URL,
    EMAIL_PUBLIC_SITE_URL,
    resetEmailAssets
} from '../../src/email-assets.js';
import { renderEmailBodies } from '../../src/render.js';
import { EmailLayout } from '../../src/templates/email-layout.js';

const STAGING = 'https://staging.hospeda.com.ar';
const ATTRIBUTION = { medium: 'transactional', templateKey: 'test.layout' } as const;

/** Every href in the html that points at a hospeda.com.ar origin (any subdomain). */
function hospedaHrefs(html: string): string[] {
    return [...html.matchAll(/href="(https?:\/\/(?:[a-z]+\.)?hospeda\.com\.ar[^"]*)"/g)].map(
        (m) => m[1] as string
    );
}

describe('EmailLayout footer origin (HOS-2978)', () => {
    afterEach(() => {
        resetEmailAssets();
    });

    it('user variant: every own-site footer link follows the configured origin', async () => {
        // Arrange
        configureEmailAssets({ siteUrl: STAGING });

        // Act
        const { html } = await renderEmailBodies({
            attribution: ATTRIBUTION,
            layout: { recipientVerticals: ['accommodation'] },
            react: (
                <EmailLayout previewText="x">
                    <EmailTitle>Título</EmailTitle>
                    <p>Cuerpo</p>
                </EmailLayout>
            )
        });

        // Assert
        const hrefs = hospedaHrefs(html);
        expect(hrefs.length).toBeGreaterThan(4);
        expect(hrefs.filter((h) => !h.startsWith(STAGING))).toEqual([]);
        expect(html).toContain(`href="${STAGING}/es/contacto/?utm_source=email`);
        expect(html).toContain(`href="${STAGING}/es/mi-cuenta/preferencias/?utm_source=email`);
        expect(html).toContain(`href="${STAGING}/es/mi-cuenta/ayuda/`);
        expect(html).toContain(`href="${STAGING}/es/mi-cuenta/publicaciones/`);
    });

    it('user variant without account links: the public FAQ follows the origin', async () => {
        // Arrange
        configureEmailAssets({ siteUrl: STAGING });

        // Act
        const { html } = await renderEmailBodies({
            attribution: ATTRIBUTION,
            react: (
                <EmailLayout footerLink="none">
                    <p>Cuerpo</p>
                </EmailLayout>
            )
        });

        // Assert
        expect(hospedaHrefs(html).filter((h) => !h.startsWith(STAGING))).toEqual([]);
        expect(html).toContain(`href="${STAGING}/es/preguntas-frecuentes/?utm_source=email`);
    });

    it('staff variant: home and preferences links follow the configured origin', async () => {
        // Arrange
        configureEmailAssets({ siteUrl: STAGING });

        // Act
        const { html } = await renderEmailBodies({
            attribution: ATTRIBUTION,
            react: (
                <EmailLayout
                    variant="staff"
                    footerLink="preferences"
                >
                    <p>x</p>
                </EmailLayout>
            )
        });

        // Assert
        expect(hospedaHrefs(html).filter((h) => !h.startsWith(STAGING))).toEqual([]);
        expect(html).toContain(`href="${STAGING}?utm_source=email`);
        expect(html).toContain(`href="${STAGING}/es/mi-cuenta/preferencias/?utm_source=email`);
    });

    it('production output is unchanged with the default or the production origin', async () => {
        // Arrange
        const render = () =>
            renderEmailBodies({
                attribution: ATTRIBUTION,
                layout: { recipientVerticals: ['accommodation'] },
                react: (
                    <EmailLayout previewText="x">
                        <p>Cuerpo</p>
                    </EmailLayout>
                )
            });

        // Act
        const unconfigured = await render();
        configureEmailAssets({ siteUrl: EMAIL_PUBLIC_SITE_URL });
        const configured = await render();

        // Assert
        expect(configured.html).toBe(unconfigured.html);
        expect(unconfigured.html).toContain(`href="${EMAIL_PREFERENCES_URL}?utm_source=email`);
    });
});
