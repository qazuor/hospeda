---
title: Review parity for venues and experiences — required per-dimension ratings, computed averages
linear: HOS-3255
statusSource: linear
created: 2026-12-26
type: feature
areas:
  - db
  - api
  - web
  - admin
smokeGates:
  - status-needs-smoke-staging
---

# Review parity for venues and experiences

## 1. Summary

Venue ("comer y salir") and experience reviews work like accommodation reviews:
every applicable dimension is star-rated and required, the reviewer never picks
an overall score, the per-review and listing averages are computed from the
dimensions, and the listing page shows the per-dimension breakdown. This also
fixes the 500 that blocks every experience review sent from the web.

## 2. Problem

On staging (`493edda4bd`) no tourist can review an experience from the web. The
web form sends only `overallRating` and `content`, the create schema marks
`rating` optional, and `experience_reviews.rating` is `NOT NULL`, so the API
answers `500 DATABASE_ERROR`.

Behind that bug the three verticals disagree:

| Vertical | `rating` column | Breakdown | Overall score | Listing average |
|---|---|---|---|---|
| Accommodation | `NOT NULL` | 6 required keys | none | from dimensions |
| Venue | nullable | optional | chosen by the client | mean of `overallRating` |
| Experience | `NOT NULL` | optional in schema, never sent by web | chosen by the client | `legacyNullAsZero`, ignores `overallRating` |

Experiences also reuse the venue dimensions (Food, Service, Ambiance, Value),
and their review form is an unstyled `<select>` and `<textarea>`.

## 3. Goals

- G-1 A tourist can publish an experience review from the web.
- G-2 All applicable dimensions are required in venue and experience reviews.
- G-3 Every average is computed server-side from the dimensions.
- G-4 Venue dimensions follow the venue's business lines.
- G-5 Experiences have their own dimensions.
- G-6 Both listing pages show the per-dimension breakdown.
- G-7 The experience review form is a styled dialog, like the venue one.

## 4. Non-goals

- NG-1 Review moderation and the owner notice. Already at parity
  (`review-initial-moderation.ts`, HOS-3116).
- NG-2 Any change to accommodation, destination or host-trade reviews.
- NG-3 A tourist-facing flow to edit a submitted review.
- NG-4 Dropping the `overall_rating` column. The admin review list reads it.
- NG-5 Per-dimension values inside each public review card.
- NG-6 Weighting dimensions, or any change to search, sort or `minRating`
  filters.

## 5. Decisions

Owner decisions (issue comments, 2026-12-26):

- D-1 Venue and experience reviews work like accommodation reviews.
- D-2 Experience dimensions: Guide and attention, Organization, Safety, Value
  for money.
- D-3 Venue dimensions come from `venues.business_lines` (`food`, `nightlife`,
  or both), not from whether the venue loaded a menu. This replaces the
  `boundSection: 'menu'` rule.
- D-4 Venue sets, union without duplicates:

  | Dimension id | es label | `food` | `nightlife` |
  |---|---|---|---|
  | `food` | Comida | yes | |
  | `drinks` | Tragos y bebidas | | yes |
  | `music` | Música y propuesta | | yes |
  | `service` | Servicio | yes | yes |
  | `ambiance` | Ambiente | yes | yes |
  | `value` | Relación precio-calidad | yes | yes |

  A `food` venue has 4, a `nightlife` venue 5, a venue with both 6. The row
  order above is the display order.

Agent decisions:

- D-5 A listing's average is the mean of its per-review averages. This stays
  correct when a venue changes business lines and reviews carry different
  dimension sets.
- D-6 The breakdown of one dimension is the mean over the approved reviews that
  rated it, with its vote count.
- D-7 A venue that changes lines keeps its existing reviews untouched. Their
  dimensions still appear in the breakdown, including ones the current lines no
  longer offer. So the current "hide aggregates of an absent section" projection
  is removed.
- D-8 Staging venue reviews without a breakdown are backfilled by copying
  `overall_rating` into every dimension of the venue's lines.

## 6. User stories

- US-1 As a tourist, I rate each aspect of an experience and my review is
  published.
- US-2 As a tourist, I am only asked about aspects that apply to the venue, so a
  bar without food is not rated on food.
- US-3 As a visitor, I see how a venue or experience scores on each aspect.
- US-4 As an owner, my listing's score reflects the aspects reviewers rated.
- US-5 As a moderator, I see the per-dimension ratings of a venue or experience
  review.

## 7. Acceptance criteria

### Form

- AC-1 Given a signed-in tourist on an experience page, when they open the review
  CTA, then a modal dialog opens with a heading, the experience name, star rows
  for exactly Guide and attention, Organization, Safety and Value for money, and
  optional title and comment fields.
- AC-2 Given a venue with lines `['food']`, when the dialog opens, then it shows
  exactly Food, Service, Ambiance, Value for money.
- AC-3 Given a venue with lines `['nightlife']`, when the dialog opens, then it
  shows exactly Drinks, Music and programme, Service, Ambiance, Value for money.
- AC-4 Given a venue with both lines, when the dialog opens, then it shows the 6
  dimensions of D-4 once each, in that order.
- AC-5 Given a venue without a menu but with line `food`, when the dialog opens,
  then Food is shown.
- AC-6 Given either dialog, then there is no overall score input.
- AC-7 Given at least one dimension without stars, when the tourist looks at the
  submit button, then it is disabled and the form states that every aspect is
  required.
- AC-8 Given either dialog, when operated with the keyboard only, then every star
  row can be set, ESC closes it and focus returns to the CTA.

### API

- AC-9 Given a complete breakdown, when `POST
  /api/v1/protected/experiences/:id/reviews` is called, then it answers 201, the
  review is `APPROVED` unless the content filter holds it, and it shows on the
  listing page.
- AC-10 Given a body without `rating`, when posted to either vertical, then the
  API answers 400 `VALIDATION_ERROR`, never 500, and no row is written.
- AC-11 Given a breakdown missing one applicable dimension, then the API answers
  400 `VALIDATION_ERROR` with reason `DIMENSION_REQUIRED` naming
  `rating.<id>`.
- AC-12 Given a dimension that does not apply to the listing (for example
  `music` on a `food`-only venue), then the API answers 400 with reason
  `DIMENSION_NOT_APPLICABLE` naming `rating.<id>`.
- AC-13 Given an unknown key, or a value that is not an integer from 1 to 5, then
  the API answers 400.
- AC-14 Given a body carrying `overallRating` or `averageRating`, then the sent
  value has no effect on the stored review.
- AC-15 Given ratings 5, 4, 4, 4, then the stored `average_rating` and
  `overall_rating` are both 4.25.
- AC-16 Given an existing review, when its `rating` is updated, then the same
  completeness rules apply and both the review average and the listing
  aggregates are recomputed. An update without `rating` leaves them unchanged.

### Listing aggregates

- AC-17 Given approved reviews with averages 4.25 and 3.00, then the listing
  `averageRating` is 3.63 and `reviewsCount` is 2.
- AC-18 Given a `nightlife` review on a venue that also has older `food`-only
  reviews, then each dimension's average and count cover only the reviews that
  rated it.
- AC-19 Given a venue that drops a business line, then existing reviews keep
  their `rating` and their averages do not change.
- AC-20 Given a review that is rejected, deleted or restored, then the listing
  aggregates are recomputed. With no approved reviews left they are
  `reviewsCount = 0`, `averageRating = 0`, `rating = null`.

### Listing page, admin, notices

- AC-21 Given a venue or experience with approved reviews, then its page shows
  each rated dimension with its label, average (one decimal) and vote count.
- AC-22 Given no approved reviews, then no breakdown block is rendered and the
  `<h2>` of the reviews slot is still present.
- AC-23 Given a new review, then its public card shows the computed average.
- AC-24 Given the admin review page of a venue or an experience, then each review
  lists its rated dimensions with translated labels and the computed score.
- AC-25 Given es, en and pt, then every dimension label and validation message is
  translated, with no raw key on screen.
- AC-26 Given a normal review on an experience (transferred from HOS-3116 AC-1),
  then the owner receives the review notice once. A review held by the content
  filter stays `PENDING`, is not public and notifies nobody until approved.

## 8. Current baseline

Read from `origin/staging` at `f5a7901d57`.

- Catalog: `packages/schemas/src/catalog/review-dimensions.ts` (`REVIEW_RULES`,
  `dimensionAveraging: 'votedOnly' | 'legacyNullAsZero'`, `boundSection`,
  `reviewRatingSchemaFor`, `validateReviewDimensions`).
- Legacy shape: `packages/schemas/src/common/experience-rating.schema.ts`, used
  by the experience review and by `experience.schema.ts` for the listing
  `rating` (flat numbers). Venue listing `rating` is already
  `{ average, count }` per dimension.
- Review schemas:
  `packages/schemas/src/entities/{venue,experience}/subtypes/*.review.schema.ts`.
- Services: `venue.review.service.ts`, `experience.review.service.ts`,
  `listing/review-effective-rating.ts`, `listing/listing-review-rating.ts`,
  `listing/base-listing.service.ts` (`recomputeRating`).
- Neither review service recomputes the per-review average on update.
- API: `apps/api/src/routes/{venue,experience}/protected/createReview.ts`;
  `apps/api/src/utils/public-listing-projector.ts`
  (`projectVenueReviewSectionStates`, `projectVenueDimensionRatings`).
- Web: `VenueReviewForm.client.tsx`, `VenueReviewDimensionFields.client.tsx`,
  `VenueReviewsPreview.astro`, `lib/venue/review-dimensions-view.ts`,
  `hooks/useReviewDimensionVotes.ts`,
  `components/experience/ExperienceReviews.client.tsx`.
- Admin: `ListingReviewsSection.tsx` (reads `overallRating`),
  `VenueReviewDimensions.tsx`, `venue/config/venue-review-dimensions.ts`.
- Reference behaviour: `accommodationReview.service.ts`
  (`computeAndStoreReviewAverage`, `recalculateAndUpdateAccommodationStats`).
  D-5 deliberately differs from accommodation's mean of dimension means, which
  only matches when every review has the same keys.

## 9. Design

### Catalog

- `ReviewDimensionDefinition` replaces `boundSection` with an optional
  `businessLines` list. No list means the dimension always applies.
- Venue dimensions: the six of D-4. Experience dimensions: `guide`,
  `organization`, `safety`, `value`.
- One pure resolver in `@repo/schemas` returns the applicable dimensions for a
  vertical and a set of business lines. Server validation and the public
  projection both use it.
- `dimensionAveraging` and both of its values are removed.
  `ExperienceRatingSchema` is removed or derived from the catalog.
- `scripts/check-business-line-decisions.ts` (G-FAC-03) inventories business-line
  readers, so the resolver must be added to its inventory.
  `check-no-listing-dispatch.ts` (G-FAC-05) still applies: no code compares a
  dimension id, line or vertical to a literal to decide what to render.

### API and schema changes

- Create input (both verticals): `overallRating` removed, `rating` required,
  strict object of integers 1 to 5. Update input: `overallRating` removed,
  `rating` optional but complete when present.
- The schema checks shape. The service checks applicability and completeness,
  because they depend on the listing (`DIMENSION_REQUIRED`,
  `DIMENSION_NOT_APPLICABLE`). Order follows
  `apps/api/docs/error-contract.md`. The route must forward `details` for both
  reasons.
- The service writes `averageRating` and `overallRating` with the same computed
  value (mean of the dimensions, 2 decimals) on create and on `rating` update.
- `recomputeRating` takes each row's `averageRating` and applies D-5 and D-6 to
  both verticals. `computeEffectiveReviewRating` loses its `overallRating`
  fallback.
- Admin update routes follow the same input rules.
- Public venue and experience payloads expose `reviewDimensions` (ordered
  applicable ids). It replaces `reviewSectionStates`. The web never reads
  business lines to build the form.
- The experience listing `rating` becomes `{ average, count }` per dimension, in
  the entity schema and in the public access schema.

### Data model and migration

| Table | Change |
|---|---|
| `venue_reviews.rating` | nullable to `NOT NULL` |
| `experience_reviews.rating` | unchanged (`NOT NULL`), new keys |
| `venue_reviews.overall_rating`, `experience_reviews.overall_rating` | kept, server-written |
| `venues.rating`, `experiences.rating` | same column, `{ average, count }` shape |

Measured 2026-12-26: production has 0 venue and 0 experience reviews. Staging
has 8 venue reviews (2 without breakdown) and 0 experience reviews.

One structural migration (`pnpm db:generate`, then edited by hand, keeping this
order, because a seed data-migration would run too late for the constraint):

1. For rows where `rating` is null or `{}`, set every dimension of the venue's
   `business_lines` to `overall_rating` rounded and clamped to 1..5.
2. Set each venue review's `average_rating` to the mean of its catalog
   dimensions, and `overall_rating` to the same value.
3. Recompute `reviews_count`, `average_rating` and `rating` on `venues` that have
   reviews, from approved, non-deleted rows.
4. Set `experiences.rating` to null where `reviews_count = 0`, so no legacy flat
   shape survives.
5. `ALTER TABLE venue_reviews ALTER COLUMN rating SET NOT NULL`.

Old reviews that rated only some dimensions keep them as they are (D-7). The
constraint guarantees a breakdown exists, not that it is complete.

### Seed

- `packages/seed/src/data/venue/reviews/*.json`: give every review the exact set
  of its venue's lines (lines come from the type preselection in
  `venues.seed.ts`) and make `averageRating` and `overallRating` equal to the
  mean.
- `packages/seed/src/example/experienceReviews.seed.ts`: new keys and computed
  values.
- Dual-write rule: `data/venue/**` is not on the guard's exemption list. These
  reviews are demo-only synthetic content and live rows are handled by the
  migration above, so use `[skip-seed-migration]` with the "demo-only" reason. If
  the implementer finds these fixtures in a live environment, add a numbered
  data-migration instead.

## 10. UX / UI behavior

### Web

- One shared review dialog for venues and experiences, built from the venue one:
  `<dialog>`, heading, listing name, required star rows, optional title and
  comment, same confirmation states (published or pending). Styles stay in a CSS
  Module; no Tailwind.
- The star rows drop the "Optional" hint and the "tap again to remove" behaviour.
- The experience section keeps its review list, load-more and owner replies. Its
  inline form is removed.
- The breakdown block of `VenueReviewsPreview.astro` is reused on the experience
  page, server-rendered.
- Pages stay session-blind and cacheable. A review change and a business-line
  change both purge the listing page.

### Admin

- The dimension list becomes a listing component used by both
  `/venues/$id/reviews` and `/experiences/$id/reviews`.

## 11. i18n keys (es / en / pt)

`review` namespace:

| Key | es | en | pt |
|---|---|---|---|
| `review.dimensions.food` (exists) | Comida | Food | Comida |
| `review.dimensions.drinks` | Tragos y bebidas | Drinks | Drinks e bebidas |
| `review.dimensions.music` | Música y propuesta | Music and programme | Música e programação |
| `review.dimensions.service` (exists) | Servicio | Service | Atendimento |
| `review.dimensions.ambiance` (exists) | Ambiente | Ambiance | Ambiente |
| `review.dimensions.value` (exists) | Relación precio-calidad | Value for money | Relação custo-benefício |
| `review.dimensions.guide` | Guía/atención | Guide and attention | Guia/atendimento |
| `review.dimensions.organization` | Organización | Organization | Organização |
| `review.dimensions.safety` | Seguridad | Safety | Segurança |
| `review.form.dimensions.allRequired` | Puntuá todos los aspectos | Rate every aspect | Avalie todos os aspectos |

Keys marked "exists" keep their current text.

- `validation` namespace: add `zodError.review.dimension.required`; remove the
  `overallRating` messages of venue and experience reviews once unused.
- Remove `review.form.dimensions.optional` and `removeHint` if unused.
- Admin: an experience equivalent of
  `admin-entities.venue.reviews.dimensionsLabel`, or one shared listing key.

## 12. Testing

- Regression test first: posting an experience review without `rating` answers
  400, not 500.
- Unit: the resolver (three line combinations), required and not-applicable
  validation, per-review average, listing aggregates with mixed dimension sets.
- Integration: migration backfill on a venue review with a null `rating`.
- Component: both dialogs, submit disabled until complete.
- Update `apps/e2e/tests/verticals/venue-review-dimensions.spec.ts` and the
  existing tests that assert `overallRating` input or `legacyNullAsZero`.

## 13. Risks

- R-1 A page cached before the deploy lacks `reviewDimensions`, and an already
  loaded old form posts `overallRating` and gets a 400. Purge venue and
  experience detail pages on deploy, and render no star form without the list.
- R-2 The owner changes business lines while a tourist has the dialog open. The
  server rejects the submit with a field reason; the form must show a
  readable error, not a generic failure.
- R-3 Six required rows make the dialog taller on small screens. It must scroll
  with the submit button reachable.
- R-4 Removing the absent-section projection (D-7) makes a dimension reappear on
  a venue page if old votes exist for a line it no longer has.
- R-5 Listing averages of existing staging venues change, because the formula
  moves from `overallRating` to dimensions. Test data only.
- R-6 The migration edits data before adding a constraint. Run it on staging and
  verify row counts before any promotion.

## 14. Smoke (staging)

`status-needs-smoke-staging`:

1. Publish an experience review from the web (AC-1, AC-9, AC-26, plus the owner
   notice of HOS-3050 AC-1 on experiences).
2. Post an experience review that the content filter holds (AC-26).
3. Publish reviews on a `food`-only and a two-line venue (AC-2, AC-4).
4. Check the breakdown on both listing pages and the admin panel (AC-21, AC-24).
5. Confirm the 2 backfilled reviews have a breakdown after the migration.

## 15. Open questions

None blocking. One reading to confirm in review: "a dialog with a title, like
the venue one" is taken as full parity with the venue dialog (dialog heading and
the optional review title field).

## 16. Linear

Canonical tracking:
HOS-3255
`.specs/HOS-3255-review-parity-venues-experiences/spec.md`
