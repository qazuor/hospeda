/**
 * @file unit-plan-prompt.test.ts
 * @description HOS-4118 (US-15): the block that asks the owner of a complex to choose a plan.
 */
import type { TrialSummaryResponse } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { buildUnitPlanPrompt } from '@/lib/billing/unit-plan-prompt';
import { buildUnitUsage } from '@/lib/billing/unit-usage';
import type { SupportedLocale } from '@/lib/i18n';
import { commonListing, unitListing } from '../../helpers/unit-usage-fixtures';

const NOW = new Date('2026-10-10T12:00:00.000Z');
const trial = (endsAt: string, status = 'TRIAL_ACTIVE') =>
    ({ status, startedAt: null, endsAt, totalDays: 30, origins: {} }) as TrialSummaryResponse;
const RUNNING = trial('2026-10-16T12:00:00.000Z');

function prompt({
    items = [unitListing({ loaded: 6 })],
    summary = RUNNING,
    locale = 'es' as SupportedLocale
} = {}) {
    return buildUnitPlanPrompt({
        usage: buildUnitUsage({ items }),
        trial: summary,
        now: NOW,
        locale
    });
}

describe('buildUnitPlanPrompt', () => {
    it.each([
        [
            'es',
            'Elegí el plan de Cabañas del Río',
            'Cargaste 6 cabañas. Tu prueba termina en 6 días. Si no elegís un plan, la ficha deja de mostrarse. No se borra nada.'
        ],
        [
            'en',
            'Choose the plan for Cabañas del Río',
            'You added 6 cabins. Your trial ends in 6 days. If you do not choose a plan, the listing stops being shown. Nothing is deleted.'
        ],
        [
            'pt',
            'Escolha o plano de Cabañas del Río',
            'Você cadastrou 6 cabanas. Seu teste termina em 6 dias. Se você não escolher um plano, o anúncio deixa de aparecer. Nada é apagado.'
        ]
    ] as const)('names the listing, its units and the days left in %s', (locale, title, body) => {
        expect(prompt({ locale })).toEqual({ title, body });
    });

    it.each([
        // 20:59 and 21:01 in Argentina are the same UTC day and the next one.
        ['today', '2026-10-10T23:59:00.000Z', 'Tu prueba termina hoy.'],
        ['tonight, already tomorrow in UTC', '2026-10-11T02:30:00.000Z', 'Tu prueba termina hoy.'],
        ['tomorrow', '2026-10-11T03:30:00.000Z', 'Tu prueba termina mañana.'],
        ['in two days', '2026-10-12T12:00:00.000Z', 'Tu prueba termina en 2 días.']
    ])('tells the truth when it ends %s', (_case, endsAt, text) => {
        expect(prompt({ summary: trial(endsAt) })?.body).toContain(text);
    });

    it.each([
        ['the job already closed it', trial('2026-10-09T12:00:00.000Z', 'TRIAL_EXPIRED')],
        ['the job has not run yet', trial('2026-10-10T11:59:00.000Z')]
    ])('says it ended when %s', (_case, summary) => {
        expect(prompt({ summary })?.body).toBe(
            'Cargaste 6 cabañas. Tu prueba terminó. Sin un plan, la ficha no se muestra.'
        );
    });

    it('does not say that a draft stops being shown', () => {
        const items = [unitListing({ loaded: 1, publicationStatus: 'DRAFT' })];

        expect(prompt({ items })?.body).toBe(
            'Cargaste 1 cabaña. Tu prueba termina en 6 días. Si no elegís un plan, la ficha no se va a poder mostrar después de la prueba. No se borra nada.'
        );
    });

    it('does not say that both stop being shown when one of them is a draft', () => {
        const items = [
            unitListing({ loaded: 6 }),
            unitListing({ family: 'HOTEL', loaded: 12, publicationStatus: 'DRAFT' })
        ];

        expect(prompt({ items })?.body).toContain(
            'las fichas no se van a poder mostrar después de la prueba.'
        );
    });

    it('with several listings, names none and adds up their units', () => {
        const items = [
            unitListing({ loaded: 6 }),
            unitListing({ name: 'Hotel', family: 'HOTEL', loaded: 12 })
        ];

        const view = prompt({ items });

        expect(view?.title).toBe('Elegí el plan para tus fichas');
        expect(view?.body).toContain('Cargaste 6 cabañas y 12 habitaciones.');
        expect(view?.body).toContain('las fichas dejan de mostrarse');
    });

    it('says nothing for a common listing, without a trial or with the read failed', () => {
        expect(prompt({ items: [commonListing()] })).toBeNull();
        expect(prompt({ summary: { status: 'NONE' } })).toBeNull();
        expect(
            buildUnitPlanPrompt({ usage: null, trial: RUNNING, now: NOW, locale: 'es' })
        ).toBeNull();
    });
});
