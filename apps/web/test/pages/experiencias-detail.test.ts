/**
 * @file experiencias-detail.test.ts
 * @description Source-read tests for the experience detail page (SPEC-240 T-030).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/experiencias/[slug].astro'),
    'utf8'
);

describe('experiencias/[slug].astro', () => {
    describe('locale', () => {
        it('reads locale from Astro.locals.locale, not Astro.params.lang', () => {
            expect(src).toContain('Astro.locals.locale');
            expect(src).not.toContain('Astro.params.lang');
        });
    });

    describe('rendering strategy', () => {
        it('sets prerender = false (SSR on-demand)', () => {
            expect(src).toContain('prerender = false');
        });
    });

    describe('API calls', () => {
        it('fetches the listing via experiencesApi.getBySlug', () => {
            expect(src).toContain('experiencesApi.getBySlug');
        });

        it('fetches reviews + faqs in parallel through fetchExperienceSecondaryData', () => {
            // Promise.allSettled and both calls are unit-tested in
            // test/lib/experience/experience-secondary-data.test.ts.
            expect(src).toContain('fetchExperienceSecondaryData');
        });
    });

    describe('transform', () => {
        it('transforms raw API response via toExperienceDetailPageProps', () => {
            expect(src).toContain('toExperienceDetailPageProps');
        });
    });

    describe('404 handling', () => {
        it('returns 404 when slug is missing', () => {
            expect(src).toContain('if (!slug)');
            expect(src).toContain('return new Response(null, { status: 404 })');
        });

        it('returns 404 when API call fails (result.ok is false)', () => {
            expect(src).toContain('if (!result.ok)');
        });

        it('propagates 410 (GONE) for soft-deleted entities, 404 otherwise (HOS-117 T-022)', () => {
            // HOS-3080: the 410/404 decision lives in `respondToMissingDetail`
            // (test/lib/seo/slug-redirect.test.ts); the page hands it the status.
            expect(src).toContain('if (!result.ok) return respondToMissingDetail({');
            expect(src).toContain('status: result.error.status,');
        });

        it('reads no old publication column: a non-PUBLISHED listing 404s through the public read (HOS-1641)', () => {
            // The public read answers only PUBLISHED (AC:V5:5); every other state
            // is the same 404 as an unknown slug, already returned by `!result.ok`.
            expect(src).not.toMatch(/raw\.(visibility|lifecycleState|moderationState)/);
            expect(src).toContain('if (!result.ok)');
        });
    });

    describe('detail blocks', () => {
        it('renders the shared ListingHeader (HOS-2579)', () => {
            expect(src).toContain('<ListingHeader {...headerProps} />');
            expect(src).not.toContain('ExperienceHero');
        });

        it('renders the halves of the retired ExperienceInfo in their own slots (HOS-2579)', () => {
            expect(src).not.toContain('<ExperienceInfo');
            expect(src).not.toContain('ExperienceInfo.astro');
            expect(src).toMatch(
                /\{hasDescriptionSection && \(\s*<ListingDetailSlot name="description"[^>]*>\s*<ListingAboutHeading[^>]*\/>\s*<ExperienceDescription/
            );
            expect(src).toMatch(
                /<ListingDetailSlot name="hours">\s*<OpeningHoursSection openingHours=\{openingHours\}/
            );
        });

        it('opens slot 11 with one <h2> «Antes de ir» above the <h3> lists (HOS-2579 §6.8)', () => {
            expect(src).toMatch(
                /<ListingDetailSlot name="policies">\s*\{hasBeforeYouGo && \(\s*<h2 class="exp-detail__policies-title">\s*\{t\('experience\.detail\.policies\.title'/
            );
        });

        it('mounts the section tabs for the experience, with its price (AC-7)', () => {
            expect(src).toMatch(
                /<ListingSectionTabs[\s\S]*?vertical="experience"[\s\S]*?price=\{contactPrice\}/
            );
            expect(src).toContain('hasContactAction={hasContactAction && !preview}');
            expect(src).toContain('contact: contactBlock !== null');
            expect(src).toContain('hours: openingHours !== null');
        });

        it('renders the shared ListingContactBlock with the provider channels (HOS-2579)', () => {
            expect(src).toContain('buildExperienceContactBlock({');
            expect(src).toContain('<ExperienceContactSection');
            expect(src).toContain('contactBlock={contactBlock}');
        });

        it('no longer renders the dormant WhatsApp CTA (HOS-363)', () => {
            // It read `contactInfo.whatsapp`, which the public payload never
            // carries, so it never rendered. What remains is the shared
            // `ListingContactBlock`, and HOS-924 made one of the channels it
            // shows a publish requirement.
            expect(src).not.toContain('ExperienceContactCTA');
        });

        it('renders ExperienceReviews as an interactive island', () => {
            expect(src).toContain('ExperienceReviews');
            expect(src).toContain('client:visible');
        });

        it('renders ExperienceFaqs as a static SSR accordion', () => {
            expect(src).toContain('ExperienceFaqs');
        });

        it('renders ImageGallery for the photo gallery', () => {
            expect(src).toContain('ImageGallery');
        });

        // HOS-1048. A SOURCE read, so it proves only that the page IMPORTS the
        // component and hands it the right prop — it cannot tell a rendered
        // block from a declared one (Vitest does not render `.astro` here).
        // Whether anything appears is decided by the VALUE of that prop, and
        // that is covered where it executes: the null-collapsing in
        // `test/lib/api/transform-experience-meeting-point.test.ts`, and whether
        // the field survives the projection at all in the full public-tier parse
        // under `packages/schemas`.
        it('wires the shared LocationSection to the meeting point builder (HOS-2579)', () => {
            expect(src).toContain('buildExperienceLocation({ experience, locale })');
            expect(src).toMatch(
                /\{\(locationSection \|\| nearbyPois\.length > 0\) && \(\s*<ListingDetailSlot name="location">\s*\{locationSection && <LocationSection \{\.\.\.locationSection\} \/>\}\s*<WhatsNearbySection pointsOfInterest=\{nearbyPois\}/
            );
        });

        // HOS-898 / HOS-1046 / HOS-1047 / HOS-1056. SOURCE reads, with the same
        // limit as the meeting-point one above: they prove the page IMPORTS each
        // component and hands it the right prop, never that a block appears.
        // What appears is decided by the VALUE of the prop, covered in
        // `test/lib/api/transform-experience-practical-info.test.ts`, and by
        // whether the field survives the tier projection at all, covered by the
        // full public parse under `packages/schemas`.
        it('wires the two HOS-1046 checklists to the transformed lists', () => {
            expect(src).toContain('ExperiencePreparation');
            expect(src).toContain('whatToBring={experience.whatToBring}');
            expect(src).toContain('requirements={experience.requirements}');
        });

        it('wires the cancellation policy from policies (HOS-1047 → HOS-2060)', () => {
            expect(src).toContain('ExperienceCancellationPolicy');
            expect(src).toContain('cancellation={experience.policies.cancellation}');
        });

        it('wires the private-groups block with the contact-block guard (HOS-1056)', () => {
            // `hasContactBlock` is the load-bearing prop: the CTA anchors into
            // the shared `ListingContactBlock`, which self-hides when the listing
            // publishes no usable channel. Passing the flag is what lets the CTA
            // degrade to plain text instead of linking to an element that is not
            // on the page — the HOS-363 failure mode, silent by construction.
            expect(src).toContain('ExperiencePrivateGroups');
            expect(src).toContain('privateGroups={experience.policies.privateGroups}');
            expect(src).toContain(
                'hasContactBlock={hasContactBlock || experienceWhatsApp !== null}'
            );
            expect(src).toContain('hasPublicContactChannel');
        });

        it('never gates the practical fields on an entitlement', () => {
            // Owner decision (2026-09-01): all four ship from the basic tier.
            // The HOS-974 audit found three entitlements granted and demanded by
            // no route; a key per ficha field manufactures exactly that. This
            // page carries no entitlement machinery at all, and must not start.
            expect(src).not.toContain('EntitlementKey');
            expect(src).not.toContain('loadEntitlements');
        });

        it('hands the map and the directions to the location builder (HOS-1049)', () => {
            // HOS-1048 asserted the opposite here — no map, no coordinates on
            // this page — because the paid half did not exist yet. It does now,
            // and the page's job is to FORWARD it: the coordinates, the
            // instructions, and the flag that says whether either may be drawn.
            //
            // Dropping any one of the four is silent. A page that forgets
            // `meetingPointDirectionsEnabled` renders a component whose gate
            // reads `undefined` and shows nothing, on every listing, for every
            // tier — a paid feature that ships and never appears.
            // HOS-2579: the page hands the whole experience to
            // `buildExperienceLocation`, which reads the four fields (its unit
            // test covers each gate); here the builder must name all four.
            const builder = readFileSync(
                resolve(__dirname, '../../src/lib/listing-location/build-location-section.ts'),
                'utf8'
            );
            for (const field of [
                'experience.meetingPointLat',
                'experience.meetingPointLong',
                'experience.meetingPointDirections',
                'experience.meetingPointDirectionsEnabled === true'
            ]) {
                expect(builder).toContain(field);
            }
        });

        it('still runs no entitlement machinery of its own (HOS-1049)', () => {
            // The gate is resolved by the API and arrives as a boolean. This
            // page must not grow a second, local answer to the same question —
            // two gates that can disagree are worse than one that can be wrong.
            // The `EntitlementKey`/`loadEntitlements` assertion above covers the
            // mechanism; this pins the reason it still holds after HOS-1049.
            expect(src).not.toContain('resolveOwnerGrants');
            expect(src).not.toContain('manage_experience_directions');
        });
    });

    describe('gallery images', () => {
        it('extracts gallery from media.gallery on the raw API response', () => {
            expect(src).toContain('media');
            expect(src).toContain('gallery');
        });
    });

    describe('reviews island props', () => {
        it('passes experienceId to ExperienceReviews', () => {
            expect(src).toContain('experienceId={experience.id}');
        });

        it('passes initialReviews to ExperienceReviews', () => {
            expect(src).toContain('initialReviews={reviews}');
        });

        it('passes nothing about the visitor to ExperienceReviews (HOS-369 WB0-5)', () => {
            // The island resolves the session client-side (WB0-4). Computing it
            // here would make this page per-visitor, and therefore uncacheable.
            expect(src).not.toContain('isAuthenticated={isAuthenticated}');
            expect(src).not.toContain('Astro.locals.user');
        });
    });

    describe('FAQs', () => {
        it('prefers inline entity FAQs over standalone endpoint', () => {
            // The precedence itself is unit-tested in test/lib/experience/experience-faqs.test.ts.
            expect(src).toContain('inlineFaqs: experience.faqs');
        });
    });

    describe('layout', () => {
        it('uses DetailLayout', () => {
            expect(src).toContain('DetailLayout');
        });

        it('uses Breadcrumbs with experiencias link', () => {
            expect(src).toContain('Breadcrumbs');
            expect(src).toContain('experiencias/');
        });
    });

    describe('SEO', () => {
        it('builds canonical path with experiencias segment', () => {
            expect(src).toContain('buildUrl');
            expect(src).toContain('experiencias/');
        });

        it('falls back to experience.summary for SEO description', () => {
            expect(src).toContain('experience.summary');
        });
    });

    describe('view tracking (HOS-734)', () => {
        it('mounts EntityViewTracker with entityType EXPERIENCE, client:idle', () => {
            expect(src).toContain(
                "import { EntityViewTracker } from '@/components/analytics/EntityViewTracker.client';"
            );
            expect(src).toContain('<EntityViewTracker');
            expect(src).toContain('client:idle');
            expect(src).toContain('entityType="EXPERIENCE"');
            expect(src).toContain('entityId={experience.id}');
        });
    });
});
