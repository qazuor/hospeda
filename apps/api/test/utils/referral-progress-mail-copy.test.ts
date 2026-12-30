import type { EmailOutboxRow } from '@repo/db';
import {
    REFERRAL_PROGRESS_BANK_REASONS,
    REFERRAL_PROGRESS_MAIL_KINDS,
    ReferralProgressPayloadSchema
} from '@repo/notifications';
import {
    REFERRAL_BANK_REASON_KINDS,
    REFERRAL_PROGRESS_KINDS,
    type ReferralProgressPayload
} from '@repo/service-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import enNotifications from '../../../../packages/i18n/src/locales/en/notifications.json';
import esNotifications from '../../../../packages/i18n/src/locales/es/notifications.json';
import ptNotifications from '../../../../packages/i18n/src/locales/pt/notifications.json';
import { buildOutboxSenderRender } from '../../src/cron/jobs/email-outbox-sender.job.js';
import { resolveReferralProgressMailCopy } from '../../src/utils/referral-progress-mail-copy.js';

const locales = {
    es: esNotifications.referralProgress,
    en: enNotifications.referralProgress,
    pt: ptNotifications.referralProgress
} as const;

const escapeHtml = (value: string) => value.replaceAll('&', '&amp;').replaceAll("'", '&#x27;');

function row(payload: Record<string, unknown>): EmailOutboxRow {
    return {
        id: 'outbox-referral-progress',
        recipientUserId: 'user-1',
        recipientEmail: 'referrer@example.test',
        template: 'referral.progress',
        channel: 'email',
        payload,
        sendAfter: null,
        status: 'processing',
        dedupKey: 'referral-progress',
        lockedBy: 'test',
        lockedUntil: new Date('2026-12-16T12:05:00.000Z'),
        attempts: 0,
        providerMessageId: null,
        lastError: null,
        correlationId: null,
        resentFromId: null,
        createdAt: new Date('2026-12-16T12:00:00.000Z'),
        updatedAt: new Date('2026-12-16T12:00:00.000Z')
    };
}

const base = {
    locale: 'es' as const,
    refereeDisplayName: 'Mariana',
    holdDays: null,
    annualCapMonths: null,
    months: null,
    bankReason: null
};

describe('HOS-3103 referral progress mail copy', () => {
    it.each([
        [
            'es',
            'Se aplica solo si más adelante tenés una suscripción mensual o una prueba, y ahí te avisamos.'
        ],
        [
            'en',
            'It applies automatically if you later have a monthly subscription or a trial, and we will let you know then.'
        ],
        [
            'pt',
            'Ele é aplicado automaticamente se mais adiante você tiver uma assinatura mensal ou um período de teste, e avisaremos você.'
        ]
    ] as const)('renders the precise agreement-only closing in %s', async (locale, closing) => {
        const input = {
            ...base,
            locale,
            kind: 'MONTH_BANKED' as const,
            months: 1,
            bankReason: 'AGREEMENT_ONLY' as const
        };
        expect(resolveReferralProgressMailCopy(input).paragraphs[3]).toBe(closing);
        const render = buildOutboxSenderRender({ siteUrl: 'https://hospeda.test' });
        const result = await render({
            row: row({
                referralId: 'referral-1',
                locale,
                kind: input.kind,
                months: 1,
                bankReason: input.bankReason,
                refereeDisplayName: 'Mariana'
            })
        });
        expect(renderToStaticMarkup(result.react)).toContain(escapeHtml(closing));
        expect(renderToStaticMarkup(result.react)).not.toContain(
            escapeHtml(locales[locale].monthBankedLater)
        );
        for (const bankReason of REFERRAL_PROGRESS_BANK_REASONS.filter(
            (reason) => reason !== 'AGREEMENT_ONLY'
        )) {
            expect(resolveReferralProgressMailCopy({ ...input, bankReason }).paragraphs[3]).toBe(
                locales[locale].monthBankedLater
            );
        }
    });
    it.each([
        'es',
        'en',
        'pt'
    ] as const)('renders the four %s steps through the production sender', async (locale) => {
        // Arrange
        const render = buildOutboxSenderRender({ siteUrl: 'https://hospeda.test' });
        const copy = locales[locale];
        const common = { referralId: 'referral-1', locale, refereeDisplayName: 'Mariana' };
        const cases = [
            {
                payload: { ...common, kind: 'SIGNED_UP' },
                subject: copy.signedUpSubject,
                heading: copy.signedUpHeading,
                detail: copy.signedUpDetail
            },
            {
                payload: { ...common, kind: 'FIRST_PAYMENT', holdDays: 30 },
                subject: copy.firstPaymentSubject,
                heading: copy.firstPaymentHeading,
                detail: copy.firstPaymentDetail_other
            },
            {
                payload: { ...common, kind: 'CAP_REACHED', annualCapMonths: 6 },
                subject: copy.capReachedSubject,
                heading: copy.capReachedHeading,
                detail: copy.capReachedDetail_other
            },
            {
                payload: {
                    ...common,
                    kind: 'MONTH_BANKED',
                    months: 1,
                    bankReason: 'SUBSCRIPTION_PAUSED'
                },
                subject: copy.monthBankedSubject,
                heading: copy.monthBankedHeading,
                detail: copy.bankReasonSubscriptionPaused
            }
        ];

        for (const { payload, subject, heading, detail } of cases) {
            // Act
            const result = await render({ row: row(payload) });
            const html = renderToStaticMarkup(result.react);

            // Assert
            expect(result.subject).toBe(subject.replace('{{referee}}', 'Mariana'));
            expect(html).toContain(escapeHtml(heading));
            expect(html).toContain(escapeHtml(detail.split('{{')[0]!.trim()));
            expect(html).toContain(escapeHtml(copy.cta));
            expect(html).toContain('Mariana');
            expect(html).toContain(`https://hospeda.test/${locale}/mi-cuenta/referidos/`);
            expect(html).not.toContain('{{');
            expect(html).not.toContain('referrer@example.test');
        }
    });

    it.each([
        'es',
        'en',
        'pt'
    ] as const)('writes no monetary amount nor email in the %s copy', (locale) => {
        // Arrange
        const values = Object.values(locales[locale]);
        // Act
        const offending = values.filter((value) => /[$@]|ARS|\bUSD\b/.test(value));
        // Assert
        expect(offending).toEqual([]);
    });

    it('names the hold read from the program, in the plural and the singular', () => {
        // Arrange
        // Act
        const thirty = resolveReferralProgressMailCopy({
            ...base,
            kind: 'FIRST_PAYMENT',
            holdDays: 30
        });
        const one = resolveReferralProgressMailCopy({
            ...base,
            kind: 'FIRST_PAYMENT',
            holdDays: 1
        });
        // Assert
        expect(thirty.subject).toBe('Mariana hizo su primer pago en Hospeda');
        expect(thirty.paragraphs).toEqual([
            'Mariana pagó por primera vez su suscripción en Hospeda.',
            'Ganás tu mes gratis con su segundo pago, o cuando pasen 30 días desde este primero sin que se devuelva.',
            esNotifications.referralProgress.closing
        ]);
        expect(one.paragraphs[1]).toContain('cuando pase 1 día desde');
    });

    it('names the annual cap read from the program and says the month is not added', () => {
        // Arrange
        // Act
        const copy = resolveReferralProgressMailCopy({
            ...base,
            locale: 'en',
            kind: 'CAP_REACHED',
            annualCapMonths: 6
        });
        // Assert
        expect(copy.heading).toBe("You reached this year's limit");
        expect(copy.paragraphs).toEqual([
            'Mariana joined Hospeda through your referral and has met the requirements. Thank you for recommending us!',
            'You can earn up to 6 free months every 12 months and you have already reached that limit, so this referral does not add another month.',
            enNotifications.referralProgress.capReachedLater,
            enNotifications.referralProgress.closing
        ]);
    });

    it('tells a signup that the month is not earned yet', () => {
        // Arrange
        // Act
        const copy = resolveReferralProgressMailCopy({ ...base, locale: 'pt', kind: 'SIGNED_UP' });
        // Assert
        expect(copy.subject).toBe('Mariana se cadastrou na Hospeda pela sua indicação');
        expect(copy.paragraphs).toEqual([
            'Mariana criou a conta na Hospeda com o seu link de indicação.',
            ptNotifications.referralProgress.signedUpDetail,
            ptNotifications.referralProgress.closing
        ]);
    });

    it('keeps the renderer kinds and bank reasons equal to the service-core ones', () => {
        expect([...REFERRAL_PROGRESS_MAIL_KINDS]).toEqual([...REFERRAL_PROGRESS_KINDS]);
        expect([...REFERRAL_PROGRESS_BANK_REASONS]).toEqual([...REFERRAL_BANK_REASON_KINDS]);
    });

    it('says why a month was banked in plain words, for every reason and locale', () => {
        for (const locale of ['es', 'en', 'pt'] as const) {
            for (const bankReason of REFERRAL_PROGRESS_BANK_REASONS) {
                // Act
                const copy = resolveReferralProgressMailCopy({
                    ...base,
                    locale,
                    kind: 'MONTH_BANKED',
                    months: 1,
                    bankReason
                });
                // Assert
                expect(copy.paragraphs).toHaveLength(5);
                expect(copy.paragraphs[2]).not.toMatch(/[A-Z]{2,}_|COURTESY|TRIAL_/);
                expect(copy.paragraphs.join(' ')).not.toContain('{{');
            }
        }
        const annual = resolveReferralProgressMailCopy({
            ...base,
            kind: 'MONTH_BANKED',
            months: 2,
            bankReason: 'ANNUAL_PLAN'
        });
        expect(annual.paragraphs.slice(1, 3)).toEqual([
            'Ganaste 2 meses gratis, pero todavía no los podemos aplicar, así que te los guardamos.',
            esNotifications.referralProgress.bankReasonAnnualPlan
        ]);
    });

    it.each([
        ['es', 'Por qué: tu acuerdo comercial no usa los meses gratis por recomendaciones.'],
        ['en', 'Why: your commercial agreement does not use free months from referrals.'],
        ['pt', 'Por quê: seu acordo comercial não usa os meses grátis por indicações.']
    ] as const)('tells an agreement-only customer why, in %s, through the production sender (HOS-2211)', async (locale, reason) => {
        const render = buildOutboxSenderRender({ siteUrl: 'https://hospeda.test' });
        const mail = (bankReason: string) =>
            render({
                row: row({
                    referralId: 'referral-1',
                    locale,
                    refereeDisplayName: 'Mariana',
                    kind: 'MONTH_BANKED',
                    months: 1,
                    bankReason
                })
            });

        const agreementOnly = renderToStaticMarkup((await mail('AGREEMENT_ONLY')).react);
        const nothing = renderToStaticMarkup((await mail('NO_SUBSCRIPTION')).react);

        expect(agreementOnly).toContain(escapeHtml(reason));
        expect(agreementOnly).not.toContain(escapeHtml(locales[locale].bankReasonNoSubscription));
        expect(nothing).toContain(escapeHtml(locales[locale].bankReasonNoSubscription));
        expect(nothing).not.toContain(escapeHtml(reason));
    });

    it('still renders the reasons already stored in the outbox', () => {
        // Literal on purpose: dropping a reason would leave its queued rows undeliverable.
        for (const bankReason of [
            'ANNUAL_PLAN',
            'SUBSCRIPTION_PAUSED',
            'PERMANENT_GRANT',
            'MANUAL_PAYMENT',
            'NO_SUBSCRIPTION',
            'TRIAL_NOT_EXTENDABLE',
            'OTHER'
        ])
            expect(
                ReferralProgressPayloadSchema.safeParse({
                    referralId: 'referral-1',
                    locale: 'es',
                    refereeDisplayName: 'Mariana',
                    kind: 'MONTH_BANKED',
                    months: 1,
                    bankReason
                }).success
            ).toBe(true);
    });

    it.each([
        { kind: 'SIGNED_UP' },
        { kind: 'FIRST_PAYMENT', holdDays: 30 },
        { kind: 'CAP_REACHED', annualCapMonths: 6 },
        { kind: 'MONTH_BANKED', months: 1, bankReason: 'NO_SUBSCRIPTION' },
        { kind: 'MONTH_BANKED', months: 1, bankReason: 'AGREEMENT_ONLY' }
    ] as const)('parses a service-core payload of kind $kind with the renderer schema', (extra) => {
        // Arrange
        const payload: ReferralProgressPayload = {
            referralId: 'referral-1',
            locale: 'es',
            refereeDisplayName: 'Mariana',
            ...extra
        };
        // Act
        const result = ReferralProgressPayloadSchema.safeParse(payload);
        // Assert
        expect(result.success).toBe(true);
    });
});
