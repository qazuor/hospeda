/**
 * HOS-962 review round 2: the public FAQ list endpoints answer `data: { faqs }`;
 * `unwrapFaqListResult` is the one place that turns it into the list.
 */
import { describe, expect, it } from 'vitest';
import { unwrapFaqListResult } from '@/lib/api/faq-list';

describe('unwrapFaqListResult', () => {
    const faq = { id: 'f', question: 'q', answer: 'a' };

    it('unwraps the { faqs } body the routes answer', () => {
        expect(unwrapFaqListResult({ result: { ok: true, data: { faqs: [faq] } } })).toEqual({
            ok: true,
            data: [faq]
        });
    });

    it('keeps the degraded flag', () => {
        expect(
            unwrapFaqListResult({ result: { ok: true, data: { faqs: [] }, degraded: true } })
        ).toEqual({ ok: true, data: [], degraded: true });
    });

    it('passes a bare array through', () => {
        expect(unwrapFaqListResult({ result: { ok: true, data: [faq] } })).toEqual({
            ok: true,
            data: [faq]
        });
    });

    it.each([
        null,
        'x',
        { items: [] },
        { faqs: 'no' }
    ])('turns a body that is not a FAQ list (%j) into a failure, never into "no FAQs"', (data) => {
        const result = unwrapFaqListResult({ result: { ok: true, data } });
        expect(result.ok).toBe(false);
    });

    it('passes a failure through untouched', () => {
        const failure = { ok: false as const, error: { status: 500, message: 'x' } };
        expect(unwrapFaqListResult({ result: failure })).toBe(failure);
    });
});
