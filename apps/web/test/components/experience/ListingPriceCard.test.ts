import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTranslations } from '@/lib/i18n';
import { buildExperienceContactPrice } from '@/lib/listing-contact/listing-channels';
import {
    getListingPriceCardDisplay,
    hasListingPrice,
    hasPriceCardPrice,
    resolvePriceCardView
} from '@/lib/listing-contact/listing-contact-price';
import { resolvePriceCardAction } from '@/lib/listing-contact/price-card-action';

describe('ListingPriceCard', () => {
    it('CARD-025 H-2: uses one prominent heading for either price state', () => {
        const source = readFileSync(
            resolve(__dirname, '../../../src/components/listing/contact/ListingPriceCard.astro'),
            'utf8'
        );

        expect(source.includes('<h2 class="listing-price-card__title">{view.title}</h2>')).toBe(
            true
        );
        expect(/\.listing-price-card__title\s*\{[^}]*font: var\(--app-title\)/.test(source)).toBe(
            true
        );
    });

    it('CARD-025 H-2 / HOS-2964: an unpriced stay is one «Pedir precio» button and no title', () => {
        const action = resolvePriceCardAction({ canInquire: true });
        const view = resolvePriceCardView({ price: null, locale: 'es', actionKind: action.kind });

        expect(action.kind === 'inquire' && createTranslations('es').t(action.labelKey)).toBe(
            'Pedir precio'
        );
        expect(view).toEqual({ title: null });
    });

    it('HOS-2964: a priced listing offers «Contactar», never «Pedir precio»', () => {
        const action = resolvePriceCardAction({ canInquire: true, hasPrice: true });
        const { t } = createTranslations('es');

        expect(action.kind === 'inquire' && t(action.labelKey)).toBe('Contactar');
    });

    it('HOS-2964: one source of «has a price» for card and range label', () => {
        const priced = { amount: 5000, currency: 'ARS', unitLabelKey: null, onRequest: false };

        expect(hasListingPrice({ price: priced })).toBe(true);
        expect(hasListingPrice({ price: { ...priced, onRequest: true } })).toBe(false);
        expect(hasListingPrice({ price: { ...priced, amount: 0 } })).toBe(false);
        expect(hasListingPrice({ price: null })).toBe(false);
        expect(hasPriceCardPrice({ price: null, rangeLabel: '$$' })).toBe(true);
        expect(hasPriceCardPrice({ price: null, rangeLabel: null })).toBe(false);
    });

    const priced = { amount: 5000, currency: 'ARS', unitLabelKey: '', onRequest: false };

    it('HOS-2964: with a price the card shows the price and a non-«Pedir precio» action', () => {
        const action = resolvePriceCardAction({ canInquire: true, hasPrice: true });
        const view = resolvePriceCardView({
            price: { ...priced, unitLabelKey: null },
            locale: 'es',
            actionKind: action.kind
        });
        const { t } = createTranslations('es');
        const texts = [view.title, view.note, action.kind === 'inquire' && t(action.labelKey)];

        expect(view.title?.replace(/\s/g, '')).toBe('Desde$5.000');
        expect(texts.join('|')).not.toMatch(/Pedir precio|Consultar precio|Precio a consultar/);
    });

    it('HOS-2964: with a price the action carries the key the vertical dock uses', () => {
        const action = resolvePriceCardAction({
            canInquire: true,
            hasPrice: true,
            pricedLabelKey: 'accommodations.detail.listingContact.bar.inquire'
        });

        expect(action.kind === 'inquire' && createTranslations('es').t(action.labelKey)).toBe(
            'Consultar'
        );
    });

    it('HOS-2964: a venue price range counts as a price', () => {
        const view = resolvePriceCardView({
            price: null,
            locale: 'es',
            rangeLabel: '$$',
            actionKind: 'inquire'
        });

        expect(view).toEqual({ title: '$$', unit: undefined });
    });

    it('CARD-026 H-2: an unpriced stay keeps the host reply expectation, still without a title', () => {
        const view = resolvePriceCardView({
            price: null,
            locale: 'es',
            actionKind: 'inquire',
            hostReply: true
        });

        expect(view).toEqual({
            title: null,
            note: 'El anfitrión te responderá con el precio.'
        });
    });

    it.each([
        'inquire',
        'email',
        'phone',
        'menu'
    ])('HOS-2964: no price + %s action draws no title and no note, the button is the invitation', (actionKind) => {
        const view = resolvePriceCardView({ price: null, locale: 'es', actionKind });

        expect(view).toEqual({ title: null });
    });

    it.each([
        ['es', 'Precio a consultar'],
        ['en', 'Price on request'],
        ['pt', 'Preço sob consulta']
    ] as const)('HOS-2964: no price and no channel keeps one text in %s', (locale, title) => {
        const view = resolvePriceCardView({ price: null, locale, actionKind: 'none' });

        expect(view).toEqual({ title });
    });

    it('CARD-055 H-2: keeps a safe venue menu ahead of available direct contact', () => {
        const menuHref = 'https://example.com/menu';
        const action = resolvePriceCardAction({
            menuHref,
            phoneHref: 'tel:+543441234567',
            email: 'owner@example.com'
        });

        expect(action).toMatchObject({ kind: 'menu', href: menuHref });
        expect('labelKey' in action && createTranslations('es').t(action.labelKey)).toBe(
            'Ver carta'
        );
    });

    it('CARD-055 H-2 / CARD-058 H-1: uses a real dial link before email if no menu is usable', () => {
        const phoneHref = 'tel:+543441234567';
        const action = resolvePriceCardAction({
            menuHref: 'bad menu',
            phoneHref,
            email: 'owner@example.com'
        });

        expect(action).toMatchObject({ kind: 'phone', href: phoneHref });
        expect('labelKey' in action && createTranslations('es').t(action.labelKey)).toBe('Llamar');
    });

    it('CARD-058 H-1: formats centavos in the title and preserves the per-person unit', () => {
        const price = buildExperienceContactPrice({
            priceFrom: 650_000,
            priceUnit: 'per_person',
            isPriceOnRequest: false
        });
        const display = getListingPriceCardDisplay({ price, locale: 'es' });

        expect(display.title.replace(/\s/g, '')).toBe('Desde$6.500');
        expect(display.unit).toBe('/persona');
        expect(display.note).toBeUndefined();
    });

    it.each([
        ['es', 'Escribir un email'],
        ['en', 'Send an email'],
        ['pt', 'Enviar um e-mail']
    ] as const)('CARD-061 H-1 / HOS-2964: an email-only unpriced experience is just the email button in %s', (locale, label) => {
        const price = buildExperienceContactPrice({
            priceFrom: 0,
            priceUnit: null,
            isPriceOnRequest: false
        });
        const action = resolvePriceCardAction({ phoneHref: 'tel:12', email: 'kayak@example.com' });
        const view = resolvePriceCardView({ price, locale, actionKind: action.kind });

        expect(action).toMatchObject({ kind: 'email', href: 'mailto:kayak@example.com' });
        expect('labelKey' in action && createTranslations(locale).t(action.labelKey)).toBe(label);
        expect(view).toEqual({ title: null });
    });

    it('does not offer a CTA if no channel or inquiry flow is usable', () => {
        const input = {
            menuHref: 'bad menu',
            phoneHref: 'tel:12',
            email: 'nobody@example.com?bcc=x'
        };
        const action = resolvePriceCardAction(input);

        expect(action).toEqual({ kind: 'none' });
    });

    it.each([
        ['accommodation/PricingSidebar.astro', 'hasListingPrice({ price: contactPrice })'],
        ['accommodation/MobileBookingSummary.astro', 'hasListingPrice({ price })'],
        ['experience/ExperienceSummary.astro', 'hasListingPrice({ price })'],
        ['venue/VenueSummary.astro', 'hasPrice: Boolean(priceRangeLabel)']
    ])('HOS-2964: %s derives hasPrice from the shared price source (Astro cannot be rendered in vitest)', (file, expression) => {
        const source = readFileSync(resolve(__dirname, `../../../src/components/${file}`), 'utf8');

        expect(source).toContain(expression);
        expect(source).toContain('resolvePriceCardAction({');
    });
});

describe('price card without a price on experiences (P-028)', () => {
    const onRequest = { amount: null, currency: null, unitLabelKey: null, onRequest: true };

    it.each([
        'phone',
        'email',
        'inquire'
    ])('says «Precio a consultar» above the %s button', (kind) => {
        const view = resolvePriceCardView({
            price: onRequest,
            locale: 'es',
            actionKind: kind,
            showOnRequest: true
        });
        expect(view.title).toBe('Precio a consultar');
    });
});
