/**
 * @file venue-whatsapp-transform.test.ts
 * @description `toVenueDetailPageProps` keeps the WhatsApp block fail-closed
 * (HOS-2256, HOS-2709): the block is a number-free marker, a number is never
 * kept (not even from a stale historic `PUBLIC` payload), and an unknown or
 * malformed block means no button.
 */
import { describe, expect, it } from 'vitest';
import { toExperienceDetailPageProps, toVenueDetailPageProps } from '@/lib/api/transforms';

const item = (whatsapp: unknown): Record<string, unknown> => ({
    id: 'v-1',
    slug: 'bar',
    name: 'El Bar',
    type: 'BAR',
    whatsapp
});

describe('toVenueDetailPageProps — whatsapp', () => {
    it('turns a stale historic PUBLIC block into the number-free marker', () => {
        const props = toVenueDetailPageProps({
            item: item({ mode: 'PUBLIC', number: ' +54 9 343 1234567 ' })
        });

        expect(props.whatsapp).toEqual({ mode: 'LOGGED_IN_ONLY' });
        expect(JSON.stringify(props.whatsapp)).not.toContain('1234567');
    });

    it('drops a number smuggled into a LOGGED_IN_ONLY block', () => {
        const props = toVenueDetailPageProps({
            item: item({ mode: 'LOGGED_IN_ONLY', number: '+54 9 343 1234567' })
        });

        expect(props.whatsapp).toEqual({ mode: 'LOGGED_IN_ONLY' });
        expect(JSON.stringify(props.whatsapp)).not.toContain('1234567');
    });

    it.each([
        ['absent', undefined],
        ['null', null],
        ['a string', '+54 9 343 1234567'],
        ['an array', []],
        ['PUBLIC without a number', { mode: 'PUBLIC' }],
        ['PUBLIC with a blank number', { mode: 'PUBLIC', number: '  ' }],
        ['an unknown mode', { mode: 'EVERYONE', number: '+54 9 343 1234567' }]
    ])('yields no button for %s', (_name, raw) => {
        expect(toVenueDetailPageProps({ item: item(raw) }).whatsapp).toBeNull();
    });
});

describe('toExperienceDetailPageProps — whatsapp (HOS-2709)', () => {
    const experience = (whatsapp: unknown): Record<string, unknown> => ({
        id: 'e-1',
        slug: 'kayak',
        name: 'Kayak',
        whatsapp,
        contactInfo: { whatsapp: '+54 9 343 1234567' }
    });

    it('keeps only the number-free marker and never the number', () => {
        const props = toExperienceDetailPageProps({
            item: experience({ mode: 'LOGGED_IN_ONLY', number: '+54 9 343 1234567' })
        });

        expect(props.whatsapp).toEqual({ mode: 'LOGGED_IN_ONLY' });
        expect(JSON.stringify(props)).not.toContain('1234567');
    });

    it('yields no button when the payload carries no marker', () => {
        expect(toExperienceDetailPageProps({ item: experience(undefined) }).whatsapp).toBeNull();
    });
});
