/**
 * @file experience-contact-block.test.ts
 * @description HOS-815 — an experience listing cannot be published without a
 * phone or an email, so the public page must actually show one.
 *
 * Before this, `ExperiencePublicSchema` omitted `contactInfo` entirely, so the
 * only contact affordance on the page was the site-wide WhatsApp button —
 * which points at Hospeda's number, not the provider's. The datum was demanded
 * at publication time and then withheld from the person it was demanded for.
 *
 * ## What this suite proves, and how
 *
 * Vitest cannot render `.astro` in this repo (documented in
 * `test/components/account/PartnerMentionsSection.test.ts`), so:
 *
 * - The FIELD SELECTION — which contact keys become public and which are
 *   stripped — is asserted BEHAVIORALLY against the real Zod schema. That is
 *   the layer that actually enforces it (`stripWithSchema` strips unknown keys
 *   before the payload leaves the API), so these tests execute the control
 *   rather than describing it.
 * - The transform is asserted behaviorally too.
 * - The component/page WIRING is asserted with static guards, that being the
 *   only layer a source test can reach.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ExperiencePublicSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { toExperienceDetailPageProps } from '@/lib/api/transforms';
import { EXPERIENCE_CONTACT_ANCHOR_ID, hasPublicContactChannel } from '@/lib/experience-contact';
import { buildExperienceContactBlock } from '@/lib/listing-contact/listing-contact-block';

/**
 * HOS-2579 §6.4: the experience block is the shared `ListingContactBlock`, fed
 * by `buildExperienceContactBlock`. The builder module is what decides the
 * channels, so the wiring assertions read it and call it.
 */
const COMPONENT_SRC = readFileSync(
    resolve(__dirname, '../../src/lib/listing-contact/listing-contact-block.ts'),
    'utf8'
);

const PAGE_SRC = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/experiencias/[slug].astro'),
    'utf8'
);

/** Strips comments so wiring assertions read CODE, not the prose about it. */
function stripComments(source: string): string {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/^\s*\/\/.*$/gm, '');
}

const COMPONENT_CODE = stripComments(COMPONENT_SRC);
const PAGE_CODE = stripComments(PAGE_SRC);

/**
 * Parses through the public schema's `contactInfo` field.
 *
 * Reads the shape lazily and asserts the field EXISTS first. Without that, an
 * edit that drops `contactInfo` from the public schema (i.e. reintroduces the
 * HOS-815 bug) makes this module throw at COLLECTION time, and vitest reports
 * "no tests" — technically red, but a signal that reads like a broken file
 * rather than a broken contract.
 */
function parsePublicContactInfo(row: unknown): Record<string, unknown> | null | undefined {
    const field = ExperiencePublicSchema.shape.contactInfo;
    expect(
        field,
        'ExperiencePublicSchema must declare `contactInfo` — an experience cannot be published without a phone or an email, so the public page has to be able to show one (HOS-815)'
    ).toBeDefined();
    return field.parse(row) as Record<string, unknown> | null | undefined;
}

/** A row carrying every key `contact_info` can hold. */
const FULL_CONTACT_ROW = {
    personalEmail: 'leandro.personal@gmail.com',
    workEmail: 'contacto@kayakaventura.com.ar',
    homePhone: '+54 3442 111111',
    workPhone: '+54 3442 222222',
    mobilePhone: '+54 3447 412233',
    whatsapp: '+54 9 3447 412233',
    website: 'https://kayakaventura.com.ar',
    preferredEmail: 'WORK',
    preferredPhone: 'MOBILE'
};

// ============================================================================
// 1. THE FIX — the required datum now reaches the public payload
// ============================================================================

describe('HOS-815 — the public experience payload publishes a contact channel', () => {
    it('keeps the business email, phones and website', () => {
        const parsed = parsePublicContactInfo(FULL_CONTACT_ROW);

        expect(parsed).toMatchObject({
            workEmail: 'contacto@kayakaventura.com.ar',
            workPhone: '+54 3442 222222',
            mobilePhone: '+54 3447 412233',
            website: 'https://kayakaventura.com.ar'
        });
    });

    it('publishes the exact pair from the issue report', () => {
        const parsed = parsePublicContactInfo({
            workEmail: 'contacto@kayakaventura.com.ar',
            mobilePhone: '+54 3447 412233'
        });

        expect(parsed?.workEmail).toBe('contacto@kayakaventura.com.ar');
        expect(parsed?.mobilePhone).toBe('+54 3447 412233');
    });

    it('tolerates a legacy phone format the strict WRITE regex would reject', () => {
        // HOS-190 read-superset-of-write: a stored `0223-155-1234` must not 500
        // the public page.
        expect(() => parsePublicContactInfo({ workPhone: '0223-155-1234' })).not.toThrow();
    });

    it('accepts a null / absent contactInfo without throwing', () => {
        expect(() => parsePublicContactInfo(null)).not.toThrow();
        expect(() => parsePublicContactInfo(undefined)).not.toThrow();
    });

    it('declares contactInfo on the public schema at all', () => {
        expect(ExperiencePublicSchema.shape.contactInfo).toBeDefined();
    });
});

// ============================================================================
// 2. THE NARROWING — non-published fields must never reach an anonymous visitor
// ============================================================================

describe('HOS-815 privacy — the public payload strips the non-published keys', () => {
    const parsed = () => parsePublicContactInfo(FULL_CONTACT_ROW);

    it('never publishes personalEmail', () => {
        expect(parsed()).not.toHaveProperty('personalEmail');
    });

    it('never publishes homePhone', () => {
        expect(parsed()).not.toHaveProperty('homePhone');
    });

    it('never publishes whatsapp — it stays gated by the VIEWER plan (HOS-19)', () => {
        // This response is shared-cached with no auth in the cache key, so
        // emitting the gated number here would serve it to everyone.
        expect(parsed()).not.toHaveProperty('whatsapp');
    });

    it('never publishes the internal routing preferences', () => {
        const value = parsed();
        expect(value).not.toHaveProperty('preferredEmail');
        expect(value).not.toHaveProperty('preferredPhone');
    });

    it('publishes exactly four keys and no more', () => {
        // Fail-closed: a new key added to `contact_info` is NOT published until
        // someone deliberately adds it to the public schema, and this count is
        // what makes that a decision instead of an accident.
        expect(Object.keys(parsed() ?? {}).sort()).toEqual([
            'mobilePhone',
            'website',
            'workEmail',
            'workPhone'
        ]);
    });

    it('strips an unknown key an imported row might carry', () => {
        const withJunk = parsePublicContactInfo({
            workEmail: 'a@b.com',
            secretInternalNote: 'do not publish'
        });

        expect(withJunk).not.toHaveProperty('secretInternalNote');
    });
});

// ============================================================================
// 3. WIRING
// ============================================================================

describe('HOS-815 wiring — the page renders the contact block', () => {
    it('builds the shared block from the transformed contactInfo and renders it', () => {
        expect(PAGE_CODE).toMatch(
            /buildExperienceContactBlock\(\{[\s\S]*?contactInfo: experience\.contactInfo/
        );
        expect(PAGE_CODE).toContain('<ExperienceContactSection');
        expect(PAGE_CODE).toContain('contactBlock={contactBlock}');
    });
});

describe('HOS-815 wiring — the builder follows the site conventions', () => {
    const build = (contactInfo: Parameters<typeof buildExperienceContactBlock>[0]['contactInfo']) =>
        buildExperienceContactBlock({
            listingId: 'exp-1',
            contactInfo,
            socialNetworks: null,
            locale: 'es'
        });

    it('renders a tel: link without separators and a mailto: link, label formatted for reading', () => {
        const block = build({ mobilePhone: '+54 3447 412233', workEmail: 'hola@kayak.ar' });
        expect(block?.channels).toEqual([
            expect.objectContaining({
                kind: 'phone',
                href: 'tel:+543447412233',
                label: '+54 3447 41-2233'
            }),
            expect.objectContaining({ kind: 'email', href: 'mailto:hola@kayak.ar' })
        ]);
    });

    it('routes the provider website through the safe-URL allow-list', () => {
        expect(
            build({ website: 'javascript:alert(1)', workEmail: 'a@b.ar' })?.channels
        ).toHaveLength(1);
        expect(build({ website: 'https://kayak.ar' })?.channels[0]).toMatchObject({
            kind: 'website',
            href: 'https://kayak.ar',
            label: 'kayak.ar'
        });
    });

    it('marks the outbound site link noopener noreferrer, not sponsored', () => {
        // target/rel live in the shared component, which only gives them to the website kind.
        const shared = readFileSync(
            resolve(__dirname, '../../src/components/listing/contact/ListingContactBlock.astro'),
            'utf8'
        );
        expect(shared).toContain("target: '_blank', rel: 'noopener noreferrer'");
        expect(COMPONENT_CODE).not.toContain('sponsored');
    });

    it('never renders the private contact fields even if a payload carried them', () => {
        expect(COMPONENT_CODE).not.toContain('personalEmail');
        expect(COMPONENT_CODE).not.toContain('homePhone');
    });

    it('does not invent a WhatsApp deep link from the mobile number', () => {
        // Deliberate: the repo keeps WhatsApp a separate, entitlement-gated
        // channel. Deriving one from a mobile line would invent a channel the
        // provider never opted into.
        expect(COMPONENT_CODE).not.toContain('wa.me');
        expect(COMPONENT_CODE).not.toContain('buildWhatsAppLink');
    });

    it('renders nothing when there is no publishable channel nor social profile', () => {
        // The three seeded experience listings have an empty `contact_info`;
        // an empty contact card would be worse than none.
        expect(build(null)).toBeNull();
        expect(build({ workPhone: '   ', website: 'javascript:alert(1)' })).toBeNull();
    });

    it('exists whenever the private-groups CTA anchors into it (HOS-1056)', () => {
        // The CTA's link decision is `hasPublicContactChannel`; the block must
        // exist in every one of those cases, or the anchor points at nothing.
        for (const contactInfo of [
            { workPhone: '+543442452345' },
            { mobilePhone: '+5493442452345' },
            { workEmail: 'a@b.ar' },
            { website: 'https://kayak.ar' }
        ]) {
            expect(hasPublicContactChannel({ contactInfo })).toBe(true);
            expect(build(contactInfo)?.id).toBe(EXPERIENCE_CONTACT_ANCHOR_ID);
        }
    });
});

// ============================================================================
// 4. HOS-363 — the WhatsApp CTA that could never render is gone
// ============================================================================

/**
 * `ExperienceContactCTA.astro` early-returned on `!contactInfo?.whatsapp`, and
 * the public payload never carries `whatsapp` — that number is gated by the
 * VIEWER's plan on a separate protected endpoint (HOS-19) and this response is
 * shared-cached with no auth in the cache key. So the block never rendered in
 * production while looking, in the source, like a working contact affordance.
 *
 * It was deleted rather than wired up: exposing the number here would serve a
 * gated value to everyone. What replaces it is HOS-924 — a listing can no
 * longer publish on a channel this page does not show, so the contact block
 * below is now guaranteed to have something to render.
 */
describe('HOS-363 — the dormant WhatsApp CTA no longer exists', () => {
    it('is not imported or rendered by the detail page', () => {
        expect(PAGE_CODE).not.toContain('ExperienceContactCTA');
    });

    it('leaves the page with no wa.me affordance of its own', () => {
        // The site-wide WhatsApp button (Hospeda's own number) lives in the
        // layout, not here. Nothing on this page builds a provider link.
        expect(PAGE_CODE).not.toContain('buildWhatsAppLink');
    });

    it('drops whatsapp from the transformed detail payload', () => {
        // Behavioural, not a source read: even if a payload DID carry the key
        // (an admin-tier response reused by mistake, say), the web transform
        // must not carry it into a component's props.
        const detail = toExperienceDetailPageProps({
            item: {
                id: '4d2b0b1a-0000-4000-a000-000000000001',
                slug: 'kayak-al-atardecer',
                name: 'Kayak al atardecer',
                contactInfo: {
                    whatsapp: '+54 9 3447 412233',
                    mobilePhone: '+54 3447 412233'
                }
            },
            locale: 'es'
        });

        expect(detail.contactInfo).not.toHaveProperty('whatsapp');
        expect(detail.contactInfo?.mobilePhone).toBe('+54 3447 412233');
    });

    it('returns null when the only channel carried was the unpublished one', () => {
        // A whatsapp-only payload now normalizes to "no contact at all", which
        // is what makes HOS-924's publish gate the thing that prevents it.
        const detail = toExperienceDetailPageProps({
            item: {
                id: '4d2b0b1a-0000-4000-a000-000000000002',
                slug: 'kayak-solo-whatsapp',
                name: 'Kayak solo WhatsApp',
                contactInfo: { whatsapp: '+54 9 3447 412233' }
            },
            locale: 'es'
        });

        expect(detail.contactInfo).toBeNull();
    });
});

describe('the experience block looks like the accommodation block (HOS-2520 item 19)', () => {
    it('uses the same card shell as accommodation', () => {
        const experience = buildExperienceContactBlock({
            listingId: 'exp-1',
            contactInfo: { workEmail: 'a@b.ar' },
            socialNetworks: null,
            locale: 'es'
        });
        expect(experience?.shell).toBe('card');
        expect(experience?.channels[0]?.srHint.startsWith(', ')).toBe(true);
        expect(experience?.trackingData).toEqual({
            'listing-id': 'exp-1',
            vertical: 'experience',
            'contact-origin': 'contact_block'
        });
    });

    it('carries the social profiles that used to be emoji pills in ExperienceInfo (HOS-2579)', () => {
        const experience = buildExperienceContactBlock({
            listingId: 'exp-1',
            contactInfo: null,
            socialNetworks: {
                instagram: 'https://instagram.com/kayak',
                whatsapp: '+5493442452345',
                twitter: 'javascript:alert(1)'
            },
            locale: 'es'
        });
        expect(experience?.socialLinks.map((link) => link.href)).toEqual([
            'https://instagram.com/kayak'
        ]);
    });
});
