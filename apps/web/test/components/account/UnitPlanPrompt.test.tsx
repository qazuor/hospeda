import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { UnitPlanPrompt } from '@/components/account/UnitPlanPrompt';

const page = readFileSync(
    resolve(__dirname, '../../../src/pages/[lang]/mi-cuenta/suscripcion/index.astro'),
    'utf8'
);

describe('UnitPlanPrompt (HOS-4118)', () => {
    it('shows the texts and leads to the plans', () => {
        render(
            <UnitPlanPrompt
                locale="es"
                view={{ title: 'Elegí el plan de Cabañas del Río', body: 'Cargaste 6 cabañas.' }}
                ctaLabel="Elegí tu plan"
                href="/es/planes/anfitriones/precios/"
            />
        );

        expect(screen.getByText('Elegí el plan de Cabañas del Río')).toBeInTheDocument();
        expect(screen.getByText('Cargaste 6 cabañas.')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Elegí tu plan' })).toHaveAttribute(
            'href',
            '/es/planes/anfitriones/precios/'
        );
    });

    it('goes above the trial and the subscriptions, and only for an owner without a title', () => {
        const prompt = page.indexOf('{unitPlanPrompt && <UnitPlanPrompt');
        expect(prompt).toBeGreaterThan(-1);
        expect(prompt).toBeLessThan(page.indexOf('<TrialSummary {...trialProps} />'));
        for (const condition of [
            "audience === 'owner' &&",
            '!isActingAs &&',
            'shownSubscriptions !== null &&',
            "!liveSubscriptionVerticals.includes('accommodation') &&"
        ])
            expect(page).toContain(condition);
        // The trial card right below does not offer the same plans again.
        expect(page).toContain("planOfferedElsewhere: unitPlanPrompt ? ['accommodation'] : []");
    });
});
