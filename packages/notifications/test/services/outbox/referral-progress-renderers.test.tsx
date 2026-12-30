import type { EmailOutboxRow } from '@repo/db';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
    createReferralProgressRenderers,
    REFERRAL_PROGRESS_MAIL_KINDS,
    REFERRAL_PROGRESS_TEMPLATE,
    type ReferralProgressMailCopyInput,
    ReferralProgressPayloadSchema
} from '../../../src/services/outbox/referral-progress-renderers.js';

const signedUp = {
    referralId: 'referral-1',
    locale: 'pt',
    kind: 'SIGNED_UP',
    refereeDisplayName: 'Mariana'
};
const firstPayment = { ...signedUp, kind: 'FIRST_PAYMENT', holdDays: 30 };
const capReached = { ...signedUp, kind: 'CAP_REACHED', annualCapMonths: 6 };
const monthBanked = { ...signedUp, kind: 'MONTH_BANKED', months: 1, bankReason: 'ANNUAL_PLAN' };

function row(value: Record<string, unknown>): EmailOutboxRow {
    return {
        id: 'outbox-test',
        recipientUserId: 'user-test',
        recipientEmail: 'a@example.test',
        template: REFERRAL_PROGRESS_TEMPLATE,
        channel: 'email',
        payload: value,
        sendAfter: null,
        status: 'processing',
        dedupKey: 'dedup',
        lockedBy: 'test',
        lockedUntil: new Date(),
        attempts: 0,
        providerMessageId: null,
        lastError: null,
        correlationId: null,
        createdAt: new Date(),
        updatedAt: new Date()
    };
}

function setup() {
    const resolveCopy = vi.fn((_input: ReferralProgressMailCopyInput) => ({
        subject: 'Subject',
        preview: 'Preview',
        heading: 'Heading',
        paragraphs: ['First paragraph', 'Second paragraph'],
        cta: 'See my referrals'
    }));
    const renderer = createReferralProgressRenderers({
        siteUrl: 'https://hospeda.test/',
        resolveCopy
    })[REFERRAL_PROGRESS_TEMPLATE];
    if (!renderer) throw new Error('Renderer missing');
    return { renderer, resolveCopy };
}

describe('HOS-3103 referral.progress payload schema', () => {
    it('accepts each step of the payload', () => {
        // Arrange
        const steps = [signedUp, firstPayment, capReached, monthBanked];
        // Act
        const results = steps.map((value) => ReferralProgressPayloadSchema.safeParse(value));
        // Assert
        expect(results.map((result) => result.success)).toEqual([true, true, true, true]);
        expect([...REFERRAL_PROGRESS_MAIL_KINDS]).toEqual([
            'SIGNED_UP',
            'FIRST_PAYMENT',
            'CAP_REACHED',
            'MONTH_BANKED'
        ]);
    });

    it.each([
        ['an email as the referee name', { ...signedUp, refereeDisplayName: 'm@example.test' }],
        ['a blank referee name', { ...signedUp, refereeDisplayName: '  ' }],
        ['an unknown locale', { ...signedUp, locale: 'fr' }],
        ['an unknown kind', { ...signedUp, kind: 'MONTH_LOST' }],
        ['a first payment without the hold', { ...signedUp, kind: 'FIRST_PAYMENT' }],
        ['a cap without its months', { ...signedUp, kind: 'CAP_REACHED' }],
        ['a zero hold', { ...firstPayment, holdDays: 0 }],
        ['a fact of another step', { ...signedUp, holdDays: 30 }],
        ['an unknown key such as an amount', { ...capReached, amountMinor: 1000 }],
        ['a raw bank reason code', { ...monthBanked, bankReason: 'COURTESY_REFUSED:NOT_MONTHLY' }],
        [
            'a banked month without its months',
            { ...signedUp, kind: 'MONTH_BANKED', bankReason: 'OTHER' }
        ],
        ['a URL-like referee name', { ...signedUp, refereeDisplayName: 'evil.example' }],
        ['digits in the referee name', { ...signedUp, refereeDisplayName: 'Visit123' }],
        ['an emoji in the referee name', { ...signedUp, refereeDisplayName: 'Ana🎉' }],
        ['an over-long referee name', { ...signedUp, refereeDisplayName: 'A'.repeat(31) }]
    ])('rejects %s', (_name, value) => {
        expect(ReferralProgressPayloadSchema.safeParse(value).success).toBe(false);
    });
});

describe('HOS-3103 referral.progress referee name', () => {
    it.each([
        'María',
        "D'Angelo",
        'Jean-Luc',
        'María José',
        'Una persona'
    ])('accepts the name %s', (name) => {
        expect(
            ReferralProgressPayloadSchema.safeParse({ ...signedUp, refereeDisplayName: name })
                .success
        ).toBe(true);
    });
});

describe('HOS-3103 referral.progress renderer', () => {
    it('renders the agreement-only closing supplied by the localized resolver', async () => {
        const { renderer, resolveCopy } = setup();
        const closing =
            'Se aplica solo si más adelante tenés una suscripción mensual o una prueba, y ahí te avisamos.';
        resolveCopy.mockReturnValue({
            subject: 'Subject',
            preview: 'Preview',
            heading: 'Heading',
            paragraphs: [closing],
            cta: 'See my referrals'
        });
        const result = await renderer({
            row: row({ ...monthBanked, bankReason: 'AGREEMENT_ONLY' })
        });
        expect(resolveCopy).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'MONTH_BANKED', bankReason: 'AGREEMENT_ONLY' })
        );
        expect(renderToStaticMarkup(result.react)).toContain(closing);
    });
    it.each([
        [
            signedUp,
            {
                kind: 'SIGNED_UP',
                holdDays: null,
                annualCapMonths: null,
                months: null,
                bankReason: null
            }
        ],
        [
            firstPayment,
            {
                kind: 'FIRST_PAYMENT',
                holdDays: 30,
                annualCapMonths: null,
                months: null,
                bankReason: null
            }
        ],
        [
            capReached,
            {
                kind: 'CAP_REACHED',
                holdDays: null,
                annualCapMonths: 6,
                months: null,
                bankReason: null
            }
        ],
        [
            monthBanked,
            {
                kind: 'MONTH_BANKED',
                holdDays: null,
                annualCapMonths: null,
                months: 1,
                bankReason: 'ANNUAL_PLAN'
            }
        ]
    ])('hands the facts of %o to the resolver and renders the referrals link', async (payload, facts) => {
        // Arrange
        const { renderer, resolveCopy } = setup();
        // Act
        const result = await renderer({ row: row(payload) });
        const html = renderToStaticMarkup(result.react);
        // Assert
        expect(resolveCopy).toHaveBeenCalledWith({
            locale: 'pt',
            refereeDisplayName: 'Mariana',
            ...facts
        });
        expect(result.subject).toBe('Subject');
        expect(html).toContain('First paragraph');
        expect(html).toContain('See my referrals');
        expect(html).toContain('https://hospeda.test/pt/mi-cuenta/referidos/');
    });

    it('refuses an invalid payload so the row fails its attempt', () => {
        const { renderer } = setup();
        expect(() =>
            renderer({ row: row({ ...signedUp, refereeDisplayName: 'a@b.test' }) })
        ).toThrow(TypeError);
    });
});
