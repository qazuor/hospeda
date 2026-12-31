# Decisions

Status legend: OWNER = decided by the owner (comments on the proposal and chat, 2026-12-26). TEAM = default chosen by the coordinator from the approved proposal or the audit, reversible. HOLD = needs the owner; build everything else around it.

Sources: audit reports in the 13 audit reports of 2026-12-25 (kept outside the repo) (finding ids ARQ/PERF/SEC/UX/PAG/API/HUE/TSV/ECO/SEN). They were read from code at staging 5c523a6cb5, never run: re-verify every claim against current staging before it becomes a leaf. Drop what no longer reproduces and say so.

## Scope

- OWNER The admin app is ONLY for SUPER_ADMIN and ADMIN. Everything any other role does belongs in the web app. Host/editor/sponsor panels are deleted. Editor comment moderation (HOS-2980) goes to web and is NOT part of this epic.
- OWNER The panel is Spanish only. No language switch, no en/pt for admin strings.
- OWNER URLs change with the menu so that addresses match the structure. No redirects are owed: only the owner uses the panel. BUT links to the panel sent from emails, notifications, Sentry/Linear or the web app must be updated in the same change.
- OWNER The whole "social" module that generated publications is 100% deprecated: it disappears from the interface and from the code. Do not confuse it with social login, share buttons, or the `socialNetworks` profile links of a listing/user, which stay.
- OWNER PostHog was removed from the product: nothing about it.
- OWNER Feature flags are not used today, but the feature must be left WORKING and ready to use (toggle in the panel changes behaviour where a flag is consulted; at least one real, tested consumption path on api, web and admin).
- OWNER Dark theme stays postponed.

## MVP versus V2

- OWNER Second factor (2FA) and re-confirmation for sensitive actions: V2.
- OWNER Subscriber screens, MVP: how many subscribers, in which state (trial or paying), how much each one pays, when each one pays, total expected charges per month, and the like.
- OWNER Sentry and Brevo: something basic in MVP, fuller in V2. TEAM basic Sentry = open problems of api/web/admin with count, last seen and a link out, plus an alert state in the inbox; basic Brevo = outgoing mail log with delivery state, bounce/blocked, and resend. Fuller = trends, campaigns, releases, templates.
- OWNER Summaries and detailed views of EVERYTHING (communications, tourists, guests, and the rest), not just business: V2, but planned now with real leaves.
- TEAM Everything else in the proposal's phases 0 to 6 is MVP. From phase 7, MVP = outgoing mail, ban/unban, user links, audit trail, subscribers and charges, trials, business summary, calendars with sync errors, cron runs, restore deleted, unpaid and manual payments, Sentry basic. V2 = user timeline, receipts, WhatsApp runtime switch if it is not small, summaries of everything, full Sentry/Brevo, 2FA.
- TEAM TanStack Table 9 goes to V2 unless something in MVP needs it. Start/Router stable, Form 1.x and Query are MVP.

## Behaviour (approved in the proposal)

- TEAM Forms: error on the field and in a summary with links; API errors on fields not on screen also appear; leaving with changes asks for confirmation (route change, tab close, Escape); a failed save keeps what was typed.
- TEAM Lists: four distinct states (loading, data, empty, error); empty-by-filter offers clearing; filters live in the URL; previous data stays while paging; mutations refresh the list.
- TEAM New accommodation asks for the description (no drafts for now). Event location takes the city from the chosen destination.
- TEAM Moderation: same shape for photos, videos and reviews; approve or reject with a reason; recorded who decided; the queue advances; "already resolved by someone else" is handled. Invented rating distributions are removed.
- TEAM Inbox ("Pendientes") is home: one row per queue with count, age of the oldest, filtered link; ordered by urgency (money and bookings first, then age); an unreadable queue says "sin datos", never zero; empty queues grouped last.
- TEAM Menu: seven sections: Pendientes; Clientes y cobros; Catálogo; Contenido; Comunicación (newsletter, direct mail, global notices, outgoing mail: no "Redes"); IA; Plataforma. URL prefixes follow: /pendientes, /clientes, /catalogo, /contenido, /comunicacion, /ia, /plataforma (final map owned by F6).
- TEAM Ban asks for reason and confirmation and closes open sessions. Failed mail can be resent; resends are recorded.
- TEAM Audit: every admin mutation is recorded with actor, entity, action and the NAMES of changed fields, never their contents.
- TEAM Age and alcohol rules of the chat stay fixed in code (HOS-2044).
- TEAM Toasts: `sonner` behind the current function, so call sites do not change.

## Architecture (approved in the proposal)

- One definition per entity (name, endpoint, permissions, schemas) from which list, form, hooks and cache keys derive; three screen moulds (entity, simple catalogue, bespoke); one data door (`fetchApi`) that validates the response with its Zod schema and reports errors to a toast and Sentry. No new framework, no rewrite.
- CI controls: form against schema; api calls (method, filters, response shape); navigation reachability; audit on mutating admin routes; unused code.
- TEAM Delivery: branches from origin/staging, small PRs straight to `staging`, several leaves per PR when they share files. No umbrella branch. Every leaf leaves staging green and useful.
- HOLD H1: dropping the social tables in production deletes data. Code removal first (tables unmapped or kept in schema as the drift guard requires); the DROP is its own leaf in a later release, needs a backup and the owner's explicit OK.

## Phases and seams (who owns what)

- F0 Urgent: HOS-935 truncated role permissions (and other reads above the 200 cap), 500s not reaching Sentry, internal account fields writable through auth, `seroval` >= 1.6.11.
- F1 What exists works: visible errors, broken forms, lost data, lists that hide failures, form-schema and api-call CI controls, CLAUDE.md of the admin corrected. Does not fix anything F3 deletes.
- F2 Unblock content: photo, video and review moderation, orphan pages reachable, ban and links from the user page.
- F3 Clean: social removal, host/editor/sponsor panels, dead code, vacuous tests, unused deps, Spanish-only, feature flags working, dead-code CI control. Access gate for SUPER_ADMIN/ADMIN only.
- F4 TanStack: Start/Router stable + CSRF, Query, Form 1.x.
- F5 Unify and speed up: entity definition, moulds, session cache, initial weight, per-row requests, session length without 2FA.
- F6 Menu, URLs (whole map old -> new), inbox, search, reachability CI control.
- F7 New pages. All are built on the F5 moulds and placed by F6's map. If one is urgent and independent, it can declare no dependency and use today's patterns.
- V2 everything marked V2, one container.

## Concurrent programs (do not collide)

- HOS-55 (complexes and hotels) works on branch epic/HOS-55-complejos-hoteles; HOS-3258/HOS-3250/HOS-2211 (commercial agreements and proposals) on epic/HOS-3258-acuerdos-comerciales, with admin screens of its own. Neither is in staging. Migration numbers are assigned at launch.

## Issue-level answers (owner, one by one in chat, 2026-12-26)

- OWNER HOS-2782 partner card payment: options 1 AND 2. The admin can enter the Mercado Pago email when setting plan and payment (optional, defaults to the account email), and the partner can declare it from "Mi cuenta" on the web, with the same field the other payments use. Touches checkout: staging smoke before merge.
- No answer needed: HOS-2631 (host panel deleted by F3), HOS-1086 (unused venue components join F3's clean-up), HOS-1943 (already decided; hide the price field and smoke), HOS-2516 (implemented, needs verification).
- OWNER HOS-3244 destinations of an owned listing: option 1. Main and additional destinations count as content that support may edit; add both to the allowed list, adjust the purge-columns guard and tests; the save error must be visible.
- OWNER HOS-3067 owner selector: option 2. Filter by the vertical's owner role, with a "mostrar todos" switch, on the three verticals. Real cause: user-api.utils.ts:54-63 drops roleFilter and /users/options does not filter.
- OWNER HOS-2638 newsletter review before sending: option 2. After F6 orders menu and URLs; back to Backlog. Not part of this epic. Alert mailbox still to be given by the owner when it starts.
- OWNER HOS-970 mail to groups: option 2. Sending to a GROUP of users enters the MVP (F7b), on top of the existing "Correos directos", separate from the newsletter and its unsubscribes (it uses the direct-mail opt-out list). Batched sending, limits, preview with recipient count, explicit confirmation. TEAM automatic sending by condition = V2. TEAM groups are a fixed catalogue of named segments (e.g. hosts who never published), not a query builder.
- OWNER HOS-3099 stuck referral rewards: option 1. Stop retrying after 3 days, mail the referrer that the month is saved, and make the void use the charges as of the refund date. Billing core: staging smoke before merge.
- TEAM where the answers land: HOS-3244 and HOS-3067 are leaves of F1 (admin forms). HOS-2782, HOS-3099 and HOS-2673 are implemented on their own issue, outside the tree, by the same teams.
- OWNER HOS-2673 permanent grants on free plans: option 1. Reject a free plan when creating the grant and drop free plans from the selector. First confirm no internal process grants a base plan.
- OWNER HOS-1009 test location: option 1. The rule applies to NEW tests only, enforced in CI with today's list frozen as a shrinking allowlist; old ones move when touched. Goes with F3's CI controls.
- OWNER HOS-1100 rename the HOST role: option 1. AFTER this epic (fewer mentions left once F3 deletes the host panels), with a two-stage migration. Not part of the tree.
- TEAM empty tabs, one owner each: F3.42 (restored in F3) deletes tickets, attendees, events-by-location and events-by-organizer. F6.1c removes the rest and the three destination tabs, replaced by links to filtered lists. F1.68 stays (events filter by destination) so the events link works; F1.67, F1.69 and F1.70 are dropped. Reversible default, listed for the owner.
- OWNER 2026-12-31, names instead of UUIDs: mixed option. On a screen with a button that changes something the name travels in the same response; read-only screens that mix types resolve names in one batch. Every case found goes in the MVP, as phase F8.
