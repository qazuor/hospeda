/**
 * @file i18n-client-namespaces.ts
 * @description The i18n key prefixes that ship to the BROWSER, and the only
 * place that set is declared (HOS-369 W3-2).
 *
 * The dictionary has two consumers with very different needs:
 *
 *  - **SSR** reads the full `@repo/i18n` catalog directly through
 *    `getLocaleDict`. It is not affected by this list and never will be —
 *    server rendering must resolve every key of every namespace.
 *  - **The browser** reads only what the hashed `/i18n/<locale>.<hash>.js`
 *    asset carries, and an island can only ask for a key some client-reachable
 *    module names. Everything else was pure download weight.
 *
 * Two cuts got us here, and the second is why this list is prefixes rather than
 * namespaces. Dropping the 21 namespaces no browser module can name saved
 * 28,113 B brotli. But most of what remained was still unreachable: inside the
 * namespaces that survived, the majority of keys are named only by `.astro`
 * files rendering server-side. Cutting at the **two-segment prefix** the client
 * actually names removes another 21,336 B (76,558 -> 55,222 brotli, −27.9%).
 *
 * **Two segments is a deliberate stopping point, not the maximum.** Full-prefix
 * granularity would save 31,401 B instead of 21,336 — but it needs 1,777
 * declared entries instead of 164, and every PR that adds a translation key
 * would have to regenerate them. At two segments a new key under an existing
 * prefix is covered automatically, and the list stays short enough to read in a
 * diff. 68% of the available win for 9% of the declaration.
 *
 * **Read this before editing the list.** The failure mode is not a crash. A key
 * with no shipped prefix resolves to `undefined`, and `resolve()` in `./i18n`
 * then renders either the call site's inline fallback (invisible — 154 call
 * sites pass one) or, with no fallback, **the raw key text in production**. The
 * `[MISSING: …]` marker exists only in dev builds, so a wrong entry here looks
 * perfect in dev and ships garbage.
 *
 * That is why the list is not maintained by hand-auditing components:
 * `test/lib/i18n-client-namespaces.guard.test.ts` recomputes it from the real
 * import graph out of the island entry points and fails CI on any divergence,
 * in BOTH directions.
 *
 * @module lib/i18n-client-namespaces
 */

/**
 * Key prefixes reachable from browser code, and therefore serialized into the
 * client dictionary asset.
 *
 * A prefix covers itself and everything beneath it: `account.nav` ships
 * `account.nav.dashboard` and every sibling. Entries are one or two segments —
 * one when that is all the code proves (a template literal like
 * `` `alliance-leads.${slug}.form` `` bounds nothing narrower than its
 * namespace), two otherwise.
 *
 * Derived from the import graph, not from intuition — see the guard test. The
 * ordering is alphabetical purely so diffs stay readable.
 */
export const CLIENT_I18N_KEY_PREFIXES = [
    // HOS-55 — the proposal to join the listings of an owner.
    'accommodation-units.conversion',
    // HOS-55 — the publish form of a complex or hotel.
    'accommodation-units.create',
    // HOS-55 — the stay and unit section titles of the editor nav, and the unit list.
    'accommodation-units.editor',
    // HOS-55 — the plan offers name the owner's units (`lib/billing/unit-fit.ts`).
    'accommodation-units.unit_noun',
    'accommodations.aiChat',
    'accommodations.amenityAttributes',
    'accommodations.amenityCategories',
    'accommodations.amenityNames',
    'accommodations.comparison',
    'accommodations.detail',
    'accommodations.entity',
    'accommodations.featureCategories',
    'accommodations.featureNames',
    'accommodations.types',
    // HOS-55 — the owner's unit list names beds, guests and prices like the public page.
    'accommodations.units',
    'api.whatsapp',
    // HOS-354: bar, confirmations and accounts page of the access to another account.
    'account.actAs',
    'account.aiAssistants',
    'account.alerts',
    'account.alliances',
    'account.avatar',
    // HOS-691 — `PUBLISH_CTA_OPTIONS`' option titles (`account.doors.publish.
    // options.<id>.title`) are resolved by both `PublishMenu.client.tsx` (the
    // desktop header dropdown) and `MobileMenuAccountSection.client.tsx` (the
    // mobile "Publicar" submenu), reusing the same keys the `/mi-cuenta/publica`
    // hub already named — see `discovery-doors.ts`.
    // HOS-354: the page of the customer who claims an account prepared for them.
    'account.claim',
    'account.clientAccounts',
    'account.doors',
    'account.editProfile',
    'account.editorFields',
    'account.editorPresentation',
    'account.editorTranslations',
    'account.favorites',
    'account.help',
    // HOS-2495 — the shared photo editor island (`host/editor/PhotoSection`)
    // renders its cap breakdown and over-cap marks from these.
    'account.listingPhotos',
    // HOS-2413 — the account kit (`components/account/ui/`) renders these in islands.
    'account.menu',
    'account.myContent',
    'account.nav',
    'account.newsletter',
    'account.pages',
    // HOS-278 D3 — named by `PartnerEditForm.client.tsx`, the partner
    // self-service island. Sibling of `account.provider` below, which the
    // provider form needs for the same reason.
    'account.ownerDashboard',
    'account.partner',
    'account.pending',
    'account.preferences',
    'account.profileCompletion',
    'account.provider',
    'account.recommendations',
    'account.listingReviews',
    'account.receivedReviews',
    // HOS-2274 — named by `MyGuestListEntries.client.tsx`.
    'account.reservations',
    // HOS-3058 — named by `ReferralsPanel.client.tsx`.
    'account.referrals',
    // HOS-2275 — named by `MyReservationsList.client.tsx`.
    'account.venueFollowers',
    'account.venueReservations',
    // HOS-2277 — named by `MyGroupMemberships.client.tsx`.
    'account.groups',
    'account.reviews',
    'account.searchHistory',
    'account.setPassword',
    'account.status',
    'account.subscription',
    'account.supportAccess',
    'account.title',
    'account.ui',
    'account.welcomeTour',
    'account.whatsNewBadge',
    'account.whatsNewModal',
    'account.whatsNewPanel',
    'aiSearch.charCount',
    'aiSearch.chat',
    'aiSearch.chips',
    'aiSearch.examples',
    'aiSearch.listing',
    'aiSearch.loginPromptCta',
    'aiSearch.loginPromptMessage',
    'aiSearch.loginPromptRegisterCta',
    'aiSearch.loginPromptTitle',
    'aiSearch.lowConfidenceMessage',
    'aiSearch.nearbyDestinations',
    'aiSearch.panelTitle',
    'aiSearch.preview',
    'aiSearch.quotaExhausted',
    'aiSearch.rateLimitError',
    'aiSearch.serviceError',
    'aiSearch.triggerLabel',
    'alliance-leads',
    'alliance-leads.form',
    'auth-ui.common',
    // HOS-959: the tabbed auth island renders the active tab's page title as
    // its <h1>, reusing `auth-ui.pages.signin.title` / `.signup.title`.
    'auth-ui.pages',
    'auth-ui.signIn',
    'auth-ui.signOut',
    'auth-ui.signUp',
    'auth-ui.userMenu',
    // HOS-2184: OAuth consent island for AI assistant connections.
    'auth.consent',
    'auth.forgotPassword',
    // HOS-959: the OAuth block moved out of both password forms into one
    // shared island above the tabs, so its labels left `auth.signIn`/
    // `auth.signUp` for a namespace of their own.
    'auth.oauth',
    'auth.resetPassword',
    'auth.signIn',
    'auth.signUp',
    'auth.verificationDelivery',
    'error.forbidden',
    // HOS-959: the sign-in/sign-up tab strip.
    'auth.tabs',
    'auth.verifyEmail',
    // HOS-2230 — the addon purchase island resolves the localized addon
    // name and description (`billing.addon.<slug>.name|description`).
    'billing.addon',
    'billing.addonPurchase',
    'billing.addons',
    'billing.checkout',
    'billing.common',
    // HOS-2713 — the plan-change offer island builds its plan cards with the pricing
    // helpers (`billing-i18n.ts`): limit names (`comparison.limitLabel`), limit help and the
    // per-audience entitlement overrides.
    'billing.comparison',
    'billing.entitlement',
    'billing.entitlementByAudience',
    'billing.limit',
    'billing.limitHelp',
    // HOS-1759 — the checkout island resolves the selected plan's localized
    // name through `billing/plan-name.ts`.
    'billing.plan',
    // HOS-3104 — the referee discount notice (plans, checkout) and the invited banner
    // (signup) render these keys in the browser.
    'billing.referee',
    // HOS-2713 — the plan-change offer's card lists (limit line, traveler-VIP group, «ver todo»,
    // «este plan incluye») and the helper that reads `recommendedFor`.
    // HOS-55 — the family tabs of the plan-change offer reuse the pricing page titles.
    'pricing.families',
    'pricing.group',
    'pricing.includesAll',
    'pricing.limitLine',
    'pricing.planStatus',
    'pricing.recommendedFor',
    'pricing.seeAll',
    // HOS-1491 — the subscribe button and the publish button's no-plans
    // rejection render these keys in the browser.
    'publish.noPlans',
    'publish.subscribe',
    // HOS-1977 — the publish button's LIMIT_REACHED rejection renders
    // these keys in the browser.
    'publish.limitReached',
    // HOS-2632 — the same rejection also offers the catalog add-on that widens the cap.
    'publish.capAddon',
    // HOS-55 — the dialog where the owner of a complex or hotel picks the units that go out.
    'publish.units',
    'blog.categories',
    'comments.form',
    'comments.thread',
    // HOS-1058 — `BrochureDownloadButton.client.tsx` names all four states
    // (`downloading`/`download`/`locked`/`error`) with an inline Spanish
    // fallback, so a missing prefix does not render a raw key on an /en/ or
    // /pt/ page — it silently prints Spanish there instead.
    'listing.brochure',
    'listing.departures',
    // HOS-1057 — `ExperienceCertificatePanel.client.tsx` names every state it
    // renders with an inline Spanish fallback, so a missing prefix does not
    // print a raw key on an /en/ or /pt/ page: it silently prints Spanish
    // instead, which is the failure this list exists to prevent.
    'experience.certificate',
    // HOS-3128 — the venue and experience comparators (bar, buttons, matrix).
    'experience.comparison',
    'account.changePassword',
    // HOS-1492 — the row 30 "I fixed it" island (`ReportFixedButton.client.tsx`)
    // renders `listing.notices.fixRequest.*`, and imports the notices module.
    'listing.notices',
    'listing.owner',
    // HOS-2060 — the house-rules panel (`PoliciesPanel.client.tsx`) shared by
    // the listing and accommodation editors names this subtree.
    'listing.policies',
    'listing.preview',
    // The venue-only editor panels (menu, daily specials, venue events)
    // live under their own namespace since the shared `listing` one was split.
    'venue.owner',
    'venueMenuAi',
    'common.anonymous',
    // Named directly by the review islands' network-failure branch. It is also
    // listed in EXTERNAL_I18N_KEY_PREFIXES, which covers the copy built inside
    // a workspace package — that entry cannot serve these call sites, because
    // the shipped asset is filtered by this list alone.
    'common.apiError',
    'common.auth',
    'common.back',
    'common.cancel',
    'common.card',
    'common.close',
    'common.confirmations',
    'common.enums',
    'common.form',
    'common.loading',
    'common.optional',
    // HOS-2589 — the per-reader promotion islands (detail pages, /promociones/):
    // visible and blurred cards, the VIP upsell dialog and the listing page copy.
    'common.promotions',
    // The labels of the hidden contact data in «Preguntas a la IA» (HOS-2320).
    'common.redactedContact',
    // HOS-2589 — the retry button of the `/promociones/` island's error state.
    'common.ratingStars',
    'common.retry',
    // HOS-982 — `ListingQrSheet.client.tsx` (the printable QR sheet download,
    // shared by the three verticals) names this subtree. It also carries the
    // three keys the PDF itself prints (`headline` / `invite` / `brandTagline`,
    // resolved server-side by `qr-sheet-content.ts`): a prefix is two segments
    // by design, so those ride along. ~150 bytes for one panel's copy.
    'common.qrSheet',
    // HOS-957 — the rich-text toolbar's link dialog, which replaced
    // `window.prompt('URL del enlace', …)`. Named by `LinkUrlDialog.client.tsx`
    // through `RichTextEditor.client.tsx`, so it is reachable from all four
    // editors that mount it (accommodation, venue/experience, event, post).
    'common.richText',
    'common.untitled',
    'common.vipGate',
    // HOS-734 — `ListingViewsWidget.client.tsx` names `common.window.7d` /
    // `.30d` / `.ariaLabel` for its time-window toggle, reusing the same keys
    // admin's `WindowToggle` already used (admin ships its own bundle, so this
    // entry is new here specifically because a WEB client island now names it).
    'common.window',
    'contact.form',
    'contributions.form',
    'conversations.actions',
    'conversations.empty',
    'conversations.errors',
    'conversations.form',
    'conversations.inbox',
    'conversations.notifications',
    'conversations.ownerLocked',
    'conversations.senderLabels',
    'conversations.thread',
    'cookieConsent.buttons',
    'cookieConsent.categories',
    'cookieConsent.description',
    'cookieConsent.descriptionAllMode',
    'cookieConsent.learnMore',
    'cookieConsent.title',
    'destinations.card',
    'destinations.carousel',
    'destinations.climate',
    'destinations.detail',
    'destinations.detailPage',
    'destinations.map',
    'destinations.poiTypeLabels',
    'destinations.rating',
    'destinations.weather',
    'events.categories',
    // The vertical EDIT_OWN permission values are used by UserMenu analytics,
    // not as translation keys.
    // HOS-1264 — the AI chat's vertical-specific copy, named via
    // `aiChatCopyKey` in `lib/ai-chat-copy.ts`. Missing, the panel title and
    // disclaimer printed as raw keys on the experience page.
    'experience.aiChat',
    'experience.editOwn',
    'experience.reviews',
    // HOS-822 — the venue/experience owner form and the public listing page now name
    // the SAME listing-type key (`experience.type.*` / `venue.types.*`,
    // via `resolveVenueTypeLabel` / `resolveExperienceTypeLabel`). The form is a client island, so both
    // prefixes have to ship: they replace `listing.owner.editor.typeOption.*`,
    // the editor-private duplicate that was reachable here under
    // `listing.owner` and has been deleted.
    'experience.type',
    // HOS-3045 — the venue/experience map loads the rest of its catalog in the browser
    // (`loadPublicListingMap`) and labels the cards with these keys.
    'experience.priceFrom',
    'experience.priceUnit',
    'experience.priceOnRequest',
    'experience.listing',
    'home.accommodations',
    'external-reputation.aggregate',
    'external-reputation.errors',
    'external-reputation.ownerConfig',
    'external-reputation.platform',
    'external-reputation.refresh',
    'external-reputation.reviews',
    'external-reputation.status',
    // HOS-2413 — `AccountFooter.tsx` (account kit) names the legal links and bottom line.
    'footer.accommodations',
    'footer.bottom',
    'footer.contact',
    'footer.cookies',
    'footer.destinations',
    'footer.experiences',
    'footer.exploreTitle',
    'footer.forYouTitle',
    'footer.newsletter',
    'footer.plans',
    'footer.privacy',
    'footer.terms',
    // HOS-1077: venue half of the permission-value pair described at
    // `experience.editOwn` above. Not an i18n key.
    // HOS-1264 — venue half of `experience.aiChat` above.
    'venue.aiChat',
    // HOS-1787 leaf 6.3 — `VenueOpenNowBadge.client.tsx` renders
    // `venue.card.openNow` / `opensAt` / `closedNow` in the browser.
    'venue.card',
    'venue.collections',
    'venue.comparison',
    // HOS-1787 leaf 5.1 — `NightInfoSection.client.tsx` reuses the approved
    // public `venue.detail.nightInfo.*` labels. The two-segment ancestor is what
    // the guard derives from a literal under that subtree; the three-segment
    // entry keeps the declaration honest about the only subtree the editor names.
    'venue.detail',
    // HOS-2274 — the guest list island, the owner panel and the status labels the reservations page reuses.
    'venue.guestList',
    // HOS-2271: the venue promotions editor resolves this subtree in a client island.
    'venue.owner.editor',
    'venue.detail.nightInfo',
    'venue.editOwn',
    // HOS-2275: the booking island, the owner's panel and the capacity form.
    'venue.reservations',
    // HOS-2277 / HOS-2278: groups (booking, join page, settings, panel) and the birthday benefit.
    'venue.group',
    'venue.birthday',
    // HOS-2267: the venue-notice unsubscribe confirmation island (button + error copy).
    'venue.noticeUnsubscribe',
    // HOS-2267 OQ-6: the next-date confirmation island resolves its states in the browser.
    'venue.noticeRearm',
    // HOS-822 — venue half of the shared listing-type source above.
    'venue.types',
    // HOS-1828 — the create form and the owner's editor show the selected
    // type's description under the type selector, in the browser.
    'venue.typeDescriptions',
    'home.featuredDestinations',
    'home.searchBar',
    'host-trades.card',
    // The provider detail page's review list (HOS-376 T-053), for the same
    // reason as the islands below.
    'host-trades.detail',
    'host-trades.directory',
    'host-trades.emptyState',
    'host-trades.filter',
    'host-trades.page',
    // The QR landing page's form island (HOS-376 T-045). Without this prefix the
    // island renders raw dotted keys in production — dev ships the whole
    // dictionary and hides the omission entirely.
    'host-trades.registerUsage',
    // The three provider account panels (HOS-376 T-050), for the same reason.
    'host-trades.provider',
    // The review dialog (HOS-376 T-048), for the same reason.
    'host-trades.review',
    // The benefit-usage panel (HOS-376 T-046), for the same reason.
    'host-trades.usages',
    'host.dashboard',
    'host.form',
    'host.importFromUrl',
    // `host.landing` left this list with HOS-1156. Its only client-reachable
    // namer was `HostLandingCta.client.tsx`, the island that chose between
    // `/publicar/nueva/` and sign-in — both of which are `/publicar/` now, so
    // the island was deleted. The keys themselves are alive and still rendered
    // on that page's hero; they resolve SERVER-side, which reads the full
    // catalog and is not affected by this list. Shipping the prefix anyway was
    // download weight for every visitor, which is what the guard measures.
    'host.miniForm',
    'host.pages',
    'host.promotions',
    'host.properties',
    'maps.ariaLabelPointsOfInterest',
    'maps.attribution',
    'maps.hideSurroundings',
    'maps.showSurroundings',
    'maps.sidebar',
    'maps.viewDetails',
    'nav.accommodations',
    'nav.blog',
    'nav.contact',
    'nav.destinations',
    'nav.events',
    'nav.experiences',
    'nav.goHome',
    'nav.language',
    'nav.mainMenu',
    'nav.mainNavigation',
    'nav.publishCta',
    'nav.publishCtaAria',
    'nav.theme',
    'nav.userMenu',
    'nav.venue',
    'newsletter.confirmYourEmail',
    // HOS-2685: the direct email opt-out island renders its states in the browser.
    'newsletter.directEmailOptOut',
    'newsletter.error',
    'newsletter.errorMessage',
    'newsletter.errorPage',
    'newsletter.scheduleOptOut',
    // HOS-2617: the unsubscribe confirmation island renders its button and states.
    'newsletter.unsubscribeConfirm',
    // Partner claim copy is read in the browser after consuming the link fragment.
    'partners.claim',
    // Presentation index share row (HOS-2359): channel labels and copy feedback.
    'presentations.share',
    'review.carousel',
    'review.destinationSidebar',
    'review.dialog',
    'review.dimensions',
    'review.form',
    'review.venueSidebar',
    'review.list',
    'review.ownerReply',
    'review.sidebar',
    'search.fewerAdults',
    'search.fewerChildren',
    'search.moreAdults',
    'search.moreChildren',
    'ui.accessibility',
    'ui.actions',
    'ui.errors',
    'ui.favorite',
    // HOS-3700: the notice shown while problem reports are paused.
    'ui.feedback',
    'ui.filter',
    'ui.listing',
    'ui.preferenceErrors',
    'ui.searchableSelect',
    'ui.tradeCategorySelect',
    'validation'
] as const;

/**
 * Prefixes whose keys are named ONLY from inside a workspace package, and are
 * therefore invisible to a scan of `apps/web`.
 *
 * These are not a convenience escape hatch — each one is a real code path that
 * a graph walk over the web app cannot see, and dropping it breaks the browser
 * silently:
 *
 *  - **`common.apiError`** — `lib/api-errors.ts` delegates to
 *    `translateApiErrorWithT`, which builds `common.apiError.<CODE>` inside
 *    `@repo/i18n`. No literal under that prefix exists anywhere in `apps/web`.
 *    Without this entry every API error message in the browser renders its own
 *    key.
 *  - **`validation`** (declared in the main list) — `lib/forms/field-errors.ts`
 *    feeds `issue.message` from `@repo/schemas` through
 *    `resolveValidationMessage`, which rewrites `zodError.X` to `validation.X`.
 *    1,722 of the namespace's 1,902 keys are reachable that way, and the
 *    fallback is passed as an explicit `undefined`, so a miss is visible to the
 *    user on a PUBLIC form.
 *
 * The guard asserts both code paths still exist, so removing one of these
 * entries without removing its call path fails CI rather than shipping.
 */
export const EXTERNAL_I18N_KEY_PREFIXES = ['common.apiError'] as const;

/** Every prefix the client asset carries. */
const ALL_CLIENT_PREFIXES: readonly string[] = [
    ...CLIENT_I18N_KEY_PREFIXES,
    ...EXTERNAL_I18N_KEY_PREFIXES
];

/**
 * Keeps the keys of a flattened dictionary that some prefix covers. A prefix
 * covers itself and every key beneath it (`nav.signIn` covers `nav.signIn` and
 * `nav.signIn.aria`, never `nav.signInLater`).
 *
 * Shared by the client-asset narrowing below and by the critical/rest split of
 * that asset (`./i18n-critical-prefixes`, HOS-2572), so both cut by the same
 * rule.
 *
 * @param input.messages - A flattened `{ "namespace.key": value }` dictionary.
 * @param input.prefixes - The prefixes to keep.
 * @returns A new dictionary containing only the covered keys.
 */
export function pickKeysByPrefixes(input: {
    readonly messages: Readonly<Record<string, string>>;
    readonly prefixes: readonly string[];
}): Record<string, string> {
    const { messages, prefixes } = input;
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(messages)) {
        for (const prefix of prefixes) {
            if (key === prefix || key.startsWith(`${prefix}.`)) {
                out[key] = value;
                break;
            }
        }
    }
    return out;
}

/**
 * Narrows a flattened `{ "namespace.key": value }` dictionary to the keys the
 * browser can actually name.
 *
 * @param messages - The full flattened dictionary for one locale.
 * @returns A new dictionary containing only client-reachable keys.
 */
export function pickClientNamespaces(
    messages: Readonly<Record<string, string>>
): Record<string, string> {
    return pickKeysByPrefixes({ messages, prefixes: ALL_CLIENT_PREFIXES });
}
