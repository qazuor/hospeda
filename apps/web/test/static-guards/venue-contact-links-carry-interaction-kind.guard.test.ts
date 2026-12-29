/**
 * @file venue-contact-links-carry-interaction-kind.guard.test.ts
 * @description Static guard for HOS-2768: every contact link a venue page can
 * render names its `data-interaction-kind`.
 *
 * The owner panel counts taps through `ListingInteractionTracker`, which listens
 * only to `[data-interaction-kind]`. A link without the attribute is silently
 * not counted: the price card's «Llamar» went unnoticed until a prod smoke
 * counted two `PHONE_CLICK` rows for three taps. So an `<a>` tag that is a
 * contact link (it carries `data-contact-channel`, or its source names a
 * `tel:`, `mailto:` or WhatsApp URL) must also carry `interaction-kind` in the
 * same tag (`data-interaction-kind` or a spread `'interaction-kind'` data
 * attribute). The value may be `undefined` where a channel is not counted:
 * Astro and React drop the attribute then, and the decision stays visible.
 *
 * ## What this guard does NOT see
 *
 * - Links drawn by a component (`GradientButton`, `IconButton`, `WhatsAppCTA`):
 *   they are not `<a>` tags in these files. `ListingContactBlock`,
 *   `ListingSocialLinks` and `VenueWhatsAppButton` pass the kind as props there.
 * - Whether the VALUE is right, or whether the channel is counted at all on a
 *   given page. Since HOS-2187 the accommodation and experience pages mount the
 *   same tracker (`ListingInteractionTracker`), so the shared contact components
 *   and the accommodation/experience contact surfaces are scanned too.
 * - Contact URLs built outside the tag (a variable holding `tel:…`) when the
 *   tag also lacks `data-contact-channel`.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB_ROOT = resolve(__dirname, '../..');

/** What a venue page renders contact links from. */
const SCANNED = [
    'src/components/listing/contact',
    'src/components/venue',
    'src/pages/[lang]/comer-y-salir/[slug].astro',
    // HOS-2187: the accommodation and experience pages count phone, website and
    // WhatsApp taps through the same tracker, so the same rule holds for them.
    'src/components/accommodation/ContactHostShell.astro',
    'src/components/accommodation/WhatsAppContact.client.tsx',
    'src/components/experience'
] as const;

/**
 * Contact links that are deliberately not counted, by file and line content.
 * Each needs a reason; there is no interaction kind for opening the menu.
 */
const EXEMPT: readonly { readonly file: string; readonly marker: string; readonly why: string }[] =
    [
        {
            file: 'src/components/listing/contact/ListingActionBarButtons.tsx',
            marker: 'data-contact-channel="menu"',
            why: 'Opens the venue menu; EntityInteractionKindEnum has no menu kind.'
        },
        {
            file: 'src/components/venue/VenueSummary.astro',
            marker: 'data-contact-channel="menu"',
            why: 'The external menu link; EntityInteractionKindEnum has no menu kind.'
        },
        {
            file: 'src/components/accommodation/ContactHostShell.astro',
            marker: 'href={`mailto:${contactInfo.email}`}',
            why: 'Email is not a counted channel: EntityInteractionKindEnum has no email kind.'
        },
        {
            file: 'src/components/listing/contact/ListingContactActions.tsx',
            marker: 'data-contact-channel={primaryLink.channel}',
            why: "primaryLink.channel is typed 'menu' only; no menu interaction kind exists."
        },
        {
            file: 'src/components/experience/ExperienceReservationsPanel.client.tsx',
            marker: 'href={`tel:${item.contactPhone}`}',
            why: 'The owner calling a traveller from Mi cuenta, not a visitor contacting a listing.'
        }
    ];

/** An opening `<a …>` tag; `=>` inside an attribute (an arrow handler) is not its end. */
const ANCHOR_TAG = /<a\b(?:=>|[^>])*>/g;
/** What makes a tag a contact link. */
const CONTACT_LINK = /data-contact-channel|tel:|mailto:|wa\.me|api\.whatsapp\.com/;
/** What counts as naming the interaction kind. */
const NAMES_KIND = /interaction-kind/;

/** One contact link that names no interaction kind. */
interface Miss {
    readonly file: string;
    readonly line: number;
    readonly tag: string;
}

/** Finds the contact links of a source that name no interaction kind. */
function findUncountedContactLinks({
    file,
    source
}: {
    readonly file: string;
    readonly source: string;
}): readonly Miss[] {
    const misses: Miss[] = [];
    for (const match of source.matchAll(ANCHOR_TAG)) {
        const tag = match[0];
        if (!CONTACT_LINK.test(tag) || NAMES_KIND.test(tag)) continue;
        if (EXEMPT.some((entry) => entry.file === file && tag.includes(entry.marker))) continue;
        misses.push({
            file,
            line: source.slice(0, match.index).split('\n').length,
            tag: tag.replace(/\s+/g, ' ').slice(0, 120)
        });
    }
    return misses;
}

function scannedFiles(): readonly string[] {
    const files: string[] = [];
    const walk = (path: string): void => {
        if (statSync(path).isDirectory()) {
            for (const entry of readdirSync(path)) walk(join(path, entry));
        } else if (/\.(astro|tsx)$/.test(path) && !/\.test\./.test(path)) {
            files.push(relative(WEB_ROOT, path).split(sep).join('/'));
        }
    };
    for (const root of SCANNED) walk(resolve(WEB_ROOT, root));
    return files;
}

describe('venue contact links carry an interaction kind (HOS-2768)', () => {
    it('finds no uncounted contact link on what a venue page renders', () => {
        // Act
        const misses = scannedFiles().flatMap((file) =>
            findUncountedContactLinks({
                file,
                source: readFileSync(resolve(WEB_ROOT, file), 'utf8')
            })
        );

        // Assert
        expect(misses).toEqual([]);
    });

    it('scans a non-empty set that includes the price card', () => {
        const files = scannedFiles();
        expect(files.length).toBeGreaterThan(10);
        expect(files).toContain('src/components/listing/contact/ListingPriceCard.astro');
    });

    it('keeps every exemption pointing at a link that still exists', () => {
        for (const entry of EXEMPT) {
            expect(readFileSync(resolve(WEB_ROOT, entry.file), 'utf8')).toContain(entry.marker);
        }
    });
});

describe('the scanner itself (non-vacuity)', () => {
    const file = 'src/components/venue/Synthetic.astro';

    it('flags a phone link with no interaction kind, as the price card was', () => {
        const source = '<a href={direct.href} data-contact-channel={direct.kind}>Llamar</a>';
        expect(findUncountedContactLinks({ file, source })).toHaveLength(1);
    });

    it('flags literal tel:, mailto: and WhatsApp URLs', () => {
        for (const href of ['tel:+54344', 'mailto:a@b.c', 'https://wa.me/54344']) {
            const source = `<a href="${href}">x</a>`;
            expect(findUncountedContactLinks({ file, source })).toHaveLength(1);
        }
    });

    it('accepts a link that names its kind, even across an arrow handler', () => {
        const source =
            '<a href={x} onClick={(e) => go(e)} data-contact-channel="phone" data-interaction-kind="PHONE_CLICK">x</a>';
        expect(findUncountedContactLinks({ file, source })).toEqual([]);
    });

    it('ignores a link that is not a contact link', () => {
        expect(findUncountedContactLinks({ file, source: '<a href="/es/">Inicio</a>' })).toEqual(
            []
        );
    });
});
