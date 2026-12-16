import type { EmailOutboxRow } from '@repo/db';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
    createReferralRewardEarnedRenderers,
    REFERRAL_REWARD_EARNED_KINDS,
    REFERRAL_REWARD_EARNED_TEMPLATE,
    type ReferralRewardEarnedMailCopyInput,
    ReferralRewardEarnedPayloadSchema
} from '../../../src/services/outbox/referral-reward-earned-renderers.js';

const payload = {
    referralId: 'referral-1',
    locale: 'pt',
    rewardKind: 'COURTESY_MONTH',
    months: 1,
    refereeDisplayName: 'Mariana',
    resumeOn: '2026-03-20'
};

function row(value: Record<string, unknown>): EmailOutboxRow {
    return {
        id: 'outbox-test',
        recipientUserId: 'user-test',
        recipientEmail: 'a@example.test',
        template: REFERRAL_REWARD_EARNED_TEMPLATE,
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
    const resolveCopy = vi.fn((_input: ReferralRewardEarnedMailCopyInput) => ({
        subject: 'Subject',
        preview: 'Preview',
        heading: 'Heading',
        paragraphs: ['First paragraph', 'Second paragraph'],
        cta: 'See my referrals'
    }));
    const renderer = createReferralRewardEarnedRenderers({
        siteUrl: 'https://hospeda.test/',
        resolveCopy
    })[REFERRAL_REWARD_EARNED_TEMPLATE];
    if (!renderer) throw new Error('Renderer missing');
    return { renderer, resolveCopy };
}

describe('HOS-3061 referral.reward-earned payload schema', () => {
    it('accepts each variant of the payload', () => {
        // Arrange
        const variants = [
            payload,
            { ...payload, rewardKind: 'TRIAL_EXTENSION', trialDays: 30, resumeOn: undefined }
        ];
        // Act
        const results = variants.map((value) => ReferralRewardEarnedPayloadSchema.safeParse(value));
        // Assert
        expect(results.map((result) => result.success)).toEqual([true, true]);
    });

    it('lists the two applied reward kinds; a banked month is the progress mail (HOS-3103)', () => {
        expect([...REFERRAL_REWARD_EARNED_KINDS]).toEqual(['COURTESY_MONTH', 'TRIAL_EXTENSION']);
    });

    it.each([
        ['an email as the referee name', { refereeDisplayName: 'mariana@example.test' }],
        ['a blank referee name', { refereeDisplayName: '  ' }],
        ['an unknown locale', { locale: 'fr' }],
        ['an unknown kind', { rewardKind: 'CASH' }],
        ['a banked month (the progress mail announces it)', { rewardKind: 'BANKED_MONTH' }],
        ['a URL-like referee name', { refereeDisplayName: 'evil.example' }],
        ['digits in the referee name', { refereeDisplayName: 'Ana123' }],
        ['an emoji in the referee name', { refereeDisplayName: 'Ana🎉' }],
        ['zero months', { months: 0 }],
        ['a trial extension without days', { rewardKind: 'TRIAL_EXTENSION' }],
        ['a malformed resume date', { resumeOn: '20/03/2026' }],
        ['an unknown key such as an amount', { amountMinor: 1000 }]
    ])('rejects %s', (_name, override) => {
        const result = ReferralRewardEarnedPayloadSchema.safeParse({ ...payload, ...override });
        expect(result.success).toBe(false);
    });
});

describe('HOS-3061 referral.reward-earned renderer', () => {
    it('hands the copy facts to the resolver and renders its copy with the referrals link', async () => {
        // Arrange
        const { renderer, resolveCopy } = setup();
        // Act
        const result = await renderer({ row: row(payload) });
        const html = renderToStaticMarkup(result.react);
        // Assert
        expect(resolveCopy).toHaveBeenCalledWith({
            locale: 'pt',
            rewardKind: 'COURTESY_MONTH',
            months: 1,
            trialDays: null,
            refereeDisplayName: 'Mariana',
            resumeOn: '2026-03-20'
        });
        expect(result.subject).toBe('Subject');
        expect(html).toContain('First paragraph');
        expect(html).toContain('See my referrals');
        expect(html).toContain('https://hospeda.test/pt/mi-cuenta/referidos/');
    });

    it('drops the resume date outside a courtesy and the days outside a trial extension', async () => {
        // Arrange
        const { renderer, resolveCopy } = setup();
        // Act
        await renderer({ row: row({ ...payload, rewardKind: 'COURTESY_MONTH', trialDays: 30 }) });
        await renderer({
            row: row({ ...payload, rewardKind: 'TRIAL_EXTENSION', trialDays: 30 })
        });
        // Assert
        expect(resolveCopy.mock.calls[0]?.[0]).toMatchObject({
            trialDays: null,
            resumeOn: '2026-03-20'
        });
        expect(resolveCopy.mock.calls[1]?.[0]).toMatchObject({ trialDays: 30, resumeOn: null });
    });

    it('refuses an invalid payload so the row fails its attempt', () => {
        const { renderer } = setup();
        expect(() =>
            renderer({ row: row({ ...payload, refereeDisplayName: 'a@b.test' }) })
        ).toThrow(TypeError);
    });
});
