import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AgreedPlanSummary } from '../../../../src/components/account/agreements/AgreedPlanSummary';
import { AgreementManualPayment } from '../../../../src/components/account/agreements/AgreementManualPayment';
import { agreementEntry, openInstallment } from '../../../lib/billing/agreed-plan-fixture';

describe('AgreementManualPayment', () => {
    it('AC-12.54 preserves line breaks in the instructions CSS rule', () => {
        const css = readFileSync(
            resolve(
                __dirname,
                '../../../../src/components/account/agreements/AgreedPlanCard.module.css'
            ),
            'utf8'
        );
        expect(css).toMatch(/\.instructions\s*\{[^}]*\bwhite-space:\s*pre-line\s*;/u);
    });
    it('AC-12.14 first installment states that activation waits for registration, with no action', () => {
        render(
            <AgreementManualPayment
                installment={{ ...openInstallment, first: true }}
                howToPay={null}
                locale="es"
            />
        );
        expect(screen.getByText('Primera cuota')).toBeTruthy();
        expect(screen.getByText(/Tu plan empieza cuando/)).toBeTruthy();
        expect(screen.getByText(/Nuestro equipo te envía los datos/)).toBeTruthy();
        expect(screen.queryByRole('button')).toBeNull();
    });
    it('AC-12.14 monthly installment uses the inclusive civil day, never dueAt, in every TZ', () => {
        const { container } = render(
            <AgreementManualPayment
                installment={openInstallment}
                howToPay={null}
                locale="es"
            />
        );
        expect(screen.getByText('Próxima cuota')).toBeTruthy();
        expect(screen.getByText('Último día para pagar: 10 de diciembre de 2026')).toBeTruthy();
        expect(container.textContent).toContain('1.234,56');
        expect(container.textContent).not.toContain('11 de diciembre');
        expect(screen.queryByText(/Tu plan empieza/)).toBeNull();
    });
    it('AC-12.14 expired offers show terms and expiry, without amount, day or instructions', () => {
        const entry = agreementEntry();
        entry.version.paymentMethod = 'MANUAL';
        const { container } = render(
            <>
                <AgreedPlanSummary
                    entry={entry}
                    locale="es"
                />
                <AgreementManualPayment
                    installment={null}
                    howToPay="do not display"
                    locale="es"
                />
            </>
        );
        expect(screen.getByText(/Casa del río/)).toBeTruthy();
        expect(screen.getByText(/Terminó el plazo/)).toBeTruthy();
        expect(container.textContent).not.toContain('1.234,56');
        expect(container.textContent).not.toContain('do not display');
        expect(screen.queryByText(/Último día/)).toBeNull();
    });
    it('AC-12.14 suspended service resumes on registration', () => {
        render(
            <AgreementManualPayment
                installment={openInstallment}
                howToPay={null}
                locale="es"
                suspended
            />
        );
        expect(screen.getByText(/El servicio vuelve cuando/)).toBeTruthy();
    });
    it.each([
        'es',
        'en',
        'pt'
    ] as const)('AC-12.54 renders instructions literally with line breaks in %s', (locale) => {
        const instructions = 'Transfer\n<strong>Banco</strong>\n<script>bad()</script>';
        const { container } = render(
            <AgreementManualPayment
                installment={openInstallment}
                howToPay={instructions}
                locale={locale}
            />
        );
        const paragraph = container.querySelector('.instructions');
        expect(paragraph?.textContent).toBe(instructions);
        expect(container.querySelector('strong, script')).toBeNull();
        expect(paragraph?.className).toBe('instructions');
    });
});
