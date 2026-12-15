import type { EmailOutboxRow } from '@repo/db';
import {
    REFERRAL_REWARD_EARNED_KINDS,
    ReferralRewardEarnedPayloadSchema
} from '@repo/notifications';
import { REFERRAL_REWARD_KIND_VALUES } from '@repo/schemas';
import type { ReferralRewardEarnedPayload } from '@repo/service-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import enNotifications from '../../../../packages/i18n/src/locales/en/notifications.json';
import esNotifications from '../../../../packages/i18n/src/locales/es/notifications.json';
import ptNotifications from '../../../../packages/i18n/src/locales/pt/notifications.json';
import { buildOutboxSenderRender } from '../../src/cron/jobs/email-outbox-sender.job.js';
import { resolveReferralRewardEarnedMailCopy } from '../../src/utils/referral-reward-earned-mail-copy.js';

const locales = {
    es: esNotifications.referralRewardEarned,
    en: enNotifications.referralRewardEarned,
    pt: ptNotifications.referralRewardEarned
} as const;

const escapeHtml = (value: string) => value.replaceAll('&', '&amp;');

function row(payload: Record<string, unknown>): EmailOutboxRow {
    return {
        id: 'outbox-referral-reward',
        recipientUserId: 'user-1',
        recipientEmail: 'referrer@example.test',
        template: 'referral.reward-earned',
        channel: 'email',
        payload,
        sendAfter: null,
        status: 'processing',
        dedupKey: 'referral-reward',
        lockedBy: 'test',
        lockedUntil: new Date('2026-12-15T12:05:00.000Z'),
        attempts: 0,
        providerMessageId: null,
        lastError: null,
        correlationId: null,
        createdAt: new Date('2026-12-15T12:00:00.000Z'),
        updatedAt: new Date('2026-12-15T12:00:00.000Z')
    };
}

const base = {
    locale: 'es' as const,
    months: 1,
    trialDays: null,
    refereeDisplayName: 'Mariana',
    resumeOn: null
};

describe('HOS-3061 referral reward earned mail copy', () => {
    it.each([
        'es',
        'en',
        'pt'
    ] as const)('renders the three %s variants through the production sender', async (locale) => {
        // Arrange
        const render = buildOutboxSenderRender({ siteUrl: 'https://hospeda.test' });
        const copy = locales[locale];
        const common = {
            referralId: 'referral-1',
            locale,
            months: 1,
            refereeDisplayName: 'Mariana'
        };
        const cases = [
            {
                payload: { ...common, rewardKind: 'COURTESY_MONTH', resumeOn: '2026-03-20' },
                subject: copy.appliedSubject,
                heading: copy.appliedHeading
            },
            {
                payload: { ...common, rewardKind: 'TRIAL_EXTENSION', trialDays: 30 },
                subject: copy.trialSubject,
                heading: copy.trialHeading
            },
            {
                payload: { ...common, rewardKind: 'BANKED_MONTH' },
                subject: copy.bankedSubject,
                heading: copy.bankedHeading
            }
        ];

        for (const { payload, subject, heading } of cases) {
            // Act
            const result = await render({ row: row(payload) });
            const html = renderToStaticMarkup(result.react);

            // Assert
            expect(result.subject).toBe(subject);
            expect(html).toContain(escapeHtml(heading));
            expect(html).toContain(escapeHtml(copy.cta));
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

    it.each([
        ['es', 'Tu cobro se retoma el 20 de marzo de 2026.'],
        ['en', 'Your billing resumes on March 20, 2026.'],
        ['pt', 'Sua cobrança é retomada em 20 de março de 2026.']
    ] as const)('names the resume date of an applied month in %s', (locale, expected) => {
        // Arrange
        // Act
        const copy = resolveReferralRewardEarnedMailCopy({
            ...base,
            locale,
            rewardKind: 'COURTESY_MONTH',
            resumeOn: '2026-03-20'
        });
        // Assert
        expect(copy.paragraphs[1]).toBe(expected);
    });

    it('says the next month is free and drops the resume line when there is no date', () => {
        // Arrange
        // Act
        const copy = resolveReferralRewardEarnedMailCopy({ ...base, rewardKind: 'COURTESY_MONTH' });
        // Assert
        expect(copy.paragraphs).toEqual([
            'Mariana se sumó a Hospeda con tu recomendación y ya cumplió lo necesario. Tu próximo mes es gratis: no se te cobra.',
            esNotifications.referralRewardEarned.closing
        ]);
    });

    it('does not say "next month" when more than one month is given', () => {
        // Arrange
        // Act
        const copy = resolveReferralRewardEarnedMailCopy({
            ...base,
            rewardKind: 'COURTESY_MONTH',
            months: 2
        });
        // Assert
        expect(copy.paragraphs[0]).toContain('Te regalamos 2 meses sin cargo');
        expect(copy.paragraphs[0]).not.toContain('próximo mes');
    });

    it('keeps the payload kinds equal to the shared vocabulary in both directions', () => {
        expect([...REFERRAL_REWARD_EARNED_KINDS]).toEqual([...REFERRAL_REWARD_KIND_VALUES]);
    });

    it.each([
        { rewardKind: 'COURTESY_MONTH', resumeOn: '2026-03-20' },
        { rewardKind: 'TRIAL_EXTENSION', trialDays: 30 },
        { rewardKind: 'BANKED_MONTH' }
    ] as const)('parses a service-core payload of kind $rewardKind with the renderer schema', (extra) => {
        // Arrange
        const payload: ReferralRewardEarnedPayload = {
            referralId: 'referral-1',
            locale: 'es',
            months: 1,
            refereeDisplayName: 'Mariana',
            ...extra
        };
        // Act
        const result = ReferralRewardEarnedPayloadSchema.safeParse(payload);
        // Assert
        expect(result.success).toBe(true);
    });

    it('pluralizes the months and names the days of a trial extension', () => {
        // Arrange
        // Act
        const applied = resolveReferralRewardEarnedMailCopy({
            ...base,
            rewardKind: 'COURTESY_MONTH',
            months: 3
        });
        const trial = resolveReferralRewardEarnedMailCopy({
            ...base,
            rewardKind: 'TRIAL_EXTENSION',
            trialDays: 30
        });
        // Assert
        expect(applied.paragraphs[0]).toContain('3 meses');
        expect(trial.paragraphs[1]).toBe(
            'Le sumamos 30 días a tu prueba, así tenés más tiempo para armar tu ficha.'
        );
    });

    it('uses the singular day when the trial gains one day', () => {
        // Arrange
        // Act
        const copy = resolveReferralRewardEarnedMailCopy({
            ...base,
            rewardKind: 'TRIAL_EXTENSION',
            trialDays: 1
        });
        // Assert
        expect(copy.paragraphs[1]).toBe(
            'Le sumamos 1 día a tu prueba, así tenés más tiempo para armar tu ficha.'
        );
    });

    it('says the banked month is saved until the subscription can receive it', () => {
        // Arrange
        // Act
        const copy = resolveReferralRewardEarnedMailCopy({ ...base, rewardKind: 'BANKED_MONTH' });
        // Assert
        expect(copy.paragraphs[1]).toBe(
            'Guardamos tu mes gratis: se aplica solo apenas tu suscripción pueda recibirlo. Lo vas a ver en Mi Cuenta, en Referidos.'
        );
    });

    it('keeps the payload schema kinds in step with the shared vocabulary', () => {
        // Arrange
        // Act
        const accepted = REFERRAL_REWARD_KIND_VALUES.map(
            (rewardKind) =>
                ReferralRewardEarnedPayloadSchema.safeParse({
                    referralId: 'referral-1',
                    locale: 'es',
                    rewardKind,
                    months: 1,
                    trialDays: 30,
                    refereeDisplayName: 'Mariana'
                }).success
        );
        // Assert
        expect(accepted).toEqual([true, true, true]);
    });
});
