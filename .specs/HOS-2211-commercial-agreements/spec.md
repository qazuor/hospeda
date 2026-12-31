---
title: Commercial agreements V1 (one payer, several free verticals, private plans)
linear: HOS-2211
parent: HOS-3258
umbrella: epic/HOS-3258-acuerdos-comerciales
statusSource: linear
type: feature
areas:
  - db
  - api
  - admin
  - web
  - billing
created: 2026-11-15
smoke:
  - status-needs-smoke-staging
  - status-needs-smoke-prod
---

# Commercial agreements (V1)

> Realigned on 2026-12-26 with the owner's decisions D27-D48 and with `origin/staging`
> `f0bfe55712`, the baseline of every code reference (what D44 to D48 add was checked at
> `f5a7901d57`). Line numbers drift; symbol names are the stable anchor. The review notes at the
> end predate this realignment and keep the old numbers and names.
>
> Parent epic: **HOS-3258**. Umbrella branch: `epic/HOS-3258-acuerdos-comerciales`. Every phase
> merges into the umbrella, never into `staging`, until the MVP is complete ("Implementation
> Approach").
>
> This is the V1 cut decided by the owner. The full design (succession of prior
> subscriptions, automatic compensation, re-authorization) is preserved in
> [`docs/full-design-pre-v1.md`](docs/full-design-pre-v1.md) and tracked as V2 in Linear **HOS-2226**.
> Commercial proposals (the PDF stage before an agreement) are **HOS-3250**; the 1st-to-10th calendar
> for Partner and other manual signups is **HOS-3251**.
>
> **2026-12-30 MVP amendment (M1-M6, D50-D55):** checked against local commit
> `06537b0541` on `spec/HOS-2211-mejoras-mvp`. US-19 to US-24 and Phase A8 extend the
> existing implementation; they are not evidence of implemented behaviour. New source references
> below use this baseline. Earlier implementation notes retain their historical baseline.

## Part 1: Functional Specification

### Overview & Goals

- **Goal**: let staff sell one customer a single negotiated package that covers several
  verticals (accommodation, venue, experience, partner, tourist), paid as ONE recurring fee,
  either by card through ONE MercadoPago preapproval or by manual installments (transfer or
  cash) that staff registers (D27), built from private plans that never appear in the public
  catalog.
- **V1 boundary**: staff may OFFER over existing standalone subscriptions, scoped complements
  and permanent grants, with warnings (D52). Activation still requires clearing the blockers:
  staff schedules the old plan's end with existing tools; the customer then authorizes or pays.
  There is no bridge coverage or grace between those acts. No subscription is replaced
  automatically, so there is no succession, no automatic compensation and no
  re-authorization in V1.
- **Motivation**: today each vertical is a separate subscription with its own preapproval
  and public plan. Commercial customers (hotel groups, complexes that also run a restaurant
  and excursions, partners) negotiate one price. The only admin-initiated precedent
  (action 6, `configurePartnerBilling`, card or manual, `partner-billing-setup.service.ts:256`)
  is Partner-only and sells a public plan.
- **Success metrics**:
  - Staff builds and offers an agreement in under 10 minutes without touching code.
  - CARD: the customer authorizes once and is charged once per cycle. MANUAL: one installment
    per cycle, and the agreement is active only while its payments are registered.
  - The CRM receives the complete agreement, its verticals and its payments (D41).
  - No agreement child is created over a blocking live title; offering terms is allowed
    (D52). `findAgreementBlockers` remains authoritative at authorization, deferred MANUAL
    issuance and first registration; INV:8 backs subscription-origin uniqueness.
  - Zero private plans leak to any public surface (guarded).
  - A customer without an account can receive, pay and use an agreement without registering (D47).
- **Target users**: staff with `BILLING_MANAGE_AGREEMENTS` (sales and billing ops, D46);
  multi-vertical customers.
- **What comes before**: a commercial proposal (HOS-3250) may precede the agreement. This spec
  only exposes the wizard with prefilled data; the proposal, its PDF and the conversion belong to
  HOS-3250.

### Glossary

| Term | Meaning |
|---|---|
| Agreement | `agreement` row: one customer, a lifecycle, and its versions. |
| Agreement version | `agreement_version` row: immutable commercial terms (payment method, amount, cycle, grace days for CARD, lines, free items). Only its `status` and timestamps change. |
| Line | `agreement_version_line`: one `(vertical, private plan version)` pair of a version. Its complements are those of its private plan version (D39). |
| Payer | The single `subscription` row of class `ACUERDO` (vertical NULL, no plan anchors), with payment method `CARD` or `MANUAL`, always its version's. It holds the payments, covered periods and receipts; a CARD payer also holds the preapproval (`provider_link`), a MANUAL payer its installments (`manual_payment`) and never a `provider_link`. |
| Child | An ordinary `PRINCIPAL` subscription, one per line, anchored to the line's private plan version, payment method `AGREEMENT`, pointing to the payer through `payer_subscription_id`. Coverage, My account, Tourist VIP and INV:8 keep working because children are PRINCIPALs. Example: one agreement with four children: accommodation, venue, experience and partner (D48). Analytics is the exception: a child emits NO billing fact; the agreement's facts come from the payer only (D23). The CRM feed follows the same rule (D41). |
| Blocking subscription | A `PRINCIPAL` of the customer in a line's vertical whose status is live (`LIVE_SUBSCRIPTION_STATUSES`, `subscription.dbschema.ts:44-51`: `PENDING_AUTHORIZATION`, `ACTIVE`, `GRACE_PERIOD`, `PAUSED`, `SUSPENDED`, `CANCEL_SCHEDULED`), whatever its payment method; plus a live `COMPLEMENTO` whose add-on targets a line's vertical by SCOPE (its `addon_instance` anchors an `addon_version` with `scope_type` `VERTICAL_SUBSCRIPTION` or `LISTING` whose target is in that vertical; a live `USER`-scope add-on never blocks, whatever `subscription.vertical` says, AC-1.7); plus a live tourist PRINCIPAL when a line inherits VIP (D18). Three exclusions, all on `AGREEMENT` children only: at OFFER (and preview), the children of the customer's own agreement whose payer is `CANCEL_SCHEDULED` (AC-1.7, D14; CARD offers only, a MANUAL offer is refused until that agreement is `ENDED`, D34); at AUTHORIZE, the children of the version being authorized, that is, children whose `payer_subscription_id` is a live payer of that same `agreement_version` (AC-3.10); at REPLACE (`at: 'OFFER'` with `replacingVersionId`), the children of a live payer of the version being replaced, which the same act abandons (AC-8.15). Nothing else is excluded. |
| Private plan | `plan` with `visibility = 'PRIVATE'`: reusable across customers, never sellable through public checkout, never ranked. It stores its public plan of origin (`origin_plan_id`), and receives by default what is later added to it (D45). |
| Signed link | `agreement_link` row: an expiring, hashed token, for agreements only (D43), that shows the offer without logging in. CARD: single use, it lets the customer authorize. MANUAL: read-only and never consumed. |
| Installment | `manual_payment` row of a MANUAL payer: one cycle's payment, `AWAITING` until staff registers it. The first one is the acceptance (D28). |
| Manual calendar | The payment term of a MANUAL agreement: installments open on the 1st, are payable from the 1st to the 10th, and the agreement is suspended on the 11th without a registered payment, Argentina time (D29). |
| Complement | An existing add-on, with a quantity, folded into a line's private plan (`private_plan_complement`, D39). Its entitlements and limits are already in the private plan version; the row only names it for the customer. |
| Free item | A free text line of the agreement version (`agreement_version_item`, D40), shown to the customer and fulfilled by the team; the system tracks nothing. |
| How to pay | The text of the setting `billing.manualPaymentInstructions` (D30), shown for MANUAL agreements on the link page and in My account. |
| Unclaimed account | A `users` row that staff created for a customer and that the customer has not opened yet (HOS-354): role USER, no password, unverified email. It can hold and pay an agreement (D47). |

### Binding owner decisions (do not reopen)

| Id | Decision |
|---|---|
| 4a | Private plans are reusable across customers. |
| P | Removed 2026-12-25 by D27. (Public checkout S1 still refuses Partner, today with `PLAN_NOT_SELF_SERVICE`.) |
| D1 | Architecture "payer + child PRINCIPALs" (Glossary). |
| D2 | Authorization (CARD): primary path is My account ("Agreed plan" card, "Authorize"); secondary path is a signed no-login link copied by staff. Payment is bound to the agreement's customer, never to whoever opens the link. Regenerating invalidates the previous token. The link serves agreements only (D43); for MANUAL it shows the terms and how to pay, with nothing to authorize. |
| D5 | Price DECREASE: a new version. CARD: `changeAmount` on the live preapproval, customer email (M5: MP sends nothing), reconciliation verifies the next charge. MANUAL: one local transaction with no provider call, from the next installment, same customer email (AC-12.29). |
| D6 | Removed 2026-12-25 by D27: there is no Partner card setting. |
| D8 | Permanent grant and agreement coverage on the same vertical are blocked both ways, with typed errors. D52 allows offering terms over an existing grant with a warning; it does not allow activating over it. |
| D9 | CARD: grace days live on `agreement_version` (default from billing config, editable). They govern the payer; children follow. MANUAL has no grace field: its term is the calendar of D29. The private plans' own grace is ignored inside an agreement, whatever the method. |
| D10 | CARD only: MP cap RP3 (ARS 2.000.000 per charge): wizard and server block a per-charge amount above a configurable cap. A MANUAL amount has no cap (D36). |
| V1-a | Revised by D52: offering and previewing over standalone live subscriptions, scoped complements or permanent grants succeeds with typed warnings listing the rows. Authorization and first MANUAL registration still refuse them (AC-3.7). No automatic succession, cancellation, compensation or coverage bridge. Hard offer refusals are enumerated in the D52 gate matrix. |
| V1-b | Price increase, cycle change, composition change or payment method change (D35): staff ends the current agreement and creates a new one (sequencing in D14). |
| D14 | End and recreate (approved 2026-11-15): staff picks the end mode, SCHEDULED (S11 at the end of the paid period, with a coverage gap until the new authorization) or IMMEDIATE (S52 now, no automatic refund, staff compensates by hand). A new CARD agreement may be OFFERED while the old payer is `CANCEL_SCHEDULED`, but it can be authorized only once the old agreement is `ENDED`. A new MANUAL agreement cannot be offered until then (D34). |
| D15 | Customer-requested pause on an agreement is refused (`AGREEMENT_PAUSE_NOT_AVAILABLE`), approved 2026-11-15. |
| D16 | CARD only (D36): the paid-signups freeze (HOS-1749) also blocks agreement authorization (`NEW_PAID_SIGNUPS_FROZEN`), approved 2026-11-15. The offer and its link stay valid; the customer retries once the freeze lifts. |
| D17 | (P4, approved 2026-11-15) CARD only (a MANUAL version has no grace days, D29): grace days must be shorter than the cycle length in days; wizard and server refuse otherwise. |
| D18 | (P5 + P11, approved 2026-11-15) Any double Tourist VIP payment is blocked at signing: a tourist line next to a VIP-inheriting line (inside or outside the agreement) is refused (AC-1.9), and a live tourist subscription blocks an agreement whose line inherits VIP (AC-1.7). |
| V1-c | First charge declined: the payer follows the normal S16 path to `CHARGE_DECLINED`, propagated to the children. |
| V1-d | Superseded by D19 (courtesy) and D20 (add-ons), same content, now owner-approved. |
| D19 | (P6, approved 2026-11-15) No staff courtesy on an agreement in V1, neither on the payer nor on any child: refused with `AGREEMENT_COURTESY_NOT_AVAILABLE`, and the admin hides the action for those rows. Deferred to HOS-2226. Staff workaround: a price-decrease version (D5). |
| D20 | (P7, approved 2026-11-15) No add-ons on children: purchase refused with `AGREEMENT_ADDONS_NOT_AVAILABLE`; staff puts the benefit in the private plan. P7b: an existing USER-scope add-on bought through another (non-agreement) title stays alive and keeps charging, but does NOT extend to agreement verticals (only the private plan governs those). No automatic cancel. Staff includes add-ons in the negotiation as complements of the private plan (D39), which sells nothing on top of the agreement. |
| D21 | (P8, approved 2026-11-15; D52 navigation clarification) The public signed-link page shows the customer's TRADE NAME (nombre comercial, never the first name), each line (vertical + private plan name, complements by name, D39), free items (D40), amount and cycle. CARD adds link expiry, empty required MercadoPago email (D31) and its authorization button; MANUAL adds last payable day and how to pay (D30), with no MercadoPago button or email field. A neutral sign-in link may lead to the protected response panel; no public customer-response mutation. Never stored email, tax id, staff notes, entitlement detail or existing titles. Used/expired/regenerated links show only a generic invalid-link message, no agreement data. |
| D22 | (P9, approved 2026-11-15) CARD only (a MANUAL link is never consumed, D43): dedicated email `billing.agreement-link-used` to the account email when a signed link was consumed and the agreement is authorized (activated): date, agreement name, "if you don't recognize this, contact us". It cannot say who paid: MP returns `payer_email` empty on preapproval reads and `declared_payer_email` is never identity. Link consumption is known from `agreement_link`. Locales es/en/pt. |
| D23 | (P10, revised 2026-11-15) Analytics events of an agreement are always the agreement's own: only the payer emits billing facts, with subscription class `ACUERDO` and `vertical` OMITTED (not null). Children emit NO billing facts at all (no activation, cancel scheduled, cancelled, grace, suspension, recovery, charge credited/rejected). Every payer fact carries two informational properties: `agreement_verticals` (the agreement's line verticals, sorted ascending and comma-joined, e.g. `accommodation,partner,venue`) and `line_count` (integer). Consequence accepted by the owner: agreement verticals do not appear in per-vertical analytics counts; filter by class ACUERDO and `agreement_verticals` contains X. Per-vertical revenue split stays out of scope (V2); a revenue dashboard is a separate follow-up. Detail in "Analytics (D23)". |
| D24 | (approved 2026-11-16) Staff revocation S36 on an agreement payer is allowed and automatically refunds the payer's last credited charge in full (the whole multi-vertical charge), exactly as S36 does for a normal subscription (`revocation-reading.ts:24-43`: the preview shows the payment and `requestsRefund: true`); the preview shows the refund amount before staff confirms. For a MANUAL agreement the refund stays unsettled (`REQUESTED`) until staff returns the money by hand and settles it (D37). S52 IMMEDIATE stays the no-refund termination (D14). Children are forced terminal as in AC-6.13. Detail in AC-6.16. |
| D25 | (approved 2026-11-16) Every staff act on an agreement payer or its children requires `BILLING_MANAGE_AGREEMENTS` (D46) IN ADDITION to the act's usual permission: S36 revoke with refund (D24), staff S11 and direct cancel through ACC_8, S52 end, realign, abandon/apply, withdraw/replace, link issue/revoke, registering or declaring unpaid a manual payment, and any other admin endpoint touching an agreement. Any actor without it gets 403, and the admin hides those actions from users without it. Detail in AC-10.3. |
| D26 | (approved 2026-11-16) Once the customer has a live agreement tourist child (pending authorization included), a standalone purchase (S1 checkout, manual start, or a plan change through `startSuccession`) of a plan whose version `inherits_tourist_vip` is refused with 422 and the same reason and spirit as D18 at signing (`AGREEMENT_TOURIST_VIP_REDUNDANT`): the customer would pay twice for Tourist VIP, and `cancelInheritedTouristVips` never cancels an agreement child. Detail in AC-7.10. |
| D27 | (approved 2026-12-25) Agreements are paid by CARD (MercadoPago) or MANUAL (transfer or cash), from V1. The method is a term of the agreement version, chosen in the wizard's charging step, and applies to all lines, Partner included. `plan_version.payment_methods` of the private plans is never read inside an agreement. The setting `billing.partnerCardCharging` does not exist (replaces P and D6). |
| D28 | (approved 2026-12-25; issuance amended by D52) MANUAL: the payment IS the acceptance. A blocker-free offer opens the first installment; an offer waiting for existing titles defers it until readiness (AC-21.3). The customer then sees how to pay and the agreement activates only when staff registers payment. A navigation/interest button never activates it. |
| D29 | (approved 2026-12-25) MANUAL calendar: every installment opens on the 1st and is payable from the 1st to the 10th; with no registered payment the agreement is SUSPENDED on the 11th. Always whole installments, never prorated. The entry day is the day staff registers the first payment, Argentina time (`America/Argentina/Buenos_Aires`). Entry 1-14: the next installment is in the following cycle month; entry 15-31: one month later. It applies to agreements here; Partner and the other manual signups follow in HOS-3251. |
| D30 | (approved 2026-12-25) "How to pay" is ONE text in platform settings, edited with `BILLING_MANAGE_AGREEMENTS` (D46), shown on the link page and in My account. Empty means today's copy ("the team sends you the details"). |
| D31 | (approved 2026-12-25) CARD: the MercadoPago email is REQUIRED and typed by the customer. It starts empty on the link page (D21); in My account it is prefilled with the last MercadoPago email that worked and, if none, the account email, and stays editable. It reuses the checkout's field and rejection notices. An agreement's email is NOT remembered for other purchases. While a checkout is already pending, the page and the card offer it first, with no field (AC-3.18, AC-4.18). |
| D32 | (approved 2026-12-25) Pressing "Authorize" again with a different MercadoPago email REPLACES the pending attempt, as S1 does, from My account and from the link. |
| D33 | (approved 2026-12-25) Referrals: the payer's first payment (a card charge, or a registered manual payment, the latter for agreements ONLY) qualifies the customer's referral with today's hold (second payment or 30 days). Other manual subscriptions do not change. The agreement customer gets no referee discount and cannot refer while the agreement is the only title: the link is not shown, new signups with already shared codes do not count, and the history and banked months stay visible and are kept. Detail in US-13. |
| D34 | (approved 2026-12-25) A new MANUAL agreement is REFUSED until the previous one is `ENDED`. Offering while the old payer is `CANCEL_SCHEDULED` (D14) is CARD only. |
| D35 | (approved 2026-12-25) Changing the payment method of a live agreement is end and recreate (V1-b). While `OFFERED`, replacing the offer may change it. |
| D36 | (approved 2026-12-25) The paid-signups freeze (D16) and the cap (D10) are CARD only: neither blocks offering nor registering a MANUAL agreement. |
| D37 | (approved 2026-12-25) Revoking a MANUAL agreement (D24) leaves the refund unsettled (`REQUESTED`) until staff settles it: staff transfers the money by hand and closes it with the existing external settlement. |
| D38 | Replaced 2026-12-26 by D45 (the default is now YES). |
| D39 | (approved 2026-12-25) Complements: staff adds existing add-ons, with a quantity, to a line; they are folded into the PRIVATE PLAN (D20 stands). Quantities add to limits. Featured means all listings of that vertical while the agreement lasts. The customer sees the complements by name. Detail in US-14. |
| D40 | (approved 2026-12-25) Free items: free text lines on the agreement, shown to the customer on the link page and in My account (the PDF is HOS-3250). The team fulfils them; the system tracks nothing. Detail in US-14. |
| D41 | (approved 2026-12-25) The CRM feed (HOS-2780) reports the COMPLETE agreement (verticals and payments) from V1: an additive extension of contract v1, plus work on the CRM side, both ready before the first agreement is created in production. Detail in US-15. |
| D42 | (approved 2026-12-25) An open MANUAL installment is a pending item in My account, one per agreement. |
| D43 | (approved 2026-12-25) The signed link serves agreements only (no generic mechanism). For MANUAL it is read-only and never consumed. |
| D44 | (approved 2026-12-26) An agreement gets, from V1, the same automatic notices as a subscription bought separately, by CARD and by MANUAL: one per agreement, on the payer, never one per child. Notices that no vertical has today (price review, proposal expiry) stay out (V2). Detail in US-16. |
| D45 | (approved 2026-12-26, replaces D38) A feature added to a public plan also goes, BY DEFAULT, to the private plans based on it. A launch may exclude them, explicitly and with a reason. Every customer with a running agreement on an affected private plan gets one email that says what was added. The change only adds or raises: it never removes a feature nor lowers a limit. A private plan stores its public plan of origin. Detail in US-17. |
| D46 | (approved 2026-12-26) Access is decided by the permission `BILLING_MANAGE_AGREEMENTS`, never by role. It is seeded to SUPER_ADMIN only. Granting it later to another role or user is a data change and needs no code. Detail in AC-10.5 and AC-10.6. |
| D47 | (decided by the team on the owner's delegation, 2026-12-26) The customer is never asked to create an account. A proposal needs none. An agreement needs a `users` row: staff picks an existing account or, when that email has none, the offer creates an unclaimed one (HOS-354) in its own transaction. The customer can pay without ever claiming it. Detail in US-18. |
| D48 | (approved 2026-12-26) Partner is an ordinary child, listed wherever the children are. The wizard starts with a Partner line that staff can remove. It is a UX default, not a rule of the server. |
| D49 | (approved 2026-12-26) A private plan's own limit of 0 is a value staff chose, not a missing one. When a public launch raises that limit, the 0 is kept, like any own value below the old public one. If the old public value was also 0, staff lowered nothing, and the 0 rises to the new value. Detail in US-17. |
| D50 | (owner, 2026-12-30, M1) A current unanswered INITIAL offer blocks all new uncovered publication and every new free-trial start, across all verticals. Existing coverage and publication remain subject to their usual limits. Offer three choices: accept, request an adjustment, or continue without an agreement. Adjustment keeps the offer and block alive; confirmed continuation safely withdraws with a customer-specific reason. Expiry or staff withdrawal releases the block, but never auto-publishes claim drafts. |
| D51 | (owner, 2026-12-30, M2) First activation presents a highlighted welcome once, for CARD and MANUAL; its included benefits, published items and per-vertical next actions remain available in My account. |
| D52 | (owner, 2026-12-30, M3; round 2 resolved) Existing standalone subscriptions, scoped add-ons and grants are warnings at offer/preview/replacement, blockers at authorization/first MANUAL payment. Interest creates no charge or cancellation. Staff schedules existing plans to end. Notify readiness once per version with or without interest. The offer clock uses linkExpiryDays, runs only while unblocked and restarts fully on every release; live pending attempt windows defer expiry until after S3. No grace bridge; HOS-2226 owns succession. Public links reveal no existing billing. See the operational policy below. |
| D53 | (owner, 2026-12-30, M4) The banked-month mail for AGREEMENT_ONLY says it can apply later to a monthly subscription or a trial, in es/en/pt; it never promises application to the agreement. |
| D54 | (owner, 2026-12-30, M5) Business metrics count agreement money once, on the payer, in Agreements; children contribute zero, labelled Via agreement, never unpriced or independent signups/losses. Paid trial conversion follows the payer. Reuse F7.39a-d; splitting revenue between verticals remains HOS-3515. |
| D55 | (owner, 2026-12-30, M6) S41 also closes a provider-cancelled CARD agreement attempt with no payment fact: payer and children become CHARGE_DECLINED, INITIAL and agreement remain OFFERED, one customer notice permits retry. Never close a child independently or invent a rejected charge. |

### User Stories & Acceptance Criteria

**CARD and MANUAL.** US-3, US-4 and every criterion that names a preapproval, a checkout, a
provider call or an `APPLYING` version describe a CARD agreement; US-12 holds the MANUAL
counterpart (offer, first installment, link page, calendar, unpaid, decrease, ending, receipts).
Criteria about the children, refusals, grants, limits, visibility and permissions apply to both
methods unless they say otherwise.

#### US-1: Staff builds and offers an agreement

**As** staff with `BILLING_MANAGE_AGREEMENTS`, **I want** a 4-step wizard (customer, verticals,
charging, review), **so that** I can offer one negotiated price for several verticals, paid by card
or manually.

- **AC-1.1** **Given** staff with `BILLING_MANAGE_AGREEMENTS`, a customer, existing or new
  (US-18), with no `OFFERED` agreement, one or more
  lines whose plan versions are current PRIVATE versions of the line's vertical, no hard
  offer refusal in the D52 matrix, a payment method and, for CARD, a per-charge amount
  between `PROVIDER_AMOUNT_FLOOR_MINOR` and the configured cap, **When** the wizard is submitted,
  **Then** one `agreement` (`OFFERED`) and one `agreement_version` (`version_number = 1`,
  `OFFERED`, `change_kind = 'INITIAL'`, its `payment_method`) with its immutable lines and free
  items exist, and the act is audited as administrative action `ACC_28`. CARD writes no
  subscription until the customer authorizes (AC-3.2); a MANUAL offer with no activation blockers
  also creates the payer, children and first installment (AC-12.4). With warnings it stores
  terms only, deferring issuance until readiness (AC-21.3).
- **AC-1.2** **Given** an actor without `BILLING_MANAGE_AGREEMENTS`, **When** any
  `/api/v1/admin/billing/agreements*` endpoint is called, **Then** it answers 403
  `FORBIDDEN`, and the admin menu entry Billing -> Agreements is not rendered.
- **AC-1.3** **Given** a CARD offer with a per-charge amount above the cap or below the provider
  floor (`PROVIDER_AMOUNT_FLOOR_MINOR`, ARS 15), **When** the amount field loses focus in the
  charging step, **Then** the field shows `admin-billing.agreements.wizard.amountOutOfRange`
  (floor and cap interpolated) and "Next" is disabled; **and When** the same payload reaches the
  server, **Then** 422 `VALIDATION_ERROR`, `reason: 'AGREEMENT_AMOUNT_OUT_OF_RANGE'` (the
  top-level `error.reason`, as every `reason` in this spec, "API Design"). A MANUAL amount only
  has to be greater than zero and fit the column; neither the floor nor the cap applies (D36,
  AC-12.8).
- **AC-1.4** **Given** customer C with agreement A1 in `OFFERED`, **When** staff submits
  a new agreement for C, **Then** the API answers 409 `ALREADY_EXISTS`, `reason:
  'AGREEMENT_ALREADY_OFFERED'`, `details.existingAgreementId = A1`, and C's `agreement` and
  `agreement_version` row counts are unchanged. **Given** C with no `OFFERED` agreement and
  agreement A2 in `ACTIVE` whose payer is `ACTIVE`, `GRACE_PERIOD` or `SUSPENDED`, **When** a new
  agreement is submitted, **Then** 409 `ALREADY_EXISTS`, `reason: 'AGREEMENT_ALREADY_LIVE'`,
  `details.existingAgreementId = A2`, nothing written. **Given** A2's payer is
  `CANCEL_SCHEDULED`, **Then** a CARD submission succeeds with 201 (AC-8.7, D14) and a MANUAL one
  answers 409 `ALREADY_EXISTS`, `reason: 'AGREEMENT_PREVIOUS_NOT_ENDED'`,
  `details.previousAgreementId = A2`, nothing written (D34). **Given** two concurrent submissions
  for C that both pass the service check, **Then** exactly one is 201 and the other hits
  `uq_agreement_one_offered_per_customer` and answers the same 409 `AGREEMENT_ALREADY_OFFERED`
  (never 500).
- **AC-1.5** **Given** a vertical where the customer holds a live permanent grant, **When** a
  line is previewed or offered, **Then** it remains selectable and `warnings` lists each grant
  as an `AgreementBlockingRowSchema` row with `kind: 'PERMANENT_GRANT'`. **When** authorization
  or first MANUAL registration is attempted before removal, **Then** 409
  `AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT`, with `details.blocking` only in authenticated tiers.
- **AC-1.6**: removed 2026-12-25 (D27).
- **AC-1.7** (offer-time exclusion: children of the customer's OWN agreement whose payer is
  `CANCEL_SCHEDULED` are not blocking at offer or preview, so the end-and-recreate sequence of
  D14 can re-offer the same verticals by CARD; a MANUAL offer is refused earlier, AC-1.4, D34;
  authorize still refuses until that agreement is `ENDED`, AC-3.9. Authorize-time exclusion: the
  children of the version being authorized, created by an earlier press, are never blocking,
  AC-3.10.) **Given** a customer with a standalone blocking subscription in a chosen vertical,
  **When** the verticals step loads, is previewed or submitted, **Then** that vertical stays
  selectable and the server reports a warning, not a 409, listing every activation-blocking row as
  an `AgreementBlockingRowSchema` row (`{ kind: 'SUBSCRIPTION', id, vertical, status,
  paymentMethod }`, "API Design"). When the step loads, before any terms exist, the rows come from
  `GET /customers/:userId/eligibility`, evaluated over every vertical by the same
  `findAgreementBlockers`; the browser never rebuilds the rule. The D52 classifier separates
  warnings from hard offer refusals. A live tourist PRINCIPAL outside the proposed lines remains
  a hard VIP refusal when a line inherits VIP (D18). A live `COMPLEMENTO` (add-on) of the customer
  is an activation blocker and an offer warning by its add-on SCOPE, never by `subscription.vertical`: every `COMPLEMENTO` row
  carries the vertical of the title it was bought through, even for a USER-scope add-on
  (`purchase-addon-complement.ts:42`), so that column says nothing about what the add-on targets.
  The `COMPLEMENTO` blocks when its `addon_instance` (`complement_subscription_id` = the row,
  `addon-product.dbschema.ts:125`) anchors an `addon_version` (`addon_instance.addon_version_id`,
  `:107`) whose `scope_type` (`addon-catalog.dbschema.ts:72`, values `ADDON_SCOPE_TYPES`, `:28`)
  is `VERTICAL_SUBSCRIPTION` with a target subscription (`addon_instance.target_id`,
  `addon-product.dbschema.ts:115`) in a line's vertical, or `LISTING` with a target listing of a
  line's vertical (the same resolution as `placementOf`, `addon-sources.ts:95-120`), so no
  vertical add-on survives into an agreement (D20). A live `USER`-scope add-on is NEVER blocking,
  whatever vertical its `COMPLEMENTO` row carries (D20 P7b keeps it alive without extending it to
  agreement verticals). `warnings` at offer and `details.blocking` at activation list such a row with the `COMPLEMENTO`'s id as `id`
  and the line `vertical` it targets.
- **AC-1.8** **Given** the charging step with CARD chosen, **When** it opens, **Then** grace days
  default to `billing.agreementDefaults.defaultGraceDays`; **and When** grace days are not lower
  than the cycle length in days, **Then** 422 `reason: 'AGREEMENT_GRACE_NOT_BELOW_CYCLE'` (D17).
  The cycle length is the shortest possible cycle, `AGREEMENT_CYCLE_MIN_DAYS` (monthly 28, annual
  365; see "Settings"): grace days must be at most 27 for a monthly agreement and at most 364 for
  an annual one; 28 (monthly) and 365 (annual) are refused. With MANUAL chosen the step shows no
  grace field, only the calendar of D29 (payable from the 1st to the 10th, suspended on the
  11th), and a MANUAL request that carries `graceDays` is refused with 400 `VALIDATION_ERROR`.
- **AC-1.9** **Given** a tourist line and any other line whose plan version has
  `inherits_tourist_vip = true`, **When** submitted, **Then** 422
  `reason: 'AGREEMENT_TOURIST_VIP_REDUNDANT'`. **Also given** a tourist line and a live
  PRINCIPAL outside the agreement whose plan version has `inherits_tourist_vip = true`,
  **When** previewed, submitted or authorized, **Then** the same 422 with
  `details.inheritingSubscriptionId` (the customer would pay for VIP it already gets, and the
  VIP sweep would target the tourist child) (D18).
- **AC-1.10** (D27, payment method) **Given** the charging step, **When** staff chooses "Card
  (MercadoPago)" or "Manual (transfer or cash)", **Then** the choice applies to every line, is
  stored in `agreement_version.payment_method` and is shown in the review step, in the agreement
  detail and to the customer. **Given** a line, Partner included, whose private plan version
  lists only the other method in `payment_methods`, **Then** the offer succeeds: that column is
  never read inside an agreement (AC-12.3). **Given** a submitted body without a payment method,
  **Then** 400 `VALIDATION_ERROR`.
- **AC-1.11** (prefilled wizard) **Given** prefilled data (customer, existing or new, trade name,
  lines, complements, free items, method, amount, cycle), **When** the wizard opens with it, **Then**
  every field is
  editable, nothing is written until "Offer", and the submission runs exactly the validations of
  `POST /`. The source of the data (a proposal) belongs to HOS-3250.
- **AC-1.12** (Partner line, D48) **Given** a new agreement for a customer with Partner free,
  **When** the verticals step opens, **Then** it has a Partner line, marked as suggested, with no plan
  chosen, which I can complete or remove; if I remove it, the agreement is offered without Partner.
  **Given** Partner is blocked for that customer, or the wizard was prefilled, or I am replacing an
  offer, **When** the step opens, **Then** no Partner line is added.
- **AC-1.13** (Partner profile) **Given** a Partner line and a customer with no Partner profile (no
  `partners` row with that `owner_user_id`), **When** I open the verticals step or the agreement
  detail, **Then** the line and the detail show a notice, and the offer is not blocked.

#### US-2: Staff defines reusable private plans

**As** staff with `BILLING_MANAGE_AGREEMENTS`, **I want** to create a private plan "based on plan
X" and edit its keys, **so that** the agreement grants exactly what was negotiated and I can reuse it.

- **AC-2.1** **Given** a base plan version, **When** a private plan is created from it, **Then**
  a `plan` with `visibility = 'PRIVATE'`, `role = NULL` and one `plan_version` (`current`,
  `sellable`, `visibility = 'PRIVATE'`) exist, with `origin_plan_id` set (AC-2.11), with the base
  entitlements and limits copied and the edits applied, and no `billing_option` row. Every column
  follows the "Private plan fields" table (copied, editable or fixed).
- **AC-2.2** **Given** a PRIVATE current sellable version, **When** the public catalog, the trial
  ratchet, the Tourist VIP pick, subscribe-destination, trial start, plan migration (sources,
  targets and increases), cycle price, partner setup, the admin public-plan catalog
  (`readAdminPlanCatalog`, which feeds the plan publisher and the permanent grant picker), the
  publication validation, the integration catalog and the MCP plan prices list or validate plan
  versions, **Then** it never appears and never affects a PUBLIC plan's validation (a PUBLIC
  rank-0 publish is not a duplicate of a private one); **and When** `findPlanVersion({ id })`
  reads it by id, **Then** it IS returned.
- **AC-2.3** **Given** any plan, **When** an `UPDATE` changes `plan.visibility` or
  `plan_version.visibility`, **Then** the database raises.
- **AC-2.4** **Given** a private plan version used by customer A's agreement, **When** staff
  builds customer B's agreement, **Then** the same version can be chosen.
- **AC-2.5** **Given** a PRIVATE plan version, **When** a `billing_option` is inserted for
  it, **Then** the database raises.
- **AC-2.6** **Given** a PUBLIC current sellable plan version, **When** a PRIVATE one of the same
  vertical and the same `rank` is inserted current and sellable, **Then** no unique violation.
- **AC-2.7** **Given** a base version with `trial_days = 10`, `allows_pause = true` and a metered
  entitlement with `trial_quota = 3`, **When** a private plan is created from it, **Then** the
  private version stores `trial_days = 0`, `allows_pause = false` (D15), the base's `grace_days`
  (ignored inside an agreement, D9), `rank = 0`, and the metered entitlement with its edited
  `plan_quota` and `trial_quota = 0`, and `payment_methods` with its column default `['CARD']`
  (ignored inside an agreement, D27); a request that sends `trialDays`, `allowsPause`,
  `graceDays`, `rank`, `trialQuota` or `paymentMethods` is rejected with 400 (closed request
  schema, the fields do not exist in it).
- **AC-2.8** **Given** a private plan P whose current version V1 anchors a live child, **When**
  staff publishes a new version through `POST /private-plans/:planId/versions`, **Then** in one
  transaction V1 gets `current = false` and the new V2 is inserted `current = true`; the child
  keeps its anchor to V1; an `OFFERED` agreement version whose line names V1 stays
  authorizable; new offers can only pick V2 (`AGREEMENT_LINE_NOT_CURRENT` for V1).
- **AC-2.9** **Given** a plan with slug `hotel-group-a` in vertical `accommodation`, **When** a
  private plan with the same slug is created in that vertical, **Then** 409 `ALREADY_EXISTS`,
  `reason: 'PRIVATE_PLAN_SLUG_TAKEN'`, nothing written; the same slug in another vertical
  succeeds. **Given** `POST /private-plans/:planId/versions` on a PUBLIC plan, **Then** 404
  `NOT_FOUND` (ACC_28 never writes a public plan).
- **AC-2.10** (seventh review minor 5, concurrent publish) **Given** one private plan, **When** staff
  sends two `POST /private-plans/:planId/versions` calls at once, **Then** the `plan` row
  lock serializes them: both answer 201 and exactly one version of the plan is `current`; a 23505
  on `uq_plan_version_one_current_per_plan` (unreachable under the lock) answers 409
  `reason: 'PRIVATE_PLAN_CONCURRENT_PUBLISH'`, never 500. Rule: "Versioning" under "Private plan
  fields".
- **AC-2.11** (D45, origin) **Given** a version of PUBLIC plan X as base, **When** a private plan is
  created from it, **Then** `plan.origin_plan_id = X`; **given** the base is itself a PRIVATE plan,
  **Then** the
  new plan copies that base's `origin_plan_id`, so the origin is always a PUBLIC plan. What
  happens when plan X gains a feature later is US-17.
- **AC-2.12** (acts that take a plan version by id) **Given** a PRIVATE plan version, **When**
  staff sends it as the floor of a permanent grant (S13), as a plan migration source or target,
  or to the cycle price act (ACC_19), **Then** the act answers 422 `VALIDATION_ERROR`,
  `reason: 'PRIVATE_PLAN_VERSION_NOT_ALLOWED'`, and writes nothing, never 500 from the database trigger of AC-2.5.

#### US-3: Customer authorizes from My account (CARD)

- **AC-3.1** **Given** an `OFFERED` CARD version, **When** the customer opens
  `/{lang}/mi-cuenta/suscripcion/`, **Then** an "Agreed plan" card shows the verticals with their
  plan names and complements, the free items, the price, the cycle, the MercadoPago email field
  (AC-3.18) and an "Authorize" button. The MANUAL card is AC-12.14.
- **AC-3.2** **Given** that card, **When** "Authorize" is pressed, **Then** one payer (`ACUERDO`,
  `CARD`, `PENDING_AUTHORIZATION`) and one child per line (`PRINCIPAL`, `AGREEMENT`,
  `PENDING_AUTHORIZATION`, `succeeds_id` NULL, authorization window NULL) are committed together,
  a preapproval is created with `amount = version amount`, `everyMonths = 1 | 12`, reference =
  payer id, `payer_email` = the typed email (AC-3.18), no `start_date` and no `free_trial`, and
  the browser is redirected to the checkout.
- **AC-3.3** **Given** an `OFFERED` CARD version, **When** it is authorized by two concurrent or
  repeated presses (either path) with the same payer email, **Then** exactly one payer and one
  preapproval exist for the version, never two. **While** the first press's creation is in flight
  (its `PREAPPROVAL_CREATE` key is open during the provider call, step 6), the other press answers
  409 `ALREADY_EXISTS`, `reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS'` (the open-key rule S1 applies,
  `resolve-live-commitment.ts:422`); **once** the first creation completed, a later press reuses
  the payer and returns the same checkout URL (`reused: true`), also when it carries no email
  ("Continue to MercadoPago", AC-3.18, AC-4.18); with a different email it replaces the attempt
  (AC-3.17). **Client rule (the single definition; the card and the link
  page both apply it):** on a 409 `PREVIOUS_ATTEMPT_IN_PROGRESS` or `PREVIOUS_ATTEMPT_CLOSING`
  (AC-5.6) the island retries the same authorize call once after about 2 seconds; if that answers
  the same 409, it shows the "processing" state (`billing.agreements.processing.title`, the
  reason's line `billing.agreements.errors.<reason>` and a `billing.agreements.processing.retry`
  button that repeats the call), never the "blocked" state.
- **AC-3.4** **Given** a version that is no longer `OFFERED` (or any `DECREASE` version),
  **When** authorize is called with it, **Then** 409 `ALREADY_EXISTS`,
  `reason: 'AGREEMENT_VERSION_NOT_OFFERED'`, `details.offeredVersionId` (or `null`).
- **AC-3.5** **Given** the paid-signups freeze is on, **When** authorize is called, **Then**
  409 `NEW_PAID_SIGNUPS_FROZEN`, and the version and link stay valid for a later retry (D16).
- **AC-3.6** **Given** an agreement of another customer, **When** authorize is called,
  **Then** 404 `NOT_FOUND`.
- **AC-3.7** **Given** the customer has a blocking subscription, scoped complement or permanent grant,
  whether it predates or follows the offer, **When** authorize or first MANUAL payment registration
  is called, **Then** 409 (on the link path with
  the generic reason of AC-4.12 and no list)
  `AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION` (or `_HAS_PERMANENT_GRANT`) with the blocking
  list, and nothing is written.
- **AC-3.8** **Given** an agreement that is `ENDED` or `WITHDRAWN`, **When** authorize is
  called, **Then** 409 `reason: 'AGREEMENT_NOT_LIVE'`.
- **AC-3.9** **Given** the customer has another agreement whose status is not `ENDED` or
  `WITHDRAWN` (for example an `ACTIVE` one whose payer is `CANCEL_SCHEDULED`), **When**
  authorize is called on either path, **Then** 409 `reason: 'AGREEMENT_PREVIOUS_NOT_ENDED'`,
  `details.previousAgreementId` (on the link path, the generic reason of AC-4.12 and no details), and nothing is written, even when the verticals do not
  overlap (D14; without it AG2 would hit `uq_agreement_one_active_per_customer` at activation
  while the provider already charges).
- **AC-3.10** (B1) **Given** an `OFFERED` version whose first "Authorize" press already committed
  its payer and children (`PENDING_AUTHORIZATION`, live statuses), and no other blocking
  subscription, **When** "Authorize" is pressed again on either path (double click, second tab,
  link after My account) with the same payer email or, once the checkout is pending, with none, **Then** `findAgreementBlockers({ at:
  'AUTHORIZE' })` does not count those children and step 4 resolves the payer: the same checkout
  URL once the first creation completed, 409 `PREVIOUS_ATTEMPT_IN_PROGRESS` while it is in flight
  (AC-3.3, AC-4.5); a re-mint after a rejected creation, the replacement on a changed email
  (AC-3.17) and the `CREATION_NOT_APPLIED` replacement are reached the same way. **Given** the
  same pending payer, a line whose plan version has `inherits_tourist_vip = true` and no tourist
  line, plus a genuine blocker that appeared after the first press (a live tourist PRINCIPAL of
  the customer, D18; a live PRINCIPAL in a LINE vertical cannot be the fixture, because the
  pending child already occupies `uq_subscription_commitment_origin` for that `(user, vertical)`,
  `subscription.dbschema.ts:193-197`), **Then** 409 `AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION`
  listing only that tourist row (never this version's own children), and nothing is written.
- **AC-3.11** **Given** customer C with agreement A1 `ACTIVE` whose payer is `CANCEL_SCHEDULED`
  and agreement A2 `OFFERED`, **When** `GET /api/v1/protected/billing/agreements/mine` is
  called, **Then** the response parses against `AgreementsMineResponseSchema` with two entries:
  A1 (`status: 'ACTIVE'`, payer `CANCEL_SCHEDULED` with its `serviceEndsAt`, `authorize: null`)
  and A2 (`status: 'OFFERED'`, `authorize: { allowed: false, reason:
  'AGREEMENT_PREVIOUS_NOT_ENDED', previousAgreementId: A1 }`); the card renders A2's
  "Authorize" disabled with the A1 end date. After A1 is `ENDED`, A1 is no longer listed and
  A2 carries `authorize: { allowed: true }`.
- **AC-3.12** **Given** an `OFFERED` CARD version and, after the offer, `maxChargeMinor` lowered
  below its amount, or a live PRINCIPAL outside the agreement whose plan inherits Tourist VIP
  next to its tourist line, **When** authorize is called on either path, **Then** 422
  `VALIDATION_ERROR` with `reason` `AGREEMENT_AMOUNT_OUT_OF_RANGE` or
  `AGREEMENT_TOURIST_VIP_REDUNDANT` respectively (on the link path, the generic 409 of AC-4.12),
  nothing written and no link consumed; the offer
  stays `OFFERED` (staff withdraws or replaces it).
- **AC-3.13** **Given** any authorization of an `ACUERDO` payer (My account, signed link, or a
  creations-sweep recreation), **When** the preapproval is created, **Then** its `back_url` is
  `${HOSPEDA_SITE_URL}/{lang}/acuerdo/resultado/` with no query parameter, where `{lang}` is
  the link's `locale` on the LINK path and the customer's account locale on the SESSION and
  sweep paths (`es` when absent or unsupported); it never points to
  `/es/mi-cuenta/suscripcion/?subscription=`.
- **AC-3.14** (minor 8) **Given** a customer with a live payer, its children and a paying
  non-agreement PRINCIPAL in another vertical, **When** the existing own-subscriptions read
  (`readOwnSubscriptions`, `read-own-plan-state.ts:98`, behind `read-mine.ts`;
  `OwnSubscriptionsResponseSchema`) runs, **Then** it returns only the non-agreement PRINCIPAL:
  neither the payer (class `ACUERDO`) nor any child (`payment_method = 'AGREEMENT'`, excluded by
  an explicit filter, not only by the missing billing option) appears in the generic list
  rendered by `MySubscriptions.astro`, the response still parses against the UNCHANGED schema
  (`paymentMethod: z.enum(['CARD', 'MANUAL'])`), and the payer and children are shown only inside
  the "Agreed plan" card fed by `GET .../agreements/mine`. What the other consumers of that read
  show is AC-3.20.
- **AC-3.15** (seventh review M2, dry run) **Given** an `OFFERED` agreement and a customer whose
  earlier attempt is `CHARGE_DECLINED` with its preapproval already `cancelled` (a historical row
  `findDeclinedWithProviderLinks` keeps returning), **When** `GET .../agreements/mine` or
  `POST /resolve` runs, **Then** the entry carries `authorize: { allowed: true }` and resolve
  answers `state: 'AUTHORIZABLE'`, with zero provider calls; neither ever answers
  `PREVIOUS_ATTEMPT_CLOSING`, which only the real authorize returns. Rule: "Authorize dry run"
  under "Authorization flow".
- **AC-3.16** (seventh review minor 10) **Given** an `ACTIVE` agreement whose `DECREASE` version
  is `APPLYING`, **When** `GET .../agreements/mine` is called, **Then** `version` is the `ACTIVE`
  version (the amount still charged) and `pendingVersion` is `{ amountMinor: <APPLYING amount>,
  status: 'APPLYING' }`; with no `APPLYING` version, and for every `OFFERED` entry,
  `pendingVersion` is `null`.
- **AC-3.17** (D32, changed email) **Given** an `OFFERED` CARD version whose pending payer P1 has
  a created checkout declared with email A, **When** authorize is called on either path (My
  account or link) with another email B (compared trimmed and case-insensitive), **Then**, after
  the same refusals as any authorize, the act reads P1's preapproval outside any transaction;
  **given** its reference is P1's id and its status is `pending` or `cancelled`, **Then** in ONE
  transaction P1 and its children become `ABANDONED` (S39 payer variant, S43) with the
  cancellation decision recorded, and a new payer P2 with declared email B, its children and its
  creation key are inserted; after commit P1's preapproval is cancelled (`ATTEMPT_REPLACED`; a
  failed cancel is retried by the sweep) and P2's is created with reference = P2's id. The
  version never has two live payers. **Given** any other status (for example `active`: the
  customer already authorized P1) or another reference, **Then** 409 `reason:
  'COMMITMENT_TAKEN'`, nothing written, and P1's activation proceeds. **Given** P1's creation is
  still in flight, **Then** 409 `PREVIOUS_ATTEMPT_IN_PROGRESS` (AC-3.3). **Given** P1 changes
  between that provider read and the locks (its status, `provider_link` or newest key), **Then** 409
  `PREVIOUS_ATTEMPT_IN_PROGRESS` and nothing is written. **Given** no email in the body, **Then** the
  attempt is never replaced: P1's stored checkout is returned (AC-3.18). **Given** P1's creation
  was rejected by the provider, **Then** nothing is replaced: the same payer is re-minted and its
  `declared_payer_email` becomes the newly typed one.
- **AC-3.18** (D31, payer email in My account) **Given** the card of a CARD offer with no pending
  checkout, **Then** the MercadoPago email field is required and editable, prefilled with the remembered email of the
  account (`users.last_successful_payer_email`, `useRememberedPayerEmail`) and, if there is none,
  with the account email. **When** it is empty or malformed, **Then** the field shows
  `billing.checkout.signup.payerEmail.invalid` and nothing is sent; a protected authorize body
  with a malformed `payerEmail` answers 400 `VALIDATION_ERROR`, and one without it in this state
  answers 422 `VALIDATION_ERROR`, `reason: 'PAYER_EMAIL_REQUIRED'`, with nothing written, sent or
  consumed; on that reason the card leaves "Continue to MercadoPago" and shows the email field empty.
  **Given** a pending checkout (the payer is `PENDING_AUTHORIZATION`, its creation was applied and its
  window is open: `payer.checkoutPending`), **Then** the card shows no email field but "Continue to
  MercadoPago", which sends no email and gets the stored checkout, and "Use another MercadoPago
  email", which reveals the field EMPTY (never prefilled, so a remembered email cannot replace the
  attempt by itself); a different email sent from it replaces the attempt (AC-3.17). **When** it contains `+`, **Then**
  the existing warning shows and the press still goes through. A valid value is stored trimmed as
  the payer's `declared_payer_email` and sent as `payer_email`; it is never identity. **Given** a
  charge of the payer is credited, **Then** `users.last_successful_payer_email` does not change
  (`remember-payer-email.ts:29` keeps admitting only `PRINCIPAL` and `COMPLEMENTO`).
- **AC-3.19** (provider errors, both paths) **Given** an authorizable CARD version, **When** the
  provider refuses or fails the creation, **Then** authorize answers what S1 answers today
  (`apps/api/src/routes/billing-subscription/index.ts:127-172`): 422 `VALIDATION_ERROR`, `reason:
  'PROVIDER_REJECTED'`, `details.cause` = `PAYER_EMAIL_NOT_ACCEPTED`, `PAYER_SITE_MISMATCH` or
  `CREATION_FAILED`; 503 `PROVIDER_RATE_LIMITED`, `reason: 'PROVIDER_BUSY'`, or 503
  `SERVICE_UNAVAILABLE`, `reason: 'PROVIDER_UNAVAILABLE'`, with `Retry-After` when known; 502
  `PROVIDER_ERROR`, `reason: 'CREATION_NOT_APPLIED'`. `details.cause` is also public on the link
  path (it is not agreement data). The cause stored for the last refused creation is also read back by the
  protected `GET .../agreements/mine` (`payer.rejectionCause`), so the notice survives a reload; no
  public response carries `rejectionCause`. **Given** one of the two email causes, **Then** the form stays
  open, the field takes the focus and shows the checkout's rejection notice
  (`billing.checkout.signup.rejection.*`), and the next press with a corrected email re-mints on
  the same payer (AC-3.17); the other reasons show the checkout's own message with a retry.
- **AC-3.20** (agreement-only customer) **Given** a customer whose only live title is an `ACTIVE`
  agreement, CARD or MANUAL, **When** they use the site, **Then** they never appear as having no
  subscription: billing presence is true (`hasBillingPresence`,
  `apps/web/src/lib/account-billing-presence.ts`), so the "Complementos" and "Recibos" tabs show;
  `MySubscriptions.astro` does not render its empty state next to the "Agreed plan" card (nor
  while an offer is pending there); the trial summary treats the agreement verticals as verticals
  with a live subscription; and every other consumer of the own read answers with the agreement
  ("Agreed plan" and the private plan name of the vertical) and offers no plan change: the host
  dashboard (`apps/api/src/routes/host/protected/dashboard.ts:184`), the MCP `get_my_plan`
  (`apps/api/src/mcp/tools/plan/my-plan-reader.ts:302`), `use-listing-chat-plan.ts`,
  `tourist-menu-plan.ts`, `plan-change-offer.ts` and the account home
  (`dashboard/plan-stat.tsx`). The exclusion of AC-3.14 stays: these consumers read the agreement
  as its own thing, never a child as an ordinary subscription.
- **AC-3.21** (pending items) **Given** an agreement with N lines whose CARD payer is `GRACE_PERIOD`,
  **When** the account's overdue payments are counted (`countOverdueForUser`,
  `declined-signup-notices.ts:185`), **Then** it counts ONE, never 1 + N: `payment_method =
  'AGREEMENT'` rows are excluded and the CARD payer is included; a MANUAL payer is never counted there. **Given** a MANUAL agreement with an
  open installment, the first one included, **Then** there is exactly one pending item for it
  (D42, AC-12.14), also while that installment has the payer in `GRACE_PERIOD`. **Given**
  children in `CHARGE_DECLINED`, **Then** none raises a declined-signup notice; the payer's
  declined first charge counts once while its agreement is still `OFFERED`.

#### US-4: Customer opens a signed link (no login)

- **AC-4.1** **Given** an `OFFERED` version, CARD or MANUAL, **When** staff generates a link,
  **Then** the response carries the full URL exactly once, the DB stores only the SHA-256 hash of
  the token, and `expires_at = now + billing.agreementDefaults.linkExpiryDays` (default 14). The
  URL is `/{lang}/acuerdo/#t=<token>` where `{lang}` is the `locale` staff picked when generating
  it (default: the customer's account locale, `es` when absent), stored in
  `agreement_link.locale`.
- **AC-4.2** **Given** a valid link of a CARD version, **When** it is opened, **Then** the page
  shows exactly the customer's trade name (`agreement.trade_name`), one row per line (vertical +
  private plan name + its complements by name), the free items, the amount, the cycle, the link
  expiry date, the empty MercadoPago email field (AC-4.18) and "Authorize" (which leads to
  MercadoPago), and the `POST /resolve` response carries no email, tax id, `internal_notes` or
  entitlement/limit detail (D21); pressing "Authorize" creates the payer for the LINK's customer,
  whatever session the browser has (or none). The MANUAL page is AC-12.13.
- **AC-4.3** **Given** a regenerated link, **When** the old token is used, **Then** 410
  `GONE`, `reason: 'AGREEMENT_LINK_NO_LONGER_VALID'`, `details.cause: 'REPLACED'`.
- **AC-4.4** **Given** an expired link, **When** it is resolved or authorized, **Then** 410 with
  `cause: 'EXPIRED'`; **given** an unknown token, **Then** 404 `NOT_FOUND`.
- **AC-4.5** **Given** a link whose payer is still `PENDING_AUTHORIZATION`, **When** it is
  authorized again from any browser with the same payer email, or with none while its checkout is
  pending (AC-4.18), **Then** the same checkout URL is returned (no new preapproval, M3); with a different email the attempt is replaced (D32,
  AC-3.17). The PUBLIC authorize response carries nothing about the
  email (no `declaredPayerEmailMasked`, no declared or provider email; D21: the public page
  never shows a stored email), and the page shows "Continue to MercadoPago" and "Use another
  MercadoPago email" (AC-4.18); the masked
  declared email (`declaredPayerEmailMasked`, for example `j***@g***.com`, or `null` when none
  was declared) exists only in PROTECTED responses (the authorize response and the `payer` of
  `GET .../agreements/mine`, so the My account card still shows it after a reload);
  **given** that payer became `ABANDONED` or `CHARGE_DECLINED` and no other live payer of the
  version exists, **Then** 410 with `cause: 'USED'`. A consumed link resolves to the live payer
  of its version (`uq_subscription_live_payer_per_version`), not to `consumed_subscription_id`
  (which records the payer the link LAST created, reused or replaced through, and serves only
  the AC-4.8 email decision, "`agreement_link`" notes); this keeps the link working after a
  replacement made from My account. Only a payer in `PENDING_AUTHORIZATION` on a version
  still `OFFERED` returns the checkout; a payer in any other live state answers 410 `USED`
  (AC-4.14).
- **AC-4.6** **Given** the link page and the result page, **When** they load, **Then** they read no
  session (rule `cacheable-pages-are-session-blind` of `check:web-cache-contract`) and load no
  analytics tag and no recorder (`StandaloneLayout` with `analytics={false}`), the token travels
  only in the URL fragment and in a POST body, API responses carry `Cache-Control: no-store`, and
  no log line contains the token.
- **AC-4.7** **Given** a version with an open link, **When** it becomes `SUPERSEDED`, `WITHDRAWN`,
  `ENDED` or `ACTIVE` through another path, **Then** its open link is revoked (`VERSION_CLOSED`)
  and answers 410 with `cause: 'VERSION_CLOSED'`; a CONSUMED link of a version that activates is
  revoked with `ACTIVATED` and answers 410 `cause: 'USED'` (AC-4.15). Every answer follows the
  precedence of AC-4.14.
- **AC-4.8** **Given** a version with a consumed `agreement_link`
  (`consumed_at IS NOT NULL`, CARD only), **When** the payer that
  link created (`consumed_subscription_id` = the activated payer's id) is activated (AC-5.1),
  **Then** in the activation transaction exactly one `billing.agreement-link-used`
  email is enqueued to the customer's ACCOUNT email (dedupe key = version id), in the
  customer's locale (es/en/pt), stating the authorization date, the agreement name
  (`agreement.trade_name`) and "if you don't recognize this, contact us"; it contains no payer
  email, no token and no statement of who paid (D22). **Given** a version authorized only from
  My account (no consumed link), **Then** no `agreement-link-used` email is enqueued. **Given**
  a link consumed but the payer never activates (`ABANDONED`, `CHARGE_DECLINED` while pending),
  **Then** no `agreement-link-used` email is enqueued. **Given** link L consumed by payer P1
  and a replacement P2 (`CREATION_NOT_APPLIED`, or a changed email, AC-3.17) made through a LINK
  authorize with L,
  **Then** L's `consumed_subscription_id` becomes P2 in the replacement transaction and P2's
  activation enqueues the email (the link drove the payment). **Given** the same replacement,
  or a new payer after P1 was abandoned, made from My account (SESSION) with no later LINK
  authorize, **Then** L keeps `consumed_subscription_id = P1` and the activation of that
  DIFFERENT payer enqueues no `agreement-link-used` email. **Given** L is then used for a LINK
  authorize while that different payer is still pending (AC-4.14 row 8, step 4 reuse), **Then** L
  records it ("Which payer a link records") and its activation enqueues the email.
- **AC-4.9** **Given** a `DECREASE` version, **When** a link is requested for it, **Then**
  409 `reason: 'AGREEMENT_VERSION_NOT_OFFERED'`.
- **AC-4.10** **Given** a link that answers 410 (any `cause`) or 404, **When** the page
  resolves it, **Then** it renders only the generic "this link is no longer valid, ask Hospeda
  for a new one" (`billing.agreements.link.noLongerValid`) with no trade name, line, amount or
  date, and the error body carries only `code`, `reason` and `details.cause` (D21).
- **AC-4.11** (M1, D2) **Given** link L1 consumed by payer P (still `PENDING_AUTHORIZATION`),
  **When** staff regenerates the link (L2), **Then** L1 gets `revoked_at` with
  `revoke_reason = 'REGENERATED'`, and `POST /resolve` and `POST /authorize` with L1 answer 410
  `cause: 'REPLACED'` (the revocation check runs BEFORE the AC-4.5 "consumed link keeps
  returning the checkout" rule); P and its checkout are untouched, and L2 resolves and, when
  authorized with P's email or with none ("Continue to MercadoPago"), reuses P's checkout URL (step 4) and is consumed with
  `consumed_subscription_id = P` (the reuse rule of the "`agreement_link`" notes).
- **AC-4.12** **Given** a valid link, **When** `POST /resolve` is called, **Then** the response
  parses against the closed `AgreementLinkResolveResponseSchema` and `state` is exactly one of
  `AUTHORIZABLE` (CARD, no pending checkout, nothing blocks), `CHECKOUT_PENDING` (CARD, the version
  is `OFFERED` and its payer has a pending checkout: `PENDING_AUTHORIZATION`, creation applied, window
  open; "Continue to MercadoPago" returns its checkout URL and another email replaces it), `MANUAL_PAYMENT_DUE` (MANUAL, its payer is
  pending; carries the last day to pay and how to pay, AC-12.13) or `BLOCKED` (the authorize dry run
  refuses, "Authorize dry run" under "Authorization flow"), chosen by the precedence of AC-4.14
  (`BLOCKED` wins over `CHECKOUT_PENDING`, because authorize runs steps 2 and 3 before the step 4
  reuse), the `BLOCKED` one with NO reason, blocking rows, subscription ids
  or verticals beyond the lines: whoever holds the link must not learn about the customer's other
  billing. A refusal that appears between resolve and the press is answered by `POST /authorize`: the
  public tier turns every `AgreementAuthorizeBlockReasonSchema` value except the freeze (live
  subscription, permanent grant, previous agreement, amount out of range, Tourist VIP) into ONE 409
  `ALREADY_EXISTS`, `reason: 'AGREEMENT_NOT_AVAILABLE'`, with no `details`; the real reason is logged
  and stays in the protected and admin tiers. That answer switches the page to "blocked", whose copy is
  "contact Hospeda" (`billing.agreements.blocked.AGREEMENT_NOT_AVAILABLE`);
  `NEW_PAID_SIGNUPS_FROZEN` keeps its own answer (AC-3.5) and copy, because it says nothing about the
  customer;
  `PREVIOUS_ATTEMPT_IN_PROGRESS` and `PREVIOUS_ATTEMPT_CLOSING` follow the client rule of AC-3.3
  ("processing"); `COMMITMENT_TAKEN` (step 4, a pending payer past its window or already
  authorized, AC-3.17) shows `billing.agreements.errors.COMMITMENT_TAKEN`; the provider answers
  follow AC-3.19.
- **AC-4.13** **Given** the public endpoints, **When** one IP sends an 11th `POST /resolve`
  within a minute, or a 6th `POST /authorize` with the same token within a minute, **Then** 429
  `RATE_LIMIT_EXCEEDED` with `Retry-After`; the rate-limit store holds only the SHA-256 of the
  token, never the token. **Given** a `POST /authorize` body that fails the closed body
  schema (`token` required; `payerEmail` optional, but well formed when present), **Then** 400 `VALIDATION_ERROR` from body validation,
  which runs after the per-IP limiter and before the per-token limiter (the keyed limiter reads
  the validated token). A missing `payerEmail` in a state that needs one (AC-4.18) is a 422 of the
  service (`PAYER_EMAIL_REQUIRED`), so it does count. On a 429 the page shows the "processing" state
  with the retry button disabled until `Retry-After`.
- **AC-4.14** (M1, precedence) **Given** any token, **When** `POST /resolve` or the public
  `POST /authorize` evaluates it, **Then** exactly the FIRST matching row of this total order
  answers, and both endpoints use the same order (authorize then continues to the real checks
  where resolve answers a `state`):
  1. unknown `token_hash` -> 404 `NOT_FOUND`;
  2. `revoked_at IS NOT NULL` -> 410, `cause` from `revoke_reason`: `REGENERATED` ->
     `REPLACED`, `STAFF_REVOKED` -> `REVOKED`, `VERSION_CLOSED` -> `VERSION_CLOSED`,
     `ACTIVATED` -> `USED`;
  3. `expires_at <= now` -> 410 `EXPIRED`;
  4. consumed link and a live payer of the version in a NON-pending live state (`ACTIVE`,
     `GRACE_PERIOD`, `SUSPENDED`, `CANCEL_SCHEDULED`; `PAUSED` is unreachable in V1) -> 410
     `USED`;
  5. the version is not `OFFERED` or the agreement is not `OFFERED` -> 410 `VERSION_CLOSED`;
  6. consumed link and no live payer of the version -> 410 `USED`;
  7. the authorize dry run refuses ("Authorization flow") -> `state: 'BLOCKED'` (resolve) /
     409 `AGREEMENT_NOT_AVAILABLE` or `NEW_PAID_SIGNUPS_FROZEN` (authorize, AC-4.12);
  8. the payer of the version has a pending checkout (`PENDING_AUTHORIZATION`, creation applied,
     window open; the version is `OFFERED` by row 5) -> `state: 'CHECKOUT_PENDING'` (resolve) / step 4
     reuse or replacement (authorize);
  9. otherwise -> `state: 'AUTHORIZABLE'` (resolve) / step 5, or the step 4 answer for a pending
     payer whose creation is in flight, refused or not applied, or whose window passed (authorize).
  **MANUAL version:** rows 1 to 6 apply unchanged (4 and 6 never match, because its link is never
  consumed) and rows 7 to 9 are replaced by one: a terms-only waiting offer (AC-21.3) answers
  generic `BLOCKED`, with no existing-title data; otherwise resolve answers `state: 'MANUAL_PAYMENT_DUE'`
  while its payer is `PENDING_AUTHORIZATION`, else 410 `EXPIRED` (the payment window passed,
  AC-12.10); authorize answers 409 `AGREEMENT_NOT_CARD` and writes nothing (AC-12.16).
  Rows 4 to 6 are defence in depth: on every reachable path the revocations of AC-4.7, AC-4.15
  and AC-4.16 already answer at row 2.
- **AC-4.15** (M1) **Given** a version with a consumed link L (its payer pending) and an open
  link L2, **When** the payer activates (AC-5.1), **Then** in the activation transaction L
  gets `revoke_reason = 'ACTIVATED'` and L2 gets `VERSION_CLOSED`; afterwards L answers 410
  `USED` and L2 410 `VERSION_CLOSED` on both public endpoints, and neither ever returns a
  checkout URL again. The AC-4.8 email decision reads `consumed_subscription_id`, which the
  revocation does not change. (Defence in depth: `issue` revokes every non-revoked link of the
  version, so an open and a consumed link never coexist through the API; the test SEEDS both
  rows directly. The same fixture serves AC-4.16.)
- **AC-4.16** (minor 4) **Given** a version with an open link and a consumed link (its payer
  pending; the seeded fixture of AC-4.15), **When** staff calls `DELETE /:id/payment-link`,
  **Then** BOTH get `revoked_at` with `revoke_reason = 'STAFF_REVOKED'` and answer 410 `REVOKED`;
  the pending payer and its checkout are untouched (My account can still continue to
  MercadoPago), as with a regenerate (AC-4.11). **Given** no non-revoked link, **Then** 204 and
  nothing written.
- **AC-4.17** (M2, dead token never reaches the provider) **Given** a token that matches any of
  AC-4.14 rows 1 to 6 (unknown, revoked, expired, consumed with a non-pending live payer,
  version or agreement not `OFFERED`, consumed with no live payer) and a declined payer of the
  customer whose preapproval is still live (the AC-5.6 fixture), **When** the public
  `POST /authorize` is called, **Then** it answers that row's 404/410, never 409
  `PREVIOUS_ATTEMPT_CLOSING`, `AGREEMENT_VERSION_NOT_OFFERED` or `AGREEMENT_NOT_LIVE`, and the
  fake records no preapproval read and no cancel, and no before-cancel notice is enqueued (the
  LINK pre-pass of "Authorization flow" runs before step 2b).
- **AC-4.18** (D31, payer email on the link) **Given** the link page of a CARD version in
  `AUTHORIZABLE`, **Then** it shows a required MercadoPago email field that always starts EMPTY, and
  nothing else about emails. **Given** `CHECKOUT_PENDING`, **Then** it shows no field but "Continue to
  MercadoPago", which sends no email and gets the stored checkout, and "Use another MercadoPago
  email", which reveals the same empty field; a different email replaces the attempt (AC-3.17). **When** it is empty or malformed, **Then**
  the field shows `billing.checkout.signup.payerEmail.invalid` and nothing is sent; a public
  authorize body with a malformed `payerEmail` answers 400 `VALIDATION_ERROR`, and one without it when
  no checkout is pending answers 422 `VALIDATION_ERROR`, `reason: 'PAYER_EMAIL_REQUIRED'`; nothing is
  written in either case. On that reason (for example, the window passed after the page loaded) the page
  leaves "Continue to MercadoPago" and reveals the empty field. **When** the
  value has spaces around `juan@mail.com`, **Then** the payer stores `juan@mail.com` and the provider receives it as
  `payer_email`. **When** it contains `+`, **Then** the existing warning shows and the press
  still goes through. The field, its validation and its rejection notices are the checkout's
  (`PayerEmailInput.tsx`, AC-3.19). In no case does a public response or the page show a stored
  email back (D21). **Given** a MANUAL version, **Then** the page has no email field. The My
  account field is AC-3.18. Rule: "Payer email" under "Authorization flow".
- **AC-4.19** (sixth review minor 7, concurrent link issue) **Given** an `OFFERED` version,
  **When** staff sends two `POST /:id/payment-link` calls at once, **Then** the version lock
  serializes them: both answer 201, the first link is revoked `REGENERATED` and exactly one open
  link remains; **given** the version stopped being `OFFERED` before the second takes its lock,
  **Then** that call answers 409 `AGREEMENT_VERSION_NOT_OFFERED`; a 23505 on
  `uq_agreement_link_open_agreement_version` (unreachable under the lock) answers 409
  `reason: 'AGREEMENT_LINK_CONCURRENT_ISSUE'`, never 500. Rule: "Agreement link".

#### US-5: Activation and the first payment

- **AC-5.1** **Given** a pending CARD payer, **When** the provider authorizes it through ANY of
  the three provider activation sites (notice, by-id read, or `activatePendingRow` from S3 or
  from the credited-pending sweep), **Then** one funnel dispatches the `ACUERDO` row to
  `activateAgreementPayer` and in ONE transaction the payer becomes `ACTIVE`, every child becomes
  `ACTIVE` (S42), the version and the agreement become `ACTIVE`, every non-revoked link of the
  version is revoked (open ones `VERSION_CLOSED`, consumed ones `ACTIVATED`, AC-4.15), and the
  `billing.agreement-confirmed` notice is enqueued, plus `billing.agreement-link-used` when the activated payer is
  the one a consumed link records (AC-4.8, D22). (The link that created the payer was already
  consumed at authorize, flow step 5.) All of it happens only when the payer is still
  `PENDING_AUTHORIZATION` under the locks (AC-5.7). A MANUAL payer reaches the same funnel from a
  fourth site, the registration of its first installment (`register-manual-payment.service.ts`),
  which is the only thing that activates it (D28, AC-12.17, AC-12.20).
- **AC-5.2** **Given** a pending payer, **When** its authorization window expires, **Then** the
  payer and all children become `ABANDONED` (S43), the agreement stays `OFFERED`, a link CONSUMED
  by that attempt answers 410 `USED` (AC-4.14 row 6), and an open, never-consumed link of the version
  stays usable (row 9, `AUTHORIZABLE`).
  For a MANUAL payer the window is the first installment's and the link then answers 410
  `EXPIRED` (AC-12.10, AC-4.14).
- **AC-5.3** **Given** a CARD payer `PENDING_AUTHORIZATION`, or `ACTIVE` with no credited payment,
  **When** its first charge is declined, **Then** S16 moves the payer to
  `CHARGE_DECLINED` and the children follow (S44); a coverage loss per child vertical is recorded
  only when the payer was `ACTIVE` (from `PENDING_AUTHORIZATION` there was never coverage,
  matching `decline-first-charge.service.ts:242-243`); an agreement that had activated becomes
  `ENDED` (`FIRST_CHARGE_DECLINED`), one still `OFFERED` stays `OFFERED`.
- **AC-5.4** **Given** a payer with no credited payment, **When** its first payment is credited (a
  card charge, or the registration of the first MANUAL installment), **Then** one
  `CoverageChangedEvent` per child vertical is emitted (their `charged` flips to true) and a
  trial in a child vertical converts through the existing listener.
- **AC-5.5** **Given** a CARD payer still `PENDING_AUTHORIZATION` under the activation locks
  (AC-5.7) whose version is no longer `OFFERED` or whose agreement is no longer `OFFERED` (a
  defect or a race that slipped past AC-8.4/AC-8.5), **When** any of the three provider
  activation sites sees the provider authorize it, **Then** `activateAgreementPayer` does not
  activate: it cancels the preapproval at the provider, moves the payer to `ABANDONED` with the
  children (S43), opens the reconciliation mark `ACTIVACION_SOBRE_VERSION_CERRADA` (MOT:26,
  subject = the payer) with a Sentry alert, and returns a terminal outcome so no activation site
  retries it. Every payment already credited to the payer is hung on that mark (one S14 call per
  payment, `payment: { source: 'PAYMENT', id }`); the catalog entry carries `refundConfirmation:
  true` and `defaultProposal: 'REFUND'`, so the reconciliation panel proposes the refund and the
  mark cannot be lifted (S15) while a hung payment is unresolved; staff executes the refund from
  the mark with the existing refund flow, which resolves the hung payment. With no credited
  payment the mark holds no payment and staff lifts it after checking the provider. None of this
  applies to MANUAL: registering an installment under a closed version or agreement is refused
  with 409 and rolls back, because no provider has authorized anything.
- **AC-5.6** (M2, deferred cancel of a declined payer) **Given** an `OFFERED` agreement whose
  payer P1 went `CHARGE_DECLINED` while pending (S16) with its provider cancel `DEFERRED`
  (`decline-first-charge.service.ts:142-143`: the before-cancel notice was `NOT_YET_SENT`, so
  P1's preapproval is still live at MercadoPago), **When** the customer authorizes the same
  version again from My account or through a link that was never consumed (a regenerated one; the
  link consumed by P1 answers 410 `USED` first, AC-4.14 row 6, AC-4.17), **Then** authorize step
  2b reads P1's preapproval: while it is not `cancelled` it sends the before-cancel notice and
  the cancel exactly as `closeDeclinedAttempts` does and answers 409 `ALREADY_EXISTS`, `reason:
  'PREVIOUS_ATTEMPT_CLOSING'`, with no payer, child, key or link written and no new preapproval;
  **once** the read shows `cancelled`, the same call proceeds and creates P2. At no instant do P1
  and P2 both hold a live preapproval. The same applies to a declined payer of ANOTHER agreement
  of the customer and to a declined standalone PRINCIPAL in a line vertical. **Given** a
  standalone PRINCIPAL in a line vertical that is live when step 2b runs and becomes
  `CHARGE_DECLINED` (cancel deferred) before step 3 reads the blockers, **Then** the declined
  re-read of step 3 finds it and the call answers 409 `PREVIOUS_ATTEMPT_CLOSING` with nothing
  written ("Authorization flow" step 3); the client retry (AC-3.3) reaches step 2b, which cancels
  it. A MANUAL offer runs the same closing step before its transaction, because it creates the
  payer and the children (AC-12.4): staff gets the 409 `PREVIOUS_ATTEMPT_CLOSING` and submits
  again later.
- **AC-5.7** (fifth review B1, activation of a payer that is no longer pending) **Given** a payer
  that two activation sites see authorized seconds apart (for example the notice and the
  credited-pending sweep), **When** both call the funnel, **Then** exactly one activation commits
  (AC-5.1) and the second, finding the payer `ACTIVE` under the locks, returns
  `{ activated: false, terminal: true }` with no write, no provider call and no mark: zero
  cancels, zero MOT:26, the version and agreement stay `ACTIVE`. **Given** a payer already
  `ABANDONED` (or `CHARGE_DECLINED`) whose version is still `OFFERED`, **When** an activation site
  sees its preapproval authorized, **Then** the same no-op: no AV3, no AG2, no propagation, no link
  revocation, no email and no fact (a live preapproval on that closed row stays H-7's case). Rule:
  "Activation funnel".
- **AC-5.8** (sixth review minor 9, charge on a closed payer) **Given** a payer `ABANDONED` by
  withdraw or replace (S40 variant) or by a replacement of the attempt (S39 variant:
  `CREATION_NOT_APPLIED`, or a changed payer email, AC-3.17) whose
  provider cancel failed, **When** the provider charges it and the charge is credited, **Then**
  the post-credit crossing settlement (`settleChargeAcrossCancellation`, called at
  `record-charge-fact.service.ts:300`) hangs the payment on `COBRO_POSTERIOR_A_LA_BAJA` (MOT:2,
  subject = the payer; `refundConfirmation: true`, `defaultProposal: 'REFUND'`,
  `reconciliation-mark-reasons.ts:83`), whatever cancellation decision the payer carries; staff
  refunds it from the mark with the existing refund flow (as AC-5.5), and the mark cannot be lifted
  while the payment is unresolved. The same applies to a payer `CHARGE_DECLINED` by S16 whose cancel
  was `DEFERRED` or `FAILED`, and to one `CANCELLED` by S36 whose provider cancel failed. The same
  charge, if it is never credited, already gets MOT:2 from
  the sweep (`unregistered-charge-reason.ts:33-35`). Rule: "Class gates that must admit the payer".
  **Given** a `CANCELLED` payer, **When** the provider repeats the notice of a charge that paid for
  service that was given (credited in force, or the one that caused S5, S7 or S51), **Then** no mark
  opens. **Given** one that gave none (credited in grace or suspended without S5 or S7, credited
  after a scheduled end was decided without S51, or credited after the end), **Then** it is marked,
  and once, however many notices arrive. **Given** a charge that refunds not `FAILED` already return
  in full (S36), **Then** it is not marked again. What says a charge gave service is the event
  `agreement_payment.gave_service`, never a comparison of dates; without it, the charge is marked.
- **AC-5.9** (seventh review M1, charge after an IMMEDIATE end) **Given** a payer `CANCELLED` by
  S52 whose post-commit provider cancel failed, and a new agreement of the customer authorized
  meanwhile, **When** the old preapproval charges and the charge is credited, **Then** the payment
  is credited to the OLD payer (its covered period is written on that payer, as for any credited
  charge), `classifyCancellationCrossing` answers `MARK` (credited after the end, it gave no service) and the payment hangs
  on `COBRO_POSTERIOR_A_LA_BAJA` (MOT:2, subject = the old payer) for a staff refund, as AC-5.8;
  the old children stay `CANCELLED`, gain no coverage and emit no `CoverageChangedEvent`, and the
  new agreement's payer and children are untouched. Rule: "Class gates that must admit the payer".
- **AC-5.10** (lie M15, a first charge names no preapproval) **Given** an authorized CARD payer
  and a provider that sends the first charge without naming its preapproval (measured since
  2026-12-01; the fake does it by default), **When** the charge notice arrives, **Then** the
  adapter links it by `external_reference` = the payer id, confirmed by the preapproval's own
  charges, and the charge is credited to the payer and propagated to the children (AC-5.4); while
  the charge record has not appeared yet, the notice is deferred and nothing is written. This is
  why every creation, re-mint, replacement and sweep recreation of a payer sends `reference =
  payer id`.

#### US-6: Lifecycle of the children follows the payer

- **AC-6.1** **Given** an `ACTIVE` agreement, **When** the payer enters grace (S4), **Then** every
  child enters `GRACE_PERIOD` with the payer's grace clock (S45), with
  `grace_ends_at = grace_started_at + agreement_version.grace_days` for CARD, and the
  end of the installment's ten payable days for MANUAL (00:00 Argentina time of the 11th when it
  opened on the 1st, D29); **when** the payer exits
  grace (S5), **then** children return to `ACTIVE` (S46).
  A MANUAL payer makes this round trip in every cycle: it enters `GRACE_PERIOD` when the
  installment opens on the 1st and returns when staff registers it, with no loss of coverage
  (US-12).
- **AC-6.2** **Given** a live agreement, **When** the payer is suspended (S6 arrears, an unpaid
  MANUAL installment on the 11th or declared unpaid by staff, provider pause arrears, chargeback),
  **Then** children become `SUSPENDED` (S47) with a coverage loss per child vertical;
  **when** S7 reactivates it to `ACTIVE` or to `CANCEL_SCHEDULED`, **then** children move to
  the SAME target state with the same `service_ends_at` (S48).
- **AC-6.3** **Given** a live agreement, **When** the payer's service ends (S12 or S12 chargeback),
  the provider cancels, the payer is cancelled directly from `GRACE_PERIOD`/`SUSPENDED`, staff ends
  the agreement IMMEDIATE (S52) or the payer is revoked (S36, with the full refund of AC-6.16, D24,
  D37), **Then** payer and children become `CANCELLED` (S50), coverage loss per vertical, agreement
  `ENDED`.
- **AC-6.4** **Given** a child whose status disagrees with the status the payer maps to,
  **When** the hourly `billing-agreement-consistency-check` job runs, **Then** it opens a
  reconciliation mark `HIJA_DE_ACUERDO_DESALINEADA` (MOT:25, subject = that child) and writes
  nothing else, unless the payer is terminal and the child live (AC-6.14).
- **AC-6.5** **Given** an `AGREEMENT` child or a MANUAL payer, **When** anything tries to insert a
  `provider_link` for it, **Then** the database raises; no code path calls the provider for
  either.
- **AC-6.6** **Given** payer and children `CANCEL_SCHEDULED` or in grace, **When**
  `end-scheduled-services`, `send-grace-reminders`, the access-ending reminder
  (`access-ending-notice.ts:181`), the declined-signup notices (`declined-signup-notices.ts:255`)
  and `findExpiredAuthorizationWindows` select rows, **Then** they never select a child: S12 runs
  once on the payer and propagates, exactly one grace reminder and one access-ending reminder are
  sent per agreement (naming the agreement, not a vertical), S43 runs once.
- **AC-6.7** **Given** a `CANCEL_SCHEDULED` payer, **When** a crossing charge extends its
  `service_ends_at`, **Then** every child's `service_ends_at` moves to the same instant (S51)
  and each child's coverage `until` follows.
- **AC-6.8** **Given** a child already in the propagation's target state, **Then** it is a
  no-op. **Given** a child in any other unexpected state, **When** any payer writer
  propagates, **Then** the payer transition and the consistent children commit, the
  mismatched child is left untouched, and the mark `HIJA_DE_ACUERDO_DESALINEADA` (MOT:25,
  subject = the mismatched child) plus a Sentry alert are raised. No act is ever refused for
  drift: the customer's S11 and direct cancel, a staff S11 or direct cancel through ACC_8, and
  every notice, sweep and cron MARK; the TERMINAL staff acts (S52, S36, withdraw, replace)
  FORCE the children instead (AC-6.13); a non-terminal drift is repaired by the realign act
  (AC-6.12). The reason `AGREEMENT_CHILD_STATE_MISMATCH` is retired (no endpoint answers it).
- **AC-6.9** **Given** an `ACTIVE` agreement with a `DECREASE` version `APPLYING`, **When** the
  agreement becomes `ENDED`, **Then** that version becomes `FAILED` (AV7, recorded as
  `agreement_version.failed`) and an open MOT:27 on the payer is lifted in the same transaction
  ("Lifting MOT:27"). An `ACTIVE` agreement never holds
  an `OFFERED` version (an `INITIAL` replace needs an `OFFERED` agreement, and
  `ck_agreement_version_kind_status` forbids an `OFFERED` `DECREASE`), so AG4 has no
  `OFFERED -> WITHDRAWN` step; a separate `OFFERED` agreement of the same customer (D14) is not
  touched.
- **AC-6.10** **Given** an agreement whose children ended `CHARGE_DECLINED`, **When** the
  customer later starts an S1 checkout in one of those verticals, **Then**
  `closeDeclinedAttempts` ignores the AGREEMENT child (no provider link, so today it would
  answer `PREVIOUS_ATTEMPT_CLOSING` forever, `close-declined-attempts.ts:18-21`) and the
  checkout proceeds.
- **AC-6.11** (M2) **Given** the cron registry, **Then** `billing-agreement-consistency-check` is
  registered in `registry.ts` and in `schedules.manifest.ts` (category `billing`, schedule
  `38 * * * *`), the MP stagger guard (`apps/api/test/cron/mp-cron-stagger.guard.test.ts`) and the
  manifest sync test stay green in BOTH phases of "Agreement consistency check job" (Phase 2:
  non-exclusive, minute 38 reserved by a pending placeholder; Phase 4: `exclusive: true` once it
  reads the provider). **Given** Phase 4 and a tick while another run holds the lock, **Then**
  the tick is skipped and nothing is written. **Given** a mark it opened stays unresolved,
  **When** the next run sees the same condition, **Then** the open mark accumulates (no second
  mark, the `uq_reconciliation_mark_open_subscription_reason` index) and nothing else is written.
- **AC-6.12** (M3, realign) **Given** a payer `ACTIVE` with one child `GRACE_PERIOD` (open
  MOT:25 on it) and one child `ACTIVE`, **When** staff calls
  `POST /api/v1/admin/billing/agreements/:id/realign-children`, **Then** in ONE transaction
  under the payer lock the drifted child is written to `mapPayerStatus(payer)` (here `ACTIVE`,
  grace columns cleared), its open MOT:25 is lifted through S15 (`liftReconciliationMark`,
  `liftedBy` = the actor), the act is audited as `ACC_28`, a `CoverageChangedEvent` is
  emitted after commit for each child whose coverage changed, no billing fact is emitted, and
  the response is 200 `{ realigned: [{ childId, from: 'GRACE_PERIOD', to: 'ACTIVE' }] }`; the
  consistent child is not written. **Given** every child already matches, **Then** 200
  `{ realigned: [] }` and nothing written. **Given** an agreement that never had a payer (an
  `OFFERED` agreement never pressed), **Then** 409 `reason: 'AGREEMENT_NO_PAYER'`. **Given** an
  `ENDED` agreement whose payer is `CANCELLED` and one child still `GRACE_PERIOD`, **Then** the
  realign resolves that payer (the payer rule of "`mapPayerStatus` and the realign act") and
  writes the child `CANCELLED` with coverage loss (AC-6.14). **Given** an actor without
  `BILLING_MANAGE_AGREEMENTS`, **Then** 403.
- **AC-6.13** (M3, terminal acts force) **Given** a payer with one child in an unexpected
  live state, **When** staff runs S52 (end IMMEDIATE) or S36 (revoke) on the agreement or its
  payer, **Then** the act is NOT refused: in its single transaction the payer becomes
  `CANCELLED`, every consistent child follows S50, the drifted live child is FORCED to
  `CANCELLED` (coverage loss recorded for its vertical), and for that child a MOT:25 is opened
  (or the open one accumulated) and lifted through S15 in the same transaction with `liftedBy`
  = the actor, so no open mark survives and the record shows what was forced. **Given** staff
  withdraws or replaces an offer whose pending payer has a child in a live state other than
  `PENDING_AUTHORIZATION`, **Then** the same rule applies with that child forced to
  `CANCELLED` and the consistent children to `ABANDONED` (S43). A child already in a terminal
  state (`CANCELLED`, `ABANDONED`, `CHARGE_DECLINED`) is left as is.
- **AC-6.14** (M5, live child under a terminal payer) **Given** a payer in a terminal status
  (`CANCELLED`, `ABANDONED` or `CHARGE_DECLINED`, typically after AG4 ended the agreement) and a
  child still in a live status (left by a MARK writer), **When** the
  `billing-agreement-consistency-check` job runs, **Then** it selects that child even though the
  payer is not live, and in one transaction (lock order of "Lock order") writes the child to
  `terminalTargetFor(payer, child)` ("`mapPayerStatus` and the realign act"), records
  `recordCoverageLossIfUncovered` for its vertical, opens (or accumulates) MOT:25 on the child
  and lifts it through S15 with `liftedBy = SYSTEM_USER_ID`
  (`packages/db/src/constants/index.ts:27`), and emits a `CoverageChangedEvent` after commit and
  no billing fact. **Given** the same child, **When** staff runs the realign act first, **Then**
  the realign makes the same write with `liftedBy` = the actor. A terminal child of a terminal
  payer is never selected.
- **AC-6.15** (M2, S1 after a declined agreement payer) **Given** a customer whose agreement
  payer P is `CHARGE_DECLINED` with a provider link whose preapproval is not yet cancelled
  (deferred S16 cancel), **When** the customer starts S1 (or staff starts a manual signup or the
  Partner setup, action 6, by card) in ANY single vertical, line vertical or not, **Then**
  `closeDeclinedAttempts` sees P through the widened `findDeclinedWithProviderLinks`
  ("Authorization flow" step 2b), cancels it with the before-cancel notice, and answers 409
  `PREVIOUS_ATTEMPT_CLOSING` until a fresh read shows it `cancelled`; P's `CHARGE_DECLINED`
  children (no link) are never selected (AC-6.10).
- **AC-6.16** (D24, staff revocation refunds) **Given** a payer in a revocation origin
  (`REVOCATION_ORIGINS`, `revocation-reading.ts:19`: `ACTIVE`, `GRACE_PERIOD`,
  `CANCEL_SCHEDULED`; `PAUSED` is unreachable in V1) whose last credited payment is inside the
  existing 10-day window (`REVOCATION_WINDOW_DAYS`, `revocation-payment.ts:30`), **When** staff
  previews S36 on the payer (ACC_8, the existing admin subscription detail action, which stays
  visible for the payer to a user holding `BILLING_MANAGE_AGREEMENTS`; preview and confirm also
  require it, D25, AC-10.3), **Then** the preview (`SubscriptionRevocationPreview`) shows that
  payment with its full `amount` (the whole multi-vertical charge) as the refund and
  `requestsRefund: true`; **and When** staff confirms, **Then** in S36's single transaction the
  payer becomes `CANCELLED`, the children follow S50 (drifted live children forced, AC-6.13),
  AG4 ends the agreement with `end_reason = 'REVOKED'`, one RF1 refund of that full amount is
  recorded against the PAYER's payment (`requestRevocationRefund`, the payments hang from the
  payer), and after commit the preapproval is cancelled; the payer emits one
  `SUBSCRIPTION_CANCELLED` with `path: 'REVOKED'` and no child emits a fact (AC-11.1, AC-11.2).
  Every existing S36 refusal applies unchanged (for example `REVOCATION_WINDOW_CLOSED`, or a
  `SUSPENDED` payer with `REVOCATION_STATE_NOT_ALLOWED`; staff uses S52 there, which refunds
  nothing, D14). **Given** a child id, **Then** `AGREEMENT_CHILD_ACT_ON_PAYER` (refusal table,
  "Writers that must refuse"). **Given** a MANUAL payer, **Then** the same preview and window apply,
  counted from the registration of the last installment, there is no preapproval to cancel, and
  the refund stays unsettled (`REQUESTED`) until staff transfers the money and settles it with the
  existing external settlement (D37, AC-12.35).
- **AC-6.17** (minor 5, job check (b)) **Given** a payer `ACTIVE` with a child in vertical V and a
  live `COMPLEMENTO` whose `addon_instance` anchors a `VERTICAL_SUBSCRIPTION`-scope
  `addon_version` targeting that child (seeded directly: purchase refuses it, AC-7.3), **When**
  the `billing-agreement-consistency-check` job runs, **Then** it opens
  `ADDON_SOBRE_HIJA_DE_ACUERDO` (MOT:28, subject = the child) with a Sentry alert and writes
  nothing else (the add-on is not cancelled); a second run accumulates on the open mark; a live
  `USER`-scope add-on of the same customer opens nothing (AC-7.8).
- **AC-6.18** (D26 versus D18 race, job check (e)) **Given** a customer with a live `AGREEMENT`
  child in vertical `tourist` and a live non-agreement `PRINCIPAL` whose plan version has
  `inherits_tourist_vip = true` (seeded directly: S1 of the VIP plan and authorize of the
  agreement take no common lock, so both can commit), **When** the
  `billing-agreement-consistency-check` job runs, **Then** it opens
  `VIP_TURISTA_DUPLICADO_POR_ACUERDO` (MOT:29, subject = that `PRINCIPAL`) with a Sentry alert and
  writes nothing else; a second run accumulates on the open mark; the same customer without the
  VIP-inheriting `PRINCIPAL` opens nothing.

#### US-7: Customer limits and cancellation

- **AC-7.1** **Given** a payer `ACTIVE`, **When** the customer presses "Cancel agreement"
  (mandatory, consumer law), **Then** the payer becomes `CANCEL_SCHEDULED` with `service_ends_at`
  = the end of the paid period computed from the version terms, every child `CANCEL_SCHEDULED`
  with the same instant (S49); at that date all become `CANCELLED` and the agreement `ENDED`.
  **Given** a payer in `GRACE_PERIOD` or `SUSPENDED`, **When** the customer cancels, **Then** the
  existing route sends it to direct cancel
  (`apps/api/src/routes/billing-subscription/cancellation.ts:143-146`): payer and children become
  `CANCELLED` now (S50) and the agreement `ENDED`. The cancellation preview shows the matching
  outcome (scheduled date, or "ends now"). A MANUAL payer is in `GRACE_PERIOD` from the 1st until
  its installment is registered, so cancelling on those days ends the service the same day and
  the preview must say so (AC-12.33 is the scheduled case). This keeps today's behaviour of a manual
  subscription (confirmed by the owner, 2026-12-26). The card shows "Cancel agreement" for
  a payer `ACTIVE`, `GRACE_PERIOD` or `SUSPENDED` (UX).
- **AC-7.2** **Given** a child id, **When** cancel (S11 or direct), its preview, the
  pending-attempt cancel or revoke (S36) targets it directly, **Then** 409 `ALREADY_EXISTS`,
  `reason: 'AGREEMENT_CHILD_ACT_ON_PAYER'`, `details.payerSubscriptionId` (the same act runs on
  the payer). Every other act on a child answers its row of the refusal table ("Writers that
  must refuse an AGREEMENT child or the payer"), and nothing is written in any case.
- **AC-7.3** **Given** a live child, **When** the customer redeems a promo code or a trial
  extension code in its vertical, or requests a plan change on the child or on the payer,
  **Then** 409 `reason: 'AGREEMENT_MANAGED'`; **when** a `VERTICAL_SUBSCRIPTION`- or
  `LISTING`-scope add-on purchase resolves to that vertical (`resolvePurchaseTitle`,
  `purchase-addon-eligibility.ts:113`; the agreement check runs before `hasTitle`), **Then** 409
  `reason: 'AGREEMENT_ADDONS_NOT_AVAILABLE'` and no `addon_instance` or provider call is made
  (D20).
- **AC-7.4** **Given** a payer or a child, **When** staff requests a temporary courtesy or its
  preview, **Then** 409 `reason: 'AGREEMENT_COURTESY_NOT_AVAILABLE'`, nothing written, and the
  admin subscription detail of a payer or a child renders no courtesy action (D19). **Given** a
  payer or a child, **When** staff or the customer requests a pause, or S35 forfeits a courtesy
  on it, **Then** 409 `reason: 'AGREEMENT_PAUSE_NOT_AVAILABLE'` (D15).
- **AC-7.5** **Given** a live child in a vertical (live = `LIVE_SUBSCRIPTION_STATUSES`, the same
  set that makes S1 answer `VERTICAL_IN_AGREEMENT`, AC-7.6), **When** the plans page island
  resolves the pricing situation, **Then** it receives `{ situation: 'AGREEMENT', agreementId,
  agreementState, paymentMethod }` (the child's agreement) and renders no checkout button: with
  `agreementState: 'PENDING_AUTHORIZATION'` (the child is `PENDING_AUTHORIZATION`) it renders
  "Pending authorization of your agreement" (`billing.agreements.pricingSituation.pending`),
  or "Pending payment of your agreement" (`.pendingManual`) when `paymentMethod` is `MANUAL`, never "Included in your agreed plan"; with `agreementState: 'INCLUDED'` (any other live child
  status: `ACTIVE`, `GRACE_PERIOD`, `SUSPENDED`, `CANCEL_SCHEDULED`) it renders "Included in
  your agreed plan" (`billing.agreements.pricingSituation.included`).
  **Order:** `readPricingSituation` answers `AGREEMENT` right after `TOURIST_VIP_INHERITED` and
  before the live subscription (`SUBSCRIBED`), the permanent grant (`GRANTED`) and the vertical's
  own question; the `SUBSCRIBED` branch would throw on a child, which has no billing option.
  Every reader of the situation handles the new member with the same two texts and no purchase,
  trial or plan-change button: `PlanCardCta.client.tsx`, `PlanCardTrialGate.client.tsx`,
  `TouristPlanAction.client.tsx`, `PlanChangeOffer.client.tsx`, `tourist-menu-plan.ts` and
  `use-listing-chat-plan.ts`.
- **AC-7.6** **Given** a live child in a vertical, **When** S1 checkout is started there, or
  staff starts a manual signup or the Partner setup (action 6, by card or manual) for that
  customer and vertical, **Then** 409 `reason: 'VERTICAL_IN_AGREEMENT'`, nothing written and no
  provider call.
- **AC-7.7** **Given** a customer with a live child in vertical V and a paying non-agreement
  PRINCIPAL in vertical W, **When** a USER-scope add-on compatible with V and W is purchased,
  **Then** `resolvePurchaseTitle` skips V and resolves the title in W; **given** no
  non-agreement compatible vertical has a title and at least one compatible vertical was
  skipped because it has a live agreement child, **Then** 409 `AGREEMENT_ADDONS_NOT_AVAILABLE`
  (not `NO_VALID_TITLE`); **given** no vertical was skipped and none has a title, **Then** the
  existing `NO_VALID_TITLE` (D20).
- **AC-7.8** **Given** a live USER-scope add-on bought through a non-agreement title before
  the agreement, **When** the agreement activates and later charges, **Then** the add-on stays
  `ACTIVE` and keeps charging on its own preapproval, no add-on is cancelled automatically, the
  consistency check opens no mark for it, and the effective set of every agreement vertical is
  the private plan's alone (the add-on does not extend it) (D20 P7b).
- **AC-7.9** (minor 12) **Given** a payer `ACTIVE`, **When** staff cancels it through the admin
  subscription detail (ACC_8, `BILLING_CANCEL_SUBSCRIPTION` plus `BILLING_MANAGE_AGREEMENTS` per
  D25, AC-10.3; the existing S11 with `authority.as = 'ADMIN'`), **Then** the same preconditions
  as the customer's S11 apply (only from `ACTIVE`; no drift pre-check, rule 1 MARKs), payer and
  children become `CANCEL_SCHEDULED` with the same `service_ends_at` (S49), the decision is
  recorded with actor type `admin`, and at S12 the agreement ends with `end_reason =
  'STAFF_CANCELLED'`. **Given** that payer has no credited covered period yet (activated before
  its first credit), **Then** `service_ends_at = now` (`computeS11ServiceEnd` basis `NOW`,
  `s11-service-end.ts:46-58`) and the next `end-scheduled-services` run ends it (S12). **Given**
  a payer in `GRACE_PERIOD` or `SUSPENDED`, **When** staff cancels it through ACC_8, **Then**
  direct cancel runs (S50 now) and the agreement ends `STAFF_CANCELLED` (actor `admin`,
  `cancel-direct-subscription.service.ts:264`). Staff's own path for ending an agreement is still
  `endAgreement` (AC-8.8); ACC_8 on the payer is equivalent, not a second semantics.
- **AC-7.10** (D26) **Given** a customer with a live `AGREEMENT` child in vertical `tourist` (any
  status in `LIVE_SUBSCRIPTION_STATUSES`), **When** they start an S1 checkout, or staff starts a
  manual signup or action 6, for a plan version with `inherits_tourist_vip = true` in another
  vertical, **Then** 422 `VALIDATION_ERROR`, `reason: 'AGREEMENT_TOURIST_VIP_REDUNDANT'`, no row,
  key or provider call, and the web shows
  `billing.agreements.blocked.AGREEMENT_TOURIST_VIP_REDUNDANT`; a plan version without the flag
  proceeds. **Given** the same customer with a standalone accommodation `PRINCIPAL`, **When**
  they upgrade it (`requestPlanChange` -> `startSuccession`) to a version with
  `inherits_tourist_vip = true`, **Then** the same 422 `AGREEMENT_TOURIST_VIP_REDUNDANT` and no
  successor row. **Given** an S37 plan migration whose target version inherits VIP, **Then** a
  cohort subscription whose customer has a live `AGREEMENT` tourist child is `EXCLUDED` with
  `excludedReason: 'AGREEMENT_TOURIST_VIP_REDUNDANT'` in the preview and in the launch's
  `excluded` list. **Given** the symmetric case, an agreement child in a title-emitting status
  (`ACTIVE`, `GRACE_PERIOD`, `CANCEL_SCHEDULED`) whose private version inherits VIP and a
  standalone tourist purchase, **Then** the existing `assertTouristVipPurchaseAllowed` refuses it
  (409 `TOURIST_VIP_INHERITED`), with no new code. Rule: the S1 bullet of "Writers that must
  refuse an AGREEMENT child or the payer".
- **AC-7.11** (add-on offers) **Given** a customer with a live child in vertical V, **When** the
  "Complementos" tab loads its offers and targets (`addon-offers.service.ts`,
  `load-addon-targets.ts`), **Then** V is left out: no `VERTICAL_SUBSCRIPTION` or `LISTING`
  target of V is listed, an add-on whose only usable verticals are agreement verticals is not
  offered, and a `USER`-scope add-on is offered only when a non-agreement compatible vertical has
  a title (AC-7.7), so the tab never offers a purchase that would answer
  `AGREEMENT_ADDONS_NOT_AVAILABLE`. The complements of the agreement are shown in the "Agreed
  plan" card (US-14), never as purchased add-ons.

#### US-8: Staff changes the price or the package

- **AC-8.1** **Given** an `ACTIVE` CARD agreement, **When** staff publishes a version with a LOWER
  amount and the same method, cycle, lines and free items, **Then** it is inserted as `APPLYING`, `changeAmount`
  is sent and confirmed by a fresh read, the payer's `agreement_version_id` moves to it (old
  `SUPERSEDED`, new `ACTIVE`), the price-decrease email (`billing.agreement-price-decreased`) is enqueued, and the expected-amount
  reconciliation checks the next charge against the new amount. **While** the version is
  `APPLYING`, the reconciliation's expected amount is the `APPLYING` version's amount, so the
  amount-mutation retry (`amount-comparison.ts:54-78`) never reverts the decrease and re-sends
  the NEW amount only over the `ACTIVE` version's amount (the single amount-retry rule, "After
  `FAILED`" under "Version changes and ending", AC-8.19); the decision is recorded with
  transition `S53`.
  The free items are copied to the new version. A MANUAL decrease has no `APPLYING` step: it is
  one local transaction, answered 201 (AC-12.29); AC-8.9, AC-8.12 to AC-8.14 and AC-8.17 to
  AC-8.19 are CARD only.
- **AC-8.2** **Given** the payer is not `ACTIVE`, or a version is already `APPLYING`, **When**
  a decrease is published, **Then** 409 `AGREEMENT_PAYER_NOT_ACTIVE` /
  `AGREEMENT_VERSION_CHANGE_IN_PROGRESS` and nothing is written.
  For MANUAL this means that a decrease is refused while an installment is open, because the
  payer is in `GRACE_PERIOD`, and also while an installment is due but not opened yet
  (AC-12.30); staff registers the payment first.
- **AC-8.3** **Given** an `ACTIVE` agreement, **When** staff publishes a version with a higher
  amount, another payment method (D35), another cycle, other lines or other free items, **Then** 409
  `reason: 'AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT'` and nothing is written.
- **AC-8.4** **Given** an `OFFERED` (never activated) agreement, **When** staff publishes a new
  version, **Then** it replaces the pending offer (old `WITHDRAWN`, link revoked), with
  `change_kind = 'INITIAL'`, after running exactly the validations of `POST /` (AC-8.15).
  The replacement may change the payment method in either direction (D35, AC-12.41): the old
  payer is closed first (AC-8.6) and the two never live together.
- **AC-8.5** **Given** an `OFFERED` version, **When** staff withdraws it, **Then** it becomes
  `WITHDRAWN`, its link is revoked, and an agreement that never activated becomes
  `WITHDRAWN`.
- **AC-8.6** **Given** the `OFFERED` version has a live payer (`PENDING_AUTHORIZATION`), **When**
  staff withdraws or replaces it, **Then** the act takes the FIRST branch that matches. Branch 0
  is decided by the payment method alone. For a CARD payer, in its
  unlocked pre-read and before any provider call, the act reads the payer's LATEST
  `PREAPPROVAL_CREATE` key (subject = payer, ordered by `created_at DESC, key DESC`, as
  `mintKeyAfterRejectedCreation` does at `subscription.model.ts:240`; a payer can hold several
  keys, because each retry after a rejected creation mints a new one) and goes on with branches 1 to 4:
  0. **given** a MANUAL payer (it has no key and no provider), **Then** in ONE transaction, under the
     locks, the payer and children become `ABANDONED` (S43), the open installment closes and the
     version closes (AV6, plus AG3 on withdraw), with no provider call and no cancellation decision
     (AC-12.32);
  1. **given** that latest key is not completed (`completed_at IS NULL`: the creation is still in
     flight), **Then** 409 `reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS'` and nothing is written or
     sent (S40's own gate, `resolvePendingAttemptCancellability`,
     `resolve-live-commitment.ts:328`); staff retries later;
  2. **given** the payer has no `provider_link` AND that latest key's result is a DEFINITIVE
     refusal (`isDefinitiveCreationRefusal`, `resolve-live-commitment.ts:210`: a rejection with a
     measured reason and no earlier ambiguous one), **Then** in ONE transaction the payer and
     children become `ABANDONED` (S43) and the version closes (AV6, plus AG3 on withdraw), with
     NO provider call and no cancellation decision: the provider holds nothing for this payer.
     The test is the one S40 uses (HOS-2728). Any other rejected or throttled result (a bare
     rejection, a 409, a 429) may have left something at MercadoPago and falls to branch 4;
  3. **given** a `provider_link` is present (and the latest key completed), **Then** the act
     follows S40's order (`cancel-pending-attempt.service.ts:69-113,150`): a fresh read first,
     outside any transaction; **given** the read is anything other than `pending` or `cancelled`
     (for example `active`: the customer just authorized), **Then** 409 `reason:
     'AGREEMENT_PAYER_AUTHORIZING'` and nothing is written, so the activation proceeds; **given**
     `pending` or `cancelled`, **Then** in ONE transaction the payer and children become
     `ABANDONED` (S40 payer variant, S43), `recordProviderCancellationDecided` is recorded, and
     the version closes (AV6, plus AG3 on withdraw); after commit the preapproval is cancelled
     (`ATTEMPT_CANCELLED`);
  4. **given** any other state without a `provider_link` (an ambiguous rejection, a throttle, or a
     latest key completed with an authorization result but no link row), **Then** 409
     `reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS'` and nothing is written or sent. The state ends when
     the customer retries (a new key) or when the authorization window expires and S3 abandons
     the payer (AC-5.2); staff withdraws or replaces after that.

  The writing transaction of branches 2 and 3 re-validates what the pre-read and the read
  observed (payer `PENDING_AUTHORIZATION`, same `provider_link.provider_id` or still none, same
  latest key, version and agreement `OFFERED`) under the provider-call rule of "Lock order"; on a
  mismatch nothing is written or sent and the act answers 409 `AGREEMENT_PAYER_AUTHORIZING`.
  One exception (seventh review minor 6): when the payer is no longer live because S3 abandoned
  it meanwhile (`ABANDONED`, its children with it), the act proceeds as with no live payer: it
  closes the version (AV6, plus AG3 on withdraw) in that transaction and sends no cancel (S3
  owns its own, before-cancel kind `AUTHORIZATION_EXPIRED`).
  A cancel that fails is retried by `our-cancellation-retry`, and a
  preapproval that stays live on the closed row is caught by H-7
  (`live-preapproval-on-closed-row.ts:158-175`). A payer that is already `ACTIVE` means the
  agreement is `ACTIVE`, so AC-8.3 applies instead.
- **AC-8.7** **Given** an `ACTIVE` agreement whose payer is `CANCEL_SCHEDULED`, **When** staff
  offers a new CARD agreement to the same customer, with the SAME or with different verticals,
  **Then** it is created `OFFERED` (the old children are not blockers at offer time,
  AC-1.7); **and When**
  the customer authorizes it before the old agreement is `ENDED`, **Then** 409
  `AGREEMENT_PREVIOUS_NOT_ENDED` (AC-3.9); after the old agreement `ENDED`, authorize succeeds
  (D14).
  **Given** the new agreement is MANUAL, **Then** the offer itself is refused with 409
  `AGREEMENT_PREVIOUS_NOT_ENDED` until the old one is `ENDED`, whatever the old one's method
  (D34, AC-1.4): its children are created at the offer and would collide with the old ones.
- **AC-8.8** **Given** an agreement, **When** staff ends it, **Then** the answer is exactly the
  row of the end-mode matrix in "Version changes and ending" (the single definition, including
  the `OFFERED` row with or without a payer: 409 `AGREEMENT_END_MODE_NOT_AVAILABLE`,
  `details.allowedModes: []`, the admin copy pointing to "Withdraw offer"); for example SCHEDULED
  from `ACTIVE` runs S11 (S49) and IMMEDIATE runs S52 (provider cancel for a CARD payer, the open
  installment closed for a MANUAL one (AC-12.34), payer and children `CANCELLED`, agreement
  `ENDED`, no refund).
- **AC-8.9** **Given** a `DECREASE` version in `APPLYING` for longer than
  `billing.agreementDefaults.applyingStaleHours` (default 24), **When** the
  `billing-agreement-consistency-check` job runs and a fresh provider read shows the new
  amount, **Then** the old
  version becomes `SUPERSEDED`, the new one `ACTIVE` (AV5 then AV4), the payer's
  `agreement_version_id` moves to it, `agreement-price-decreased` is enqueued once and an open
  MOT:27 is lifted with `liftedBy = SYSTEM_USER_ID` ("Lifting MOT:27");
  **given** the read shows any other amount or fails, **Then** the version stays `APPLYING`,
  the mark `VERSION_DE_ACUERDO_SIN_APLICAR` (MOT:27, subject = the payer) is open with a
  Sentry alert, and nothing else is written. **Given** an `APPLYING` version younger than the
  threshold, **Then** the check ignores it.
- **AC-8.10** (DECREASE scope) **Given** an `ACTIVE` agreement, **When** staff publishes a
  version with the SAME method, amount, cycle, lines and free items (whatever its `grace_days`),
  **Then** 422 `VALIDATION_ERROR`, `reason: 'AGREEMENT_VERSION_NO_CHANGE'`, nothing
  written and no provider call: a change of grace alone needs end-and-recreate
  (V1-b, D14). Other free items, with any amount, answer 409
  `AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT` (AC-8.3). **Given** a LOWER amount with the same cycle, lines and free items and a different
  `grace_days` (CARD), **Then** it is a `DECREASE` (AC-8.1) carrying the new `grace_days`,
  validated against D17 (AC-1.8); the new grace governs grace periods ENTERED after AV4 (a payer
  already in grace keeps its `grace_ends_at`).
- **AC-8.11** **Given** a payer whose first charge was credited while it was still
  `PENDING_AUTHORIZATION` (credited-pending activation, so the charge's `created_at` precedes the
  `INITIAL` version's `activated_at`), **When** the PERIOD expected-amount comparison runs for
  that charge, **Then** it is `COMPARABLE` against the `INITIAL` version's amount (source
  `AGREEMENT_VERSION`), never `NOT_COMPARABLE` `NO_VERSION`: the `INITIAL` version's window
  opens at the compared payer's `created_at`.
- **AC-8.12** (M2, abandon) **Given** a `DECREASE` version `APPLYING` (any age), **When** staff
  calls `POST /api/v1/admin/billing/agreements/:id/versions/:versionId/abandon`,
  **Then** the act first does a fresh provider read of the payer's preapproval, outside any
  transaction (its writing transaction re-validates per AC-8.18), and branches: **given** the
  read shows the `APPLYING` version's amount, **Then** it promotes instead (AV5 then AV4, the
  payer's `agreement_version_id`, `agreement-price-decreased` enqueued once, MOT:27 lifted) and
  answers 409 `reason: 'AGREEMENT_VERSION_ALREADY_APPLIED'`; **given** the read shows the
  `ACTIVE` version's amount, **Then** in one transaction the version becomes `FAILED` (AV7) with
  `closed_at = now`, the decision is recorded as a `domain_event` of type
  `agreement_version.failed` (entity `agreement_version`, actor type `admin` and the actor id,
  `reason: 'AV7'`, `changes: [{ field: 'agreement_version.status', old: 'APPLYING', new: 'FAILED'
  }]`; never `subscription.amount_mutation_decided`, "Version changes and ending"), any open
  MOT:27 on the payer is lifted through S15 with `liftedBy` = the actor, the act is audited as
  `ACC_28`, and the answer is 200 `{ versionId, status: 'FAILED' }`; **given** the read shows any
  third amount, **Then** the same `FAILED` write, event, MOT:27 lift, audit and 200, plus
  `DIVERGENCIA_DE_MONTO` (MOT:5, subject = the payer) opened in the same transaction: the
  expected amount reverts to the `ACTIVE` version's and staff reconciles the provider amount from
  that mark (sixth review M3); **given** the read fails, **Then** 503 and nothing written.
  **Given** a version that is not `APPLYING`, **Then** 409 `AGREEMENT_VERSION_NOT_APPLYING`.
  **After** `FAILED`, the expected amount (both `AUTHORIZATION` and `PERIOD` for charges created
  after `closed_at`) is the `ACTIVE` version's amount again; a charge created inside the closed
  `APPLYING` interval stays `NOT_COMPARABLE` `VERSION_APPLYING`; and the amount-mutation retry
  (`amount-comparison.ts:54-78`) never sends `changeAmount` on the strength of an `S53` decision
  whose version is `FAILED` (it reports the divergence instead). **Given** that abandon, **When**
  the reconciliation sweep next compares the payer's amount, **Then** it does not fail
  (`findLatest` returns the `S53` decision with its `agreementVersionId`, never an unknown
  reason) and the fake records zero `changeAmount` calls.
- **AC-8.13** (M2, provider refusal at publish) **Given** an `ACTIVE` agreement and a valid
  decrease, **When** the provider rejects `changeAmount` with a definitive refusal (a
  `PaymentProviderError` with `code === 'REJECTED'` and no `transient`, which the adapter gives
  only to a 400, 409 or 422, `mercadopago-http.ts:137-143`), **Then** the version
  row (inserted `APPLYING` with the `S53` decision) moves to `FAILED` (AV7) in a second
  transaction, the payer's `agreement_version_id` and the `ACTIVE` version are unchanged, no
  email is enqueued, and the answer is 422 `VALIDATION_ERROR`,
  `reason: 'AGREEMENT_PROVIDER_REJECTED_AMOUNT'`, `details.versionId`; the retry rule of
  AC-8.12 keeps the reconciliation from re-sending it.
- **AC-8.14** (M2, minor 6, uncertain decrease) **Given** an `ACTIVE` agreement and a valid
  decrease, **When** the `changeAmount` outcome is unknown (any other provider error: timeout,
  network error, 5xx, 429 or the local traffic governor, 401, 403, 404; or a fresh read that does
  not yet show the new amount), **Then** the answer is exactly 202 `{ versionId, changeKind:
  'DECREASE', applied: false, status: 'APPLYING' }`, the version stays `APPLYING` with the mark
  `VERSION_DE_ACUERDO_SIN_APLICAR` (MOT:27) open, and it is resolved later by `POST .../apply`,
  by `POST .../abandon` (AC-8.12) or by the stale check (AC-8.9); the endpoint never answers 503
  for an uncertain decrease. A confirmed decrease answers 201 `{ versionId, changeKind:
  'DECREASE', applied: true, status: 'ACTIVE' }`; a replacing INITIAL answers 201 `{ versionId,
  changeKind: 'INITIAL', applied: true, status: 'OFFERED' }`.
- **AC-8.15** (M4, replace validations) **Given** an `OFFERED` agreement, **When** staff replaces
  its offer through `POST /:id/versions`, **Then** the new terms run exactly the checks of `POST
  /` with `findAgreementBlockers({ at: 'OFFER', replacingVersionId })`, under the agreement lock
  and BEFORE any provider call or write: 422 `AGREEMENT_NO_LINES`, `AGREEMENT_LINE_NOT_PRIVATE`,
  `AGREEMENT_LINE_NOT_CURRENT`, `AGREEMENT_AMOUNT_OUT_OF_RANGE` (floor and cap, CARD),
  `AGREEMENT_GRACE_NOT_BELOW_CYCLE` (D17, CARD), `AGREEMENT_TOURIST_VIP_REDUNDANT` (D18, inside
  and outside the agreement). Apply the D52 matrix: ordinary in-line live subscriptions,
  complements and permanent grants return `warnings`, not 409; only its hard blockers refuse
  (including the cross-vertical VIP live-subscription conflict). The children of a live
  payer of the version being replaced (`replacingVersionId`) are not blockers (they are abandoned
  by the same act, AC-8.6); classify every other row by D52. `AGREEMENT_ALREADY_OFFERED` and
  `AGREEMENT_ALREADY_LIVE` do not apply (same agreement). A replacement by a MANUAL version also
  answers 409 `AGREEMENT_PREVIOUS_NOT_ENDED` while ANOTHER agreement of the customer is not
  `ENDED` or `WITHDRAWN` (D34). On any refusal the old offer, its payer and its links are
  untouched. `POST /:id/versions/preview` runs the same validator with the same
  `replacingVersionId` and writes nothing, so it never reports `AGREEMENT_ALREADY_OFFERED` nor the
  offer's own children; on an agreement that is not `OFFERED` it answers 409
  `AGREEMENT_VERSION_NOT_OFFERED`.
- **AC-8.16** (minor 6, DECREASE validations) **Given** an `ACTIVE` agreement, **When** staff
  publishes a version classified as `DECREASE` ("Version changes and ending"), **Then** before
  any write or provider call it checks exactly: amount between `PROVIDER_AMOUNT_FLOOR_MINOR` and
  `billing.agreementDefaults.maxChargeMinor` (422 `AGREEMENT_AMOUNT_OUT_OF_RANGE`) and grace
  below the cycle (422 `AGREEMENT_GRACE_NOT_BELOW_CYCLE`, D17), both for CARD only (MANUAL checks
  an amount greater than zero), and the payment method, cycle, line set and free items equal to the `ACTIVE`
  version's (else 409 `AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT`). It does NOT re-check
  `AGREEMENT_LINE_NOT_CURRENT`, `AGREEMENT_LINE_NOT_PRIVATE`, `AGREEMENT_TOURIST_VIP_REDUNDANT`
  or the blockers on the unchanged lines: a decrease keeps its lines (AC-2.8). **Given** a
  retired plan version on a line, **Then** a valid decrease still succeeds.
- **AC-8.17** (minor 5, apply refusals) **Given** an `APPLYING` version, **When** staff calls
  `POST .../versions/:versionId/apply` and the payer is not `ACTIVE`, **Then** 409
  `reason: 'AGREEMENT_PAYER_NOT_ACTIVE'`, nothing written and no provider call; **given** the
  payer is `ACTIVE`, the fresh read shows the old amount and the re-sent `changeAmount` is
  definitively refused (as in AC-8.13), **Then** the version becomes `FAILED` (AV7, recorded as
  `agreement_version.failed`), an open MOT:27 is lifted with `liftedBy` = the actor, and the
  answer is 422 `VALIDATION_ERROR`, `reason: 'AGREEMENT_PROVIDER_REJECTED_AMOUNT'`,
  `details.versionId`; **given** the read shows the new amount, **Then** it promotes (AV5, AV4,
  payer `agreement_version_id`, email once, MOT:27 lifted with `liftedBy` = the actor) and
  answers 200 `{ versionId, status: 'ACTIVE' }`; **given** the read shows any third amount (neither
  the old nor the new) and the body carries no `confirmResendOverAmountMinor`, **Then** 409
  `reason: 'AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED'`, `details.providerAmountMinor`, nothing written,
  no `changeAmount` sent, MOT:27 stays open; **given** staff confirms by calling `apply` again with
  `confirmResendOverAmountMinor` equal to the amount the fresh read shows, **Then** it re-sends
  `changeAmount` with the `APPLYING` amount, reads again and takes the branches above (promote,
  refusal -> AV7, or still unknown -> 200 `APPLYING`); a confirmation that no longer matches the
  read answers the same 409 with nothing sent (sixth review M3).
- **AC-8.18** (fifth review M1, decrease racing abandon or AG4) **Given** a published decrease
  whose `APPLYING` row committed and whose `changeAmount` is in flight, **When** a concurrent
  `abandon` (old-amount read) fails the version before the publish's post-provider transaction,
  and the provider then shows the NEW amount, **Then** that transaction re-takes the locks, makes
  no version write, opens `DIVERGENCIA_DE_MONTO` (MOT:5, subject = the payer) and answers 409
  `reason: 'AGREEMENT_VERSION_NOT_APPLYING'`; the version stays `FAILED`, no email is enqueued,
  and the amount retry never re-sends (AC-8.12). **When** instead AG4 ended the agreement (payer
  `CANCELLED`, version `FAILED`) before that transaction, **Then** 409
  `AGREEMENT_VERSION_NOT_APPLYING` with no write and no mark. The same holds for the
  definitive-refusal and the unknown-outcome transactions (no `FAILED` write, no MOT:27 opened),
  for `apply` and `abandon`, which act only on a version still `APPLYING` under an `ACTIVE`
  agreement, and for the consistency job's check (c) (AC-8.9), whose transaction after the
  provider read re-validates the same two conditions and, on a mismatch, writes nothing for that
  payer this run (an `abandon` that failed the version between the job's read and its
  transaction leaves the version `FAILED`, no AV4, no email). Rule: "Post-provider re-validation"
  under "Version changes and ending"; the provider-call and zero-row rules in "Lock order".
- **AC-8.19** (seventh review M3, automatic retry while `APPLYING`) **Given** an `ACTIVE` agreement
  with an `S53` decision inside the 3-day window whose version is `APPLYING`, **When** the
  reconciliation amount comparison reads the preapproval and it shows the `ACTIVE` version's
  (old) amount, **Then** it re-sends `changeAmount` with the `APPLYING` amount; **when** it shows
  any third amount, **Then** it sends nothing and returns the `DIVERGENCIA_DE_MONTO` finding
  (MOT:5 on the payer opened, or accumulated on the open one), and MOT:27 keeps its own rules
  (the fake records zero `changeAmount` calls). Rule: "After `FAILED`" under "Version changes and
  ending".

#### US-9: Permanent grants and agreement settings

- **AC-9.1** **Given** a live child in a vertical, **When** S13 grants a permanent grant
  covering that vertical, **Then** 409 `reason: 'PERMANENT_GRANT_VERTICAL_IN_AGREEMENT'` and
  nothing is written.
- **AC-9.2**: removed 2026-12-25 (D27).
- **AC-9.3** **Given** an ADMIN (who holds `BILLING_SETTINGS_WRITE`,
  `rolePermissions.seed.ts:835`) or any actor without `BILLING_MANAGE_AGREEMENTS`, **When**
  reading or writing `billing.agreementDefaults` or `billing.manualPaymentInstructions`, **Then** 403.
  **Given** an actor with `BILLING_MANAGE_AGREEMENTS`, whatever their role, **When** they save an
  empty `billing.manualPaymentInstructions`, **Then** it is accepted and customers see today's copy
  (D30); a text above 2000 characters answers 400 `VALIDATION_ERROR`.
- **AC-9.4** (seventh review minor 3, S13 versus authorize) **Given** S13 granting vertical V and
  an authorize whose version has a line in V running at once for the same customer, **Then** both
  take the customer's `users` row `FOR NO KEY UPDATE` first ("Lock order"), so exactly one wins:
  either the grant commits and authorize answers 409 `AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT`, or
  the payer and children commit and S13 answers 409 `PERMANENT_GRANT_VERTICAL_IN_AGREEMENT`.
  **Given** a live permanent grant and a live child in the same vertical anyway (seeded),
  **When** the reconciliation sweep runs, **Then** the existing grant fan-out check opens (or
  accumulates) `FAN_OUT_DE_GRANT_INCOMPLETO` (MOT:10) on the child and writes nothing else. A
  ready MANUAL offer creates its children at offer, so the coverage-exclusion race moves there;
  if S13 wins, terms may still be offered in waiting mode without children (AC-12.9, D52).

#### US-10: Admin visibility

- **AC-10.1** **Given** payer rows exist, **When** the admin subscription list loads,
  **Then** it renders them (class `ACUERDO`; the vertical column says "Agreed plan", never
  "unknown") and children show "via agreement" with a link to the agreement, built from the new
  `agreementId: z.string().uuid().nullable()` of `AdminSubscriptionListItemSchema`
  (`subscription-admin.schema.ts:32-56`, inherited by `AdminSubscriptionDetailSchema`, `:70`):
  for the payer its version's agreement, for a child its payer's agreement, `null` otherwise. The
  response parses because `AdminSubscriptionClassSchema` (`:18`) gains `ACUERDO` and the item's
  `paymentMethod` (`:53`) gains `AGREEMENT`; both have their label in es, en and pt. For a payer,
  `price` (and the item's `cycle`) is the amount and cycle of its `agreement_version_id` and
  `planVersion` is null; for a child, `price` is null and `planVersion` is its private version.
- **AC-10.2** **Given** an agreement, **When** its detail loads, **Then** it shows versions,
  payment method, lines with their complements, free items, payer, children, the "Payments" block
  for a MANUAL agreement only (AC-12.39, AC-12.40) and the link state (never the token). The
  payer shown (detail `payer` and list `payerStatus`) is the one the realign act resolves (live
  payer of any version, else the newest by `created_at DESC, id DESC`, "`mapPayerStatus` and the
  realign act"), and `children` lists only that payer's children; an agreement whose versions had
  several payers shows no history sub-list (older payers stay reachable in the admin subscription
  list through `agreementId`, AC-10.1).
- **AC-10.3** (D25, agreement staff gate) **Given** an actor holding an act's usual permission but
  not `BILLING_MANAGE_AGREEMENTS` (an ADMIN today), **When** it calls any admin write endpoint or
  preview whose subject resolves to a payer, a child, a payment of a payer, or a reconciliation
  mark whose subject is a payer or a child (S36 preview and confirm, ACC_8 cancel and its preview,
  pending attempt cancel, courtesy, its revoke and the revoke preview, pause, its preview and
  resume, plan change and `plan-change-options`, refund, mark lift, and registering, registering late
  or as unallocated, or declaring unpaid a manual payment, with their previews (AC-12.37); the
  `/api/v1/admin/billing/agreements*` endpoints are already route-gated, AC-1.2), **Then** it
  answers 403 `FORBIDDEN`, `reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN'` (the existing admin reason,
  `apps/api/src/routes/billing-subscription/admin/cancellation.ts:30,42`), no `details`, nothing
  written and no provider call. Order per `apps/api/docs/error-contract.md` ("The order is the
  contract", lines 10-19): 401, 403 route permission, 400 shape, then 404 for an unknown id, and
  only then this gate, as the FIRST business rule (step 6, "403-gate"), before any other refusal
  of the act (the refusal table, S36's window, courtesy and pause refusals). **Given** an unknown
  id, **Then** 404 as today; **given** a non-agreement row, **Then** the act runs unchanged;
  **given** an actor holding both permissions, **Then** the act runs. Read endpoints (admin
  subscription list and detail, mark listings) are not gated. **Given** the admin subscription
  detail of a payer or child, **When** the user lacks the permission, **Then** it renders no write
  action for that row. Rule: "Permissions and administrative action".
- **AC-10.4** (actions per row) **Given** the admin subscription detail of a CHILD, **Then**
  `SubscriptionActionLinks` renders none of its six actions, only the link to the agreement.
  **Given** the detail of a PAYER and a user holding `BILLING_MANAGE_AGREEMENTS`, **Then** it
  renders cancellation, revocation and refunds, and hides pause (D15), plan change and courtesy
  (D19). **Given** a Partner whose owner has a Partner line in a live agreement, **When** the
  Partner admin page loads, **Then** its billing card (`PartnerBillingSetupCard.tsx`) says that
  the Partner is covered by an agreement, links to it and offers no setup action (AC-7.6).
- **AC-10.5** (permission, not role, D46) **Given** `BILLING_MANAGE_AGREEMENTS`, **When** it is
  granted to a role or to one user other than SUPER_ADMIN, **Then** the assignment is accepted, and
  from the next request that person can list, build and offer agreements, publish private plans and
  edit the two settings, with no code change. **Given** the seeded database, **When** the grants are
  read, **Then** only SUPER_ADMIN holds it. Only a superadministrator grants it (HOS-4498): it is in
  `SUPER_ADMIN_ONLY_PERMISSIONS` and in no SUPER_ADMIN-exclusive list, so whoever does not hold it
  cannot edit, block or delete the account of a person who does.
- **AC-10.6** (no hidden second permission, D46) **Given** a non-SUPER_ADMIN with panel access and
  only that permission, **When** they complete the wizard for a CARD agreement, private plan and
  complements included, **Then** no request answers 403. **When** they open a MANUAL agreement,
  **Then** "Register payment" is not offered, and the block says which permission is missing.

#### US-11: Agreement revenue in analytics (D23)

- **AC-11.1** **Given** a payer, **When** it activates, a charge is credited, a charge is
  rejected, it enters grace (`GRACE_STARTED`), it is suspended for arrears
  (`SUSPENDED_FOR_ARREARS`), it recovers from grace or suspension (`RECOVERED`, including S7 to
  `CANCEL_SCHEDULED`, which emits `RECOVERED` and no `CANCEL_SCHEDULED`, as for a PRINCIPAL
  today, `reactivate-suspended.service.ts:415-428`), it becomes `CANCEL_SCHEDULED` through S11
  (customer, staff via ACC_8, or `endAgreement` SCHEDULED,
  `cancel-active-subscription.service.ts:306`) or through the mirror of our own cancellation
  (`mirror-our-cancellation-on-active.ts:212`, CARD; the paused-cancel emitter is unreachable),
  or it becomes `CANCELLED` through one of our own cancellation paths (S12 service end, direct
  cancel, S36, S52), **Then** exactly one billing fact per act is emitted through
  `billing-fact-sink.ts` with `subscriptionClass: 'ACUERDO'`, `subscriptionId` = payer id,
  amounts in integer centavos, and NO `vertical` key in the fact or in the analytics `properties`
  (the key is absent, not `null` nor `undefined`); the payload parses against
  `BillingAnalyticsEventSchemas`. Every such fact carries `agreement_verticals` (the verticals of
  the lines of the payer's `agreement_version_id`, sorted ascending and comma-joined, e.g.
  `accommodation,partner,venue`) and `line_count` (the number of those lines, an integer). The
  `CANCELLED` fact from an IMMEDIATE end (S52) carries `path: 'AGREEMENT_ENDED'`. The test drives
  the fact through `createAnalyticsFactSink`
  (`apps/api/src/utils/analytics/analytics-facts.ts:267`) with a capture spy and asserts the spy
  was called (the sink admits `ACUERDO`), `!('vertical' in properties)`, and the two agreement
  properties are present with the expected values. **Given** a provider-mirrored cancellation of
  the payer (`process-provider-notice.service.ts` or `mirror-cancelled-on-grace.ts` paths),
  **Then** no `SUBSCRIPTION_CANCELLED` is emitted for the payer (no emitter of it exists on those
  two paths today; V1 adds none). **Given** a MANUAL payer, **Then** its installments emit
  `GRACE_STARTED` when they open and `RECOVERED` when they are registered, once per cycle
  (AC-12.38), and registering one emits no charge-credited fact, as for any manual subscription
  today.
- **AC-11.2** **Given** an agreement child (`PRINCIPAL`, `payment_method = 'AGREEMENT'`),
  **When** anything happens to it or to its payer (activation, `CANCEL_SCHEDULED`,
  cancellation on any path including S52/S50, grace, suspension, recovery, a charge credited
  or rejected on the payer), **Then** ZERO billing facts are emitted with the child's
  `subscriptionId` (the capture spy over the whole act records no call for it).
- **AC-11.3** **Given** any billing event, **When** its payload is validated, **Then**
  `subscription_class` is present; **given** `subscription_class` is `PRINCIPAL` or `COMPLEMENTO`
  and `vertical` is absent, **Then** the catalog schema rejects the payload; **given**
  `PRINCIPAL`/`COMPLEMENTO` with `agreement_verticals` or `line_count`, **Then** it rejects it;
  **given** `ACUERDO` with a `vertical`, or without `agreement_verticals` or `line_count`, **Then**
  it rejects it too; **given** `line_count` above 50 or `agreement_verticals` longer than 500
  characters, **Then** it rejects it; **given** `billing_subscription_cancelled` with
  `path: 'AGREEMENT_ENDED'`, **Then** the catalog accepts it (the `path` enum in
  `catalog-billing.ts` and in `billing-fact-sink.ts` both list it).
- **AC-11.4** **Given** the analytics catalog, **When** its tests run, **Then** the `vertical` enum
  still equals `Object.values(VerticalEnum)` (no fake agreement value), no billing event key matches
  `FORBIDDEN_PROPERTY_KEY_REGEX`, and no billing event carries `pf_entity_id`.
- **AC-11.5** **Given** a payer, **When** it activates through any of the four activation sites
  (AC-5.1), **Then** exactly ONE `SUBSCRIPTION_ACTIVATED` fact is emitted (class `ACUERDO`, from
  `afterAgreementActivated`) and none for its children; the propagation's post-commit emits no
  fact, and `after-activation-commit.ts` never runs for a child or the payer.
- **AC-11.6** **Given** an agreement with 3 lines, **When** the payer enters grace, **Then**
  exactly one `GRACE_STARTED` fact is emitted in total (on the payer, `line_count: 3`), and
  none for any of the 3 children.

#### US-12: Staff collects an agreement by transfer or cash

**As** staff with `BILLING_MANAGE_AGREEMENTS`, **I want** to sell an agreement that the customer
pays by transfer or cash, **so that** a customer without a card gets the same package, and the
registered payment is the acceptance (D27 to D30, D34 to D37).

Rules: "Manual payment (D27-D30, D34-D37)". Every date below is Argentina time (D29). "Registered"
means the instant staff presses Register, never the date of the transfer.

*Data:*

- **AC-12.1** **Given** a version with `payment_method = 'MANUAL'`, **When** any `UPDATE` changes
  the method, **Then** extras 074 raises.
- **AC-12.2** **Given** a MANUAL version, **When** a `CARD` payer or a `provider_link` is inserted
  for it, **Then** extras 075 raises; the same for a `MANUAL` payer of a CARD version.
- **AC-12.3** **Given** a Partner line whose private plan version lists only `CARD` (or only
  `MANUAL`) in `payment_methods`, **When** the agreement is offered with the other method, **Then**
  it is accepted.

*Offer:*

- **AC-12.4** **Given** a customer with no blockers, **When** staff offers a MANUAL agreement with 3
  lines, **Then** in one transaction the agreement and version are `OFFERED`, one `MANUAL` payer
  and 3 children are `PENDING_AUTHORIZATION`, one `AWAITING` installment exists on the payer, and
  the staff notice and the customer mail are enqueued; the provider fake records zero calls.
- **AC-12.5** **Given** a MANUAL offer, **When** any insert of AC-12.4 fails, **Then** nothing is
  stored and no mail is enqueued.
- **AC-12.6** **Given** a line vertical with a standalone live subscription, scoped complement or grant,
  **When** a MANUAL offer is sent, **Then** the terms are offered with warnings and no payer,
  children, installment or payment instructions yet (AC-21.3). **Given** a
  previous agreement of the customer that is `ACTIVE`, **Then** 409, whether or not the two share a
  vertical: `AGREEMENT_PREVIOUS_NOT_ENDED` (D34) when its payer is `CANCEL_SCHEDULED`, else
  `AGREEMENT_ALREADY_LIVE`, as for any offer (AC-1.4).
- **AC-12.7** **Given** the paid-signups freeze is on, **When** staff offers a MANUAL agreement or
  registers its first payment, **Then** both succeed (D36); **When** a customer authorizes a CARD
  one, **Then** `NEW_PAID_SIGNUPS_FROZEN`.
- **AC-12.8** **Given** an amount above `maxChargeMinor`, **When** the offer is MANUAL, **Then** it
  succeeds (D36); **when** it is CARD, **Then** 422 `AGREEMENT_AMOUNT_OUT_OF_RANGE`. A MANUAL
  amount of 0 is refused with 422.
- **AC-12.9** **Given** a customer with nothing in a vertical, **When** a MANUAL offer with a line in it
  and a permanent grant (S13) of it run at once, **Then** at most one coverage family commits:
  if S13 wins, the offer may commit terms only with a warning and WAITING_FOR_TITLES; if MANUAL
  issuance wins, S13 refuses the live child. First registration rechecks D8 (AC-9.4, D52).

*First installment window:*

- **AC-12.10** **Given** a pending MANUAL payer past its window (`PLAZO:10.manualDays`, 7 days),
  **When** S3 runs, **Then** payer and children are `ABANDONED`, the installment is
  `DECLARED_UNPAID`, the agreement is still `OFFERED`, and there are zero provider calls. From then on
  neither My account nor the link shows an amount due or how to pay (AC-12.14, AC-4.14).
- **AC-12.11** **Given** AC-12.10, **When** staff replaces the offer with the same terms, **Then** a
  new version, payer, children and installment exist, with a new last day to pay.
- **AC-12.12** **Given** AC-12.10, **When** the transfer arrives late, **Then** staff registers it as
  unallocated on the abandoned payer, `COBRO_POSTERIOR_A_LA_BAJA` opens, and nothing activates.

*Link page and My account:*

- **AC-12.13** **Given** a pending MANUAL offer and its link, **When** it is opened, **Then**
  `/resolve` answers `MANUAL_PAYMENT_DUE` and the page shows trade name, lines with their
  complements, free items, amount, cycle, last day to pay and how to pay, with no MercadoPago button and
  no email field; the link row is unchanged after any number of visits (D43).
- **AC-12.14** **Given** the same offer, **When** the customer opens My account, **Then** the
  "Agreed plan" card shows the same data and the US-19 response panel: "Accept proposal" opens
  the amount and payment instructions, never CARD authorization. "I'd like to adjust something"
  and "Continue without an agreement" remain visible, including after an adjustment.
  **Given** the installment lapsed while the offer remains `OFFERED`
  (AC-12.10: no payer, `openInstallment` null), **Then** the card says that the payment window ended and
  to contact Hospeda (`billing.agreements.card.MANUAL_OFFER_EXPIRED`), with no amount due, no last day
  to pay and no how to pay (`howToPay` is `null`); "Accept proposal" opens that contact guidance,
  while adjustment and continuation remain visible. Staff can reissue through AC-12.11.
  The link answers 410 `EXPIRED` (AC-4.14); installment expiry alone never withdraws the offer.
- **AC-12.15** **Given** the payment was registered, **When** the link is opened, **Then** 410 with no
  agreement data.
- **AC-12.16** **Given** a MANUAL version, **When** `authorize` is called through the session or the
  link, **Then** 409 `AGREEMENT_NOT_CARD` and nothing is written.

*Activation:*

- **AC-12.17** **Given** a pending MANUAL payer, **When** staff registers the first installment,
  **Then** in one commit payer, children, version and agreement are `ACTIVE`, a receipt exists on
  the payer, `next_charge_at` follows the calendar (AC-12.43), every open link is revoked, one
  `billing.agreement-confirmed` is enqueued, and no signup mail is.
- **AC-12.18** **Given** one open installment, **When** it is registered twice at once, **Then**
  one succeeds, the other answers 409, and there is one receipt and one covered period.
- **AC-12.19** **Given** a pending first installment, **When** its registration races S3 or a withdraw,
  **Then** exactly one wins, with
  no `40P01` and no partial state.
- **AC-12.20** **Given** a first payment that is not registered, **When** staff or the customer do
  anything else, **Then** the agreement does not activate (D28).
- **AC-12.21** **Given** a child id, **When** any manual payment act targets it, **Then** 409
  `AGREEMENT_CHILD_ACT_ON_PAYER` with `details.payerSubscriptionId`.

*Recurring installments:*

- **AC-12.22** **Given** an `ACTIVE` MANUAL payer whose `next_charge_at` (a 1st) has arrived,
  **When** the opening job runs, **Then** one installment with `period_start` = that 1st opens on the
  payer, payer and children enter `GRACE_PERIOD` with the same `grace_ends_at` = 00:00 of the 11th,
  coverage does not change, and the customer gets one mail with trade name, amount, the 10th as the
  last day to pay, and how to pay. **Given** the job was down and first runs on the 4th, or on the
  12th, **Then** the installment opens that day with the same `period_start` (the 1st) and still gives
  ten payable days: `grace_ends_at` = 00:00 of the 14th, or of the 22nd, and the mail names the 13th,
  or the 21st (interpretation, told to the owner: it happens only after an outage of the job).
- **AC-12.23** **Given** a due installment, **When** the opening job runs twice, **Then** there is
  still one installment and one mail.
- **AC-12.24** **Given** AC-12.22, **When** staff registers the payment, **Then** payer and children
  are `ACTIVE` and `next_charge_at` is the 1st of the next cycle.
- **AC-12.25** **Given** private plans with `grace_days = 3`, **When** an installment opens on the
  1st, **Then** it is still payable until the 10th: neither the plan nor the version supplies a
  grace for MANUAL.

*Unpaid, late, unallocated:*

- **AC-12.26** **Given** a payer whose term has passed, **When** the expiry job runs, or **when** staff
  declares the installment unpaid before that, **Then** payer and children are `SUSPENDED`, one
  coverage loss per child vertical is recorded, and one mail lists the lines.
- **AC-12.27** **Given** AC-12.26, **When** staff previews the late payment, **Then** the preview lists
  what returns per line, the period it will cover and the next installment; **When** confirmed,
  **Then** payer and children are `ACTIVE` and one coverage event per child vertical is sent.
- **AC-12.28** **Given** an `ACTIVE` payer with its period paid, **When** a second transfer is
  registered, **Then** it is unallocated, `COBRO_DUPLICADO` opens on the payer and no state changes.

*Price decrease:*

- **AC-12.29** **Given** an `ACTIVE` MANUAL agreement, **When** staff publishes a lower amount,
  **Then** the old version is `SUPERSEDED` and the new one `ACTIVE` (AV9) at the same instant, one
  `billing.agreement-price-decreased` is enqueued, the free items are copied, the next installment asks for
  the new amount, and the fake records zero calls.
- **AC-12.30** **Given** an open installment, **When** a decrease is published, **Then** 409
  `AGREEMENT_PAYER_NOT_ACTIVE`. **Given** an `ACTIVE` payer with `next_charge_at <= now` (the
  installment is due and the opening job has not opened it yet), **Then** the same 409 and nothing is
  written: an installment already due is always charged at the amount in force on its 1st. **Given**
  the "Lower the price" dialog of a MANUAL agreement, **Then** before confirming it states that rule and
  the date from which the new amount applies, and while an installment is due or open it says to
  register that payment first and offers no confirm.
- **AC-12.31** **Given** a receipt issued before the decrease, **When** it is opened later,
  **Then** it still shows the old amount.

*Withdraw, cancel, end, revoke, receipt:*

- **AC-12.32** **Given** a pending MANUAL offer, **When** staff withdraws it, **Then** payer and
  children are `ABANDONED`, the installment `DECLARED_UNPAID`, the agreement `WITHDRAWN`, with zero
  provider calls.
- **AC-12.33** **Given** an `ACTIVE` MANUAL payer, **When** the customer cancels, **Then** it is
  `CANCEL_SCHEDULED` until the end of the paid period, no installment opens meanwhile, and at S12
  `end_reason = 'CUSTOMER_CANCELLED'`; **When** staff schedules it, **Then** `STAFF_CANCELLED`.
- **AC-12.34** **Given** an open installment, **When** staff ends IMMEDIATE, **Then** payer and
  children are `CANCELLED`, the installment `DECLARED_UNPAID`, with no refund and no provider call.
- **AC-12.35** **Given** a payment registered 9 days ago, **When** staff revokes, **Then** one refund
  in `REQUESTED` for the full installment exists on the payer's payment and no money moves (D37);
  **When** staff settles it as `TOTAL`, **Then** the covered period is released. **Given** 11 days,
  **Then** `REVOCATION_WINDOW_CLOSED`.
- **AC-12.36** **Given** a 3-line MANUAL agreement, **When** a payment is registered, **Then** the
  receipt shows the three lines, the version's amount, the covered period and the manual method.

*Permissions, analytics, admin:*

- **AC-12.37** **Given** an actor with `BILLING_REGISTER_MANUAL_PAYMENT` but not
  `BILLING_MANAGE_AGREEMENTS`, **When** they preview or register on a payer, **Then** 403 and nothing
  is written; the same for declare unpaid, late and unallocated.
- **AC-12.38** **Given** a MANUAL agreement, **When** one full cycle passes, **Then** exactly one
  `GRACE_STARTED` and one `RECOVERED` are emitted, on the payer, with class `ACUERDO`, and none for
  a child.
- **AC-12.39** **Given** an offered MANUAL agreement, **When** staff opens its detail, **Then** they
  register the first payment there and see the agreement `ACTIVE` without leaving the page.
- **AC-12.40** **Given** a CARD agreement, **When** its detail loads, **Then** the "Payments" block
  is not shown.

*Changing the method:*

- **AC-12.41** **Given** an `OFFERED` CARD agreement, **When** staff replaces it with MANUAL, **Then**
  the AC-8.6 card sequence closes the old payer first and the MANUAL offer is created after it, never
  both live; and the other way round.
- **AC-12.42** **Given** an `ACTIVE` agreement, **When** a version with the other method is published,
  **Then** 409 `AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT` (D35).

*Calendar (D29):*

- **AC-12.43** **Given** a monthly MANUAL agreement, **When** staff registers the first payment on
  March 1, March 6 or March 14, **Then** `next_charge_at` is April 1 and that installment is payable
  from April 1 to April 10.
- **AC-12.44** **Given** the same agreement, **When** the first payment is registered on March 15,
  March 20 or March 31, **Then** `next_charge_at` is May 1 and that installment is payable from May 1
  to May 10. The first installment is one whole installment in every case of AC-12.43 and AC-12.44,
  never prorated.
- **AC-12.45** **Given** an annual MANUAL agreement, **When** the first payment is registered on March
  14, 2027, **Then** the next installment opens on March 1, 2028; registered on March 15, 2027,
  **Then** it opens on April 1, 2028.
- **AC-12.46** **Given** a pending first installment, **When** it is registered on March 14 at
  23:59:59.999 Argentina time (March 15, 02:59:59.999 UTC), **Then** the entry day is 14; one
  millisecond later it is 15. The result is the same with the process running in UTC and in
  `America/Argentina/Buenos_Aires`.
- **AC-12.47** **Given** an installment opened on the 1st, **When** staff registers it on the 10th at 23:59:59.999,
  **Then** it is on time. **Given** it is still unregistered at 00:00 of the 11th, **When** the next
  hourly expiry run executes, **Then** the agreement is `SUSPENDED`. A registration that commits
  between 00:00 of the 11th and that run is still on time, as for every manual subscription.
- **AC-12.48** **Given** a transfer sent on the 10th, **When** staff registers it on the 12th,
  **Then** the agreement was suspended on the 11th and the registration is a late payment
  (AC-12.51): the date of the transfer never decides.
- **AC-12.49** (year wrap) **Given** a monthly agreement, **When** the first payment is registered on
  December 14, 2027, **Then** the next installment opens on January 1, 2028; on December 15 or
  December 31, 2027, **Then** on February 1, 2028. **Given** an annual one registered on December 15,
  2027, **Then** on January 1, 2029.
- **AC-12.50** **Given** a MANUAL offer, **When** its first payment is registered 5 days later,
  **Then** the installment's `period_start`, set at the offer, becomes the registration instant in
  the same transaction, and the covered period and the receipt run from that instant to
  `next_charge_at`. A recurring installment keeps its 1st as `period_start` whatever day it is
  registered.
- **AC-12.51** (interpretation, told to the owner) **Given** a monthly agreement suspended on April 11,
  **When** the payment is registered on April 12, **Then** the period is re-dated to that instant and
  the next installment opens on May 1; registered on April 20, **Then** on June 1; registered on May
  5, **Then** on June 1. The late registration day is a new entry day.
- **AC-12.52** **Given** a MANUAL payer, **When** it is cancelled at period end, **Then**
  `service_ends_at` is the `next_charge_at` the calendar gave, never `period_start` plus a number
  of UTC months.
- **AC-12.53** **Given** an open MANUAL installment, the first one included, **When** the customer
  opens My account, **Then** exactly one pending item exists for the agreement, linking to the
  "Agreed plan" card, and the same payer is not also counted as an overdue plan payment (D42,
  AC-3.21). **When** it is registered, declared unpaid or abandoned, **Then** the item disappears.
- **AC-12.54** (how to pay, D30) **Given** an actor with `BILLING_MANAGE_AGREEMENTS`, **When**
  they save a text in "How to pay an agreement", **Then** the link page, My account and the
  installment mail show it as plain text with its line breaks, in every locale as written.
  **Given** it is empty or was never set, **Then** they show today's copy ("the team sends you the
  details"). **Given** an actor without `BILLING_MANAGE_AGREEMENTS`, **When** they write it,
  **Then** 403. A text over 2000 characters is a 400, and markup in the text is shown literally.

#### US-13: Referrals and agreements

**As** the owner, **I want** an agreement customer to count for whoever referred them, without
giving the agreement customer referral benefits, **so that** the program pays for real customers
and a negotiated price is not discounted twice (D33).

Rules: "Referrals (D33)". The hold is today's: a second payment, or `referral_program.hold_days`.

- **AC-13.1** **Given** a referred customer with a CARD agreement, **When** the payer's first charge is
  credited, **Then** the referral moves `SIGNED_UP -> QUALIFYING` with `first_charge_payment_id`,
  and the referrer gets one `FIRST_PAYMENT` mail.
- **AC-13.2** **Given** a referred customer with a MANUAL agreement, **When** staff registers the first
  payment, **Then** the same happens with `first_charge_manual_payment_id`, and
  `first_charge_payment_id` stays NULL.
- **AC-13.3** **Given** any manual subscription that is not an agreement, **When** its payment is
  registered, **Then** no referral changes, as today.
- **AC-13.4** **Given** AC-13.1 or AC-13.2, **When** a second payment of the same payer is credited or
  registered, or the hold days pass, **Then** the sweep moves the referral to `QUALIFIED` and the
  reward follows today's rules.
- **AC-13.5** **Given** a referral in `QUALIFYING`, **When** the first payment is refunded in full or
  in part before the hold is met, by the provider or by an external settlement of a manual payment,
  **Then** it is `VOIDED` with `REFUNDED`. A refund still in `REQUESTED` voids nothing.
- **AC-13.6** **Given** a referred customer, **When** the referral step fails while a payment is
  credited or registered, **Then** the payment still commits, and the hourly sweep repairs the
  referral from the payer's first covered period. **When** the void step fails, **Then** the sweep
  repairs the void.
- **AC-13.7** **Given** a customer who already paid another subscription by card, or a previous
  agreement by either method, **When** the first payment of the new agreement arrives, **Then** the
  referral is `VOIDED` with `PRIOR_SUBSCRIBER`.
- **AC-13.8** **Given** a referred customer with an agreement offered, authorized or paid, **Then** no
  promotion is attached to it and its amount is the version's amount. **Given** the customer has a
  live or past paid agreement, **When** they buy another plan, **Then** `referee-discount` answers
  not eligible.
- **AC-13.9** **Given** a customer whose only title is an agreement, **When** they open "Referidos",
  **Then** they see their past referrals and banked months, no code, no link and no share button; the
  invite card is not shown anywhere, and no code is generated for them.
- **AC-13.10** **Given** that customer shared a code before, **When** a new person signs up with it,
  **Then** no referral is created and the signup continues; the invited banner of the code is not
  shown. Referrals created before the agreement keep their course.
- **AC-13.11** **Given** that customer has banked months, **When** the sweep runs, **Then** no courtesy
  is applied to a child or the payer and the months stay banked. **When** the customer later has an
  ordinary subscription or a running trial, **Then** link, attribution and rewards work again with no
  staff act.
  The first sweep that keeps a month banked for them sends the `MONTH_BANKED` mail, once per referral
  as today, with its own reason (owner decision, 2026-12-27; engine and mail reason
  `AGREEMENT_ONLY`, copy key `notifications.referralProgress.bankReasonAgreementOnly`):
  - es: "Por qué: tu acuerdo comercial no usa los meses gratis por recomendaciones."
  - en: "Why: your commercial agreement does not use free months from referrals."
  - pt: "Por quê: seu acordo comercial não usa os meses grátis por indicações."

  It applies only when the agreement is their only title, by the same predicate as AC-13.9. A
  customer with no title keeps the "no active subscription" reason, and one whose ordinary
  subscription still gives them a title, with or without an agreement, keeps the reason of that
  subscription. An ordinary subscription that is suspended, not authorized yet or paused by the
  customer is not a title, so next to an agreement the reason is `AGREEMENT_ONLY`, as "Referidos"
  shows. A month paused by a courtesy is not agreement-only (AC-13.12). The reason is
  durable and is retried on every run, exactly like `NO_SUBSCRIPTION`.
- **AC-13.12** **Given** a customer with an agreement and also an ordinary paying subscription in
  another vertical, or a running trial, **When** they open the referral screen or somebody uses their
  code, **Then** nothing in AC-13.9 to AC-13.11 applies: the
  agreement is not their only title.

#### US-14: Complements and free items

**As** staff with `BILLING_MANAGE_AGREEMENTS`, **I want** to add existing add-ons and free text
extras to an agreement, **so that** the customer sees everything that was negotiated in one place
and one price (D39, D40).

Rules: "Complements and free items (D39, D40)". Nothing is sold on top of an agreement (D20).

- **AC-14.1** **Given** a venue line based on a plan with 10 photos per venue, **When** staff adds
  "+20 photos" with quantity 2, **Then** the private version stores `max_photos_per_venue = 50`, one
  `private_plan_complement` row with quantity 2, and no `addon_instance` nor `COMPLEMENTO` exists.
- **AC-14.2** **Given** a base value that is unlimited, **When** any quantity is added, **Then** the
  stored value stays unlimited. **Given** the base has no row for the key, **Then** the base counts
  as 0.
- **AC-14.3** **Given** no unlimited source, **When** the sum reaches or passes the unlimited value,
  **Then** 422 `VALIDATION_ERROR` and nothing is written.
- **AC-14.4** **Given** the "featured" add-on of 7 or 30 days, **When** it is added to a line, **Then**
  every listing of that vertical of the customer is featured from activation until the agreement stops
  covering it, listings created later included; its number of days is ignored. **When** the
  agreement is suspended or ends, **Then** they stop being featured, unless another source features
  them.
- **AC-14.5** **Given** an add-on that grants an entitlement (featured, statistics, departures),
  **When** the quantity is 2 or more, **Then** 422 `PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE`.
- **AC-14.6** **Given** an add-on of `USER` scope, one that is not compatible with the line's vertical,
  a retired one, a version that is not the one on sale, or one that needs a capability the resulting
  plan does not grant, **When** staff adds it as a complement, **Then** 422
  `PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE` with `details.why`, and nothing is written.
- **AC-14.7** **Given** a private version with complements, **When** staff publishes a new version from
  it without touching anything, **Then** the stored values are identical: complements are never added
  twice. **Given** staff drops a complement from the new version, **Then** its additive limits are
  subtracted, and the editor warns that the entitlements, unlimited limits and `MAX` limits it granted
  stay in the plan unless staff removes them.
- **AC-14.8** **Given** a private version with complements used by two agreements, **When** staff
  publishes a version with other complements, **Then** both live agreements keep theirs.
- **AC-14.9** **Given** an agreement with complements, **When** the customer opens the link page or My
  account, **Then** each line lists them by their customer-facing name with the quantity when it is
  above 1, never as catalog keys; the installment and confirmation mails list them the same way.
- **AC-14.10** **Given** an offered agreement, **When** one of its add-ons is retired, renamed or gets a
  new version, **Then** what the agreement grants does not change.
- **AC-14.11** **Given** staff types free items ("Photo session", "Banner in the July newsletter"),
  **When** the offer is saved, **Then** they are stored in order on the version and shown on the link
  page, in My account and in the admin detail. No job, notice or state follows them.
- **AC-14.12** **Given** 21 items, an empty item or one over 300 characters, **Then** 400. **Given** an
  offered or active version, **When** an item is updated or deleted, **Then** extras 074 raises.
- **AC-14.13** **Given** an `ACTIVE` agreement, **When** its price is lowered, **Then** the new
  version has the same items in the same order, and the same plan versions, so the same complements.

#### US-15: The CRM sees the agreement

**As** the sales team, **I want** the CRM to receive each agreement with its verticals, payments and
price changes, **so that** the customer's file is complete (D41).

Rules: "CRM feed (D41)". The payer is reported as one subscription; children are not reported.

- **AC-15.1** **Given** a 3-line agreement, **When** its payer is created (at authorize for CARD, at the
  offer for MANUAL), **Then** exactly one `subscription.created` is emitted, with `class: 'ACUERDO'`,
  `subject.vertical: null`, `plan: null`, `addon: null`, the payment method, and `agreement` with
  trade name, amount, cycle, the three lines with their complements, and the items.
- **AC-15.2** **Given** the same agreement, **When** it goes through activation, grace, suspension,
  return and end, **Then** every payer status change emits one `subscription.status_changed` with
  `subject.vertical: null`, and children emit no event at all, `subscription.plan_changed` included.
- **AC-15.3** **Given** a payer, **When** a charge is credited or a payment is registered, **Then**
  one `payment.credited` with `subscriptionClass: 'ACUERDO'`, `plan: null`,
  `addonInstanceId: null`, `source` `card` or `manual`, `sequence` counted on the payer, and
  `chargedAmountMinor` = the charged amount (CARD) or the amount of the version in force for the
  period (MANUAL).
- **AC-15.4** **Given** a MANUAL agreement, **When** its first payment is registered on March 20,
  **Then** `periodStart` is the registration instant and `periodEnd` is May 1 at 00:00 Argentina time.
- **AC-15.5** **Given** a payer, **When** it has a refund, a chargeback or a reversed chargeback,
  **Then** `payment.refunded`, `payment.released` and `payment.chargeback_reversed` are emitted
  with a null vertical and the payer's `subscriptionId`; no fact ends in `PAYMENT_WITHOUT_OWNER`.
- **AC-15.6** **Given** an `ACTIVE` agreement, CARD or MANUAL, **When** a price decrease takes
  effect, **Then** exactly one `agreement.version_changed` is emitted with both versions, both
  amounts and the effective instant. A decrease that fails or is abandoned emits nothing.
- **AC-15.7** **Given** a private plan, **When** a version of it is published or stops being
  current, **Then** no `catalog.changed` is emitted and the integration catalog does not list it.
- **AC-15.8** **Given** an ordinary subscription event, **When** its `subject.vertical` is null, **Then**
  the envelope schema still refuses it: only `ACUERDO` may omit the vertical.
- **AC-15.9** **Given** an agreement whose events were already emitted, **When** the historical backfill
  runs, **Then** no event is duplicated, and an agreement never emitted produces its
  `subscription.created`, credits and version changes, with no child event.
- **AC-15.10** **Given** past agreement events, **When** the customer closes the account, **Then**
  the trade name and the items of past agreement events are overwritten, and later events carry neither.
- **AC-15.11** (release gate) **Given** the CRM does not yet accept class `ACUERDO`, a null vertical and
  `agreement.version_changed`, **When** the feature reaches production, **Then** no agreement is
  created there. The code may be merged
  into the umbrella and, once the umbrella is promoted, tried in staging before that.

#### US-16: The agreement customer gets the usual notices

**As an** agreement customer, **I want** the same reminders as with a separate subscription, **so
that** I am never surprised by a charge or a suspension (D44).

Rules: "Automatic notices of an agreement (D44)". "Sent" means one mail per agreement, on the payer,
to the account email and in the account locale.

- **AC-16.1** (CARD, renewal) **Given** an `ACTIVE` CARD payer, monthly or annual, **When** the
  renewal job runs 5 days and 1 day before `next_charge_at` (the PLAZO:13 offsets in force), **Then**
  each run enqueues exactly one `billing.renewal-upcoming` to the account email, naming the trade
  name, the verticals and the charge date.
- **AC-16.2** (MANUAL, renewal) **Given** an `ACTIVE` MANUAL payer whose next installment opens on the
  1st, **When** the job runs at the same offsets, **Then** one mail per offset says that the
  installment opens on the 1st, is payable until the 10th, and how to pay.
- **AC-16.3** (CARD, failed charge) **Given** a CARD payer, **When** it enters `GRACE_PERIOD`,
  **Then** the customer gets one `billing.grace-started`, one `billing.grace-reminder` per PLAZO:20
  offset that falls inside the grace, and one `billing.arrears-suspension` if the grace ends unpaid.
- **AC-16.4** (MANUAL, a whole month) **Given** a MANUAL agreement and PLAZO:20 = `[3]`, **When** the
  clock goes from 25 March to 11 April with no payment, **Then** the customer gets, in this order: the
  renewal mails of the PLAZO:13 offsets, one `billing.manual-installment-opened` on 1 April, one grace
  reminder that names 10 April as the last day, and one `billing.arrears-suspension` on 11 April. No
  `billing.grace-started` leaves. Staff gets its own `billing.manual-installment-unpaid` on 1 April.
- **AC-16.5** (never one per child) **Given** an agreement with five lines, **When** any notice job or
  any payer transition runs, **Then** the outbox gains at most one row per notice, recipient and
  moment, and none whose subject is a child.
- **AC-16.6** (idempotent) **Given** a day with a notice due, **When** the job runs twice, or stops
  halfway and runs again, **Then** no second mail is enqueued.
- **AC-16.7** (paid in time) **Given** a MANUAL installment registered on the 2nd, **When** the reminder
  job runs later, **Then** no grace reminder leaves.
- **AC-16.8** (no PLAZO:20) **Given** no PLAZO:20 value in the deadline version in force, **When** the
  reminder job runs, **Then** no grace reminder leaves, for an agreement or for any other
  subscription, and the job does not fail.

#### US-17: Private plans keep up with public launches

**As an** agreement customer, **I want** my plan to receive what Hospeda adds to the plan it is based
on, **so that** a negotiated plan never falls behind (D45).

Rules: "Public launches reach private plans (D45)".

- **AC-17.1** (seed, default) **Given** private plan P based on X, with a live child on an old version
  of P, **When** a data-migration adds an entitlement to X without excluding private plans, **Then**
  every version of P has it, the child has it with the same `plan_version_id`, and no line, agreement
  version or `provider_link` changes.
- **AC-17.2** (admin, default) **Given** the same P, **When** staff publishes a version of X with one
  new entitlement and one higher limit, **Then** P receives both in the same transaction and the
  customer's next request sees them. **When** the publication fails, **Then** P does not change and no
  mail is enqueued.
- **AC-17.3** (opt out) **Given** a launch that excludes private plans with a reason, **When** it runs,
  **Then** no private plan changes and no mail leaves; the reason is in the migration's `meta` or in
  the audit entry. **When** an admin request excludes them without a reason, **Then** 400
  `VALIDATION_ERROR`.
- **AC-17.4** (guard) **Given** a new data-migration that adds a key to a public plan and declares
  neither mode, **When** `check:catalog-additive-grant` runs, **Then** it fails and names the file.
- **AC-17.5** (raise) **Given** private plans based on X with 5, 10, 15, 30 and unlimited, **When** X
  raises that limit from 10 to 20, **Then** those with 10 and 15 get 20, the one with 30 keeps 30, the
  one with 5 keeps 5, and the unlimited one stays unlimited. **Given** one whose own value is 0,
  **When** the same raise runs, **Then** its own value stays 0 (D49). **Given** an own value of 0 and an
  old public value of 0, **When** X raises that limit from 0 to 20, **Then** the own value is 20.
- **AC-17.6** (complements) **Given** a private plan with 10 of its own plus a complement of 40 (stored
  50) and a `SUM` limit, **When** X goes from 10 to 20, **Then** the stored value is 60, and its own
  value reads 20.
- **AC-17.7** (never less) **Given** a private plan based on X, **When** X loses an entitlement or
  lowers a limit, **Then** the private plan does not change.
- **AC-17.8** (database) **Given** a published PRIVATE version, **When** a statement lowers a limit,
  changes a key, deletes a row, or raises a limit without the signal, **Then** the database raises.
  **Given** a PUBLIC version, **When** any UPDATE reaches its limits or entitlements, **Then** it
  raises, with or without the signal.
- **AC-17.9** (one mail) **Given** an agreement with three lines, **When** a launch adds features to the
  plans of two of them, **Then** the customer gets one mail listing what was added per vertical, by its
  public name in the account's language, and saying that the price does not change. No catalog key
  appears.
- **AC-17.10** (who gets it) **Given** agreements `OFFERED`, `ACTIVE`, in grace, scheduled to end,
  suspended and ended on the same private plan, **When** a launch adds something to it, **Then** only
  the `ACTIVE`, in-grace and scheduled-to-end ones get the mail.
- **AC-17.11** (idempotent) **Given** a launch that already ran, **When** it runs again, **Then**
  nothing changes and no second mail is enqueued. **Given** a launch that changes nothing in a
  private plan, **When** it runs, **Then** no mail leaves for it.
- **AC-17.12** (concurrency) **Given** a private plan, **When** a launch and a new version of it are
  published at once, **Then** the `plan` row lock serializes them, without `40P01`.

#### US-18: The customer does not need to create an account

**As** staff with `BILLING_MANAGE_AGREEMENTS`, **I want** to offer an agreement to somebody without an
account, **so that** they can pay without registering (D47).

Rules: "Customer account (D47)".

- **AC-18.1** **Given** an email with no account, **When** I offer the agreement with that email and a
  name, **Then** one transaction creates an unclaimed account (role USER, no password, unverified
  email) and the agreement, and no account mail leaves.
- **AC-18.2** **Given** an email with no account, **When** I leave the wizard, preview, or the offer is
  refused for any reason, **Then** no account exists.
- **AC-18.3** **Given** the email already has an account, in any letter case, **When** I submit it as
  new, **Then** 409 `AGREEMENT_CUSTOMER_EXISTS` with its id, that account does not change, and the
  wizard offers to continue with it. **Given** an email with no account, **When** two offers for it are
  submitted at once, **Then** one is 201, the other gets that 409, and there is one account.
- **AC-18.4** (pay without an account) **Given** an unclaimed customer, **When** they authorize a CARD
  agreement from the signed link, or staff registers the MANUAL payment, **Then** it activates and
  covers its verticals. No step asks them to sign in.
- **AC-18.5** **Given** an unclaimed customer, **When** the agreement is activated, **Then** the claim
  link leaves once. **Given** the process stopped before sending it, **When** the next daily run
  executes, **Then** it sends it. **Given** a claimed customer, **When** the agreement is activated,
  **Then** no claim mail leaves.
- **AC-18.6** **Given** an unclaimed account with an agreement `OFFERED`, `ACTIVE` or `ENDED`,
  **When** 60 days pass, or the customer presses "I did not ask for this", **Then** the account,
  its listings and its agreement stay. The second case answers 409 `ACCOUNT_HAS_AGREEMENT`, and
  staff is told. **Given** its only agreement is `WITHDRAWN`, **When** either happens, **Then** it
  is removed as today.
- **AC-18.7** **Given** an unclaimed customer, **When** they later sign up with that email, by
  password or Google, **Then** they get the claim link and, once claimed, see the agreement in My
  account. No second account is created.
- **AC-18.8** **Given** an unclaimed customer, **When** staff with access prepares listings,
  **Then** they stay unpublished until the claim, and the agreement detail says it. **When** the
  customer claims, **Then** the chosen listings are published under the agreement, and no trial is
  announced or started in a covered vertical.
  **Given** an agreement that gives no service in a vertical yet (its child is
  `PENDING_AUTHORIZATION`, or suspended), **When** the customer claims, **Then** the claim succeeds
  and the listings of that vertical stay in draft (`state: 'PENDING'`), with no trial; the sign-in
  that follows the start of the agreement publishes the chosen drafts in its now-covered verticals.
  While a current INITIAL offer remains unanswered, uncovered drafts in ALL verticals stay pending
  (AC-19.1). On expiry, staff withdrawal or confirmed customer continuation, those drafts require
  an explicit Publish press and the ordinary trial explanation; sign-in never starts that trial
  (AC-19.7). Existing independent coverage still permits ordinary publication within quota.
  The claim preview announces no new trial in any vertical while that offer is current, and
  the claim page explains the pending proposal with a link to the protected response panel
  in My account after claiming. It exposes no private titles through the claim token.
  The wait belongs to `agreement_id`: replacing V1 with V2 is not an agreement closure.
  On activation, only drafts in newly covered verticals resume automatically; other waiting
  drafts become `EXPLICIT_PUBLICATION_REQUIRED`, including on subsequent sign-ins.
- **AC-18.9** **Given** a banned or system account, **When** it is chosen, **Then** 422
  `AGREEMENT_CUSTOMER_UNAVAILABLE`.
- **AC-18.10** **Given** an unclaimed customer, **When** an agreement mail is sent, **Then** it has no
  button to My account.

#### US-19: Respond to an offer before starting uncovered publication (M1)

**As** a customer with an unanswered offer, **I want** to understand my choices before starting
a new service, **so that** neither a free trial nor an agreement starts by accident.

- **AC-19.1** **Given** agreement `OFFERED` and its current `INITIAL` version `OFFERED`, still
  valid under the offer-response policy, **When** publication without existing coverage is
  attempted, **Then** it fails with 409 `AGREEMENT_RESPONSE_REQUIRED`, without publishing,
  starting/consuming a trial or charging. This applies to every vertical, even one absent from
  the offer, and to customer, staff, claim, sign-in resumption, MCP and import paths.
  Claim preview suppresses all new-trial promises and gives the pending-proposal reason;
  its page links to My account's three choices after claim (AC-18.8).
- **AC-19.2** **Given** an existing title that permits publication now without starting a trial
  (a subscription giving service, permanent grant or already-active trial), **When** publishing
  within its quota during that offer, **Then** the ordinary publication checks run and the
  offer adds no refusal. Existing published listings, payments, limits and trial clocks are
  unchanged. A merely live but uncovered suspended/pending subscription is not coverage.
- **AC-19.3** **Given** that offer, **When** any path starts a free trial, including tourist
  `start_button_pressed`, **Then** the same refusal occurs under the trial's lock, even without
  a listing. **Given** offer creation racing trial start or publication, **When** they commit,
  **Then** the shared customer serialization decides a single order: an already-started trial
  stays valid, otherwise the offer prevents starting it. A failed policy read does not grant access.
- **AC-19.4** **Given** the refusal, **When** the customer views the response panel, **Then** it
  explains the unanswered proposal and shows "Accept proposal", "I'd like to adjust something"
  and the less prominent, always visible "Continue without an agreement". Accept navigates to
  CARD authorization or MANUAL instructions, without unlocking before activation. US-21 replaces
  only the first action with "I'm interested" when existing titles prevent activation. No
  refusal/rejection wording or equivalents appears in these customer choices in any locale.
- **AC-19.5** **Given** the offered version, **When** the customer submits 1–2000 trimmed characters
  describing an adjustment, **Then** the request, author, version and time persist, one staff
  notice is queued, and the customer sees confirmation after reload. The terms, status and
  publication block stay unchanged; continuation remains visible. Replaying the same request
  id writes and notifies once; markup is displayed literally, never logged as free text.
- **AC-19.6** **Given** the continuation action, **When** its confirmation opens, **Then** it lists
  the actual proposal's plans, complements and free items that will be forgone, separate
  subscription/payment administration and public-price exposure. Different billing dates are
  stated as possible unless the dates are known to differ. A higher-price claim appears only
  with a complete comparable public quote for the same verticals and cycle, strictly greater
  than this offer; unavailable, equal or cheaper comparisons never claim savings.
  A8.26 supplies this optional quote independently; without it `comparison` is null and the
  panel and confirmation remain fully functional with no monetary claim.
- **AC-19.7** **Given** explicit confirmation, **When** safe withdrawal succeeds, **Then** the
  agreement and current version are `WITHDRAWN`, reason `CUSTOMER_CONTINUED_WITHOUT_AGREEMENT`,
  links are revoked, staff is notified once and the customer returns to ordinary publication
  and trial rules. **Given** expiry or staff withdrawal instead, **Then** the block also ends.
  In all three cases claim drafts stay drafts until an explicit Publish press; no sign-in,
  sweep or refresh auto-publishes them or starts a trial.
- **AC-19.8** **Given** a pending checkout, an in-flight creation, unresolved payment or a race
  with activation, **When** continuation or eligible expiry under AC-21.5 requests closure, **Then** the AC-8.6 closure
  protocol is used, never a status-only update: refuse/keep processing until the outcome is
  known, preserve and retry cancellation, and apply AC-5.8 to a late charge. Never report a
  completed exit while an authorization can still charge. A MANUAL open installment closes
  with its family. Duplicate confirmation produces one withdrawal and one staff notice.
- **AC-19.9** **Given** another customer's id, an impersonated session or a stale version,
  **When** a response is sent, **Then** respectively 404, 403 or 409 with no write or notice.
  Staff publication displays the reason but cannot respond for the customer. Public signed-link
  possession alone grants none of adjustment, interest or continuation.

#### US-20: Understand and use the active package (M2)

**As** a customer whose agreement just activated, **I want** to see what is ready and what I can
add, **so that** I can start using every included service.

- **AC-20.1** **Given** the first activation of a CARD or MANUAL agreement, **When** its owner next
  opens My account, **Then** "Your agreement is active" is highlighted with the included plans,
  complements, free items, actual published listings and one appropriate next action per vertical
  that still needs content. Authorization return alone, interest and an unpaid installment do
  not trigger it; an unclaimed customer sees it after claiming.
- **AC-20.2** **Given** that welcome was displayed and acknowledged, **When** the account is opened
  again or from another device, **Then** it is not highlighted again; its summary remains
  reachable in My account. A price decrease or duplicate activation does not reset the marker.
  Failed reads do not acknowledge it and do not claim that nothing is published.
- **AC-20.3** **Given** pending claim drafts in newly covered verticals, **When** the existing
  activation/next-sign-in resumption publishes them through normal checks, **Then** the welcome
  reflects their real results, not a promise of publication. Incomplete or over-quota drafts
  link to their editor; tourist links to its service, Partner to its existing profile flow,
  never to a nonexistent listing creator.

#### US-21: Offer to a customer who already pays (M3)

**As** staff, **I want** to negotiate while a customer uses an existing plan, **so that** they can
express interest and authorize after its paid service ends, with no double commitment.

- **AC-21.1** **Given** each standalone live status, a scoped complement or permanent grant in a
  proposed vertical, **When** eligibility, preview, offer or replacement runs, **Then** warnings
  list the existing rows without disabling selection. The D52 matrix's remaining hard blockers
  still refuse. **When** authorization or first MANUAL registration runs, **Then** AC-3.7 still
  refuses real blockers, excluding only the same attempt's children as before.
- **AC-21.2** **Given** such an offer, **When** the authenticated customer presses "I'm interested",
  **Then** interest is persisted once per version and staff is notified once; no checkout,
  payment, cancellation, trial or coverage is created. Their current titles keep operating.
  Staff schedules paid plans to end with existing tools; interest never schedules that end.
- **AC-21.3** **Given** a MANUAL offer with existing-title warnings, **When** staff offers it,
  **Then** only agreement/version/lines/items are created, with `WAITING_FOR_TITLES`; no payer,
  children, installment or instruction to transfer. **When** its blockers have cleared,
  **Then** one locked readiness act issues its family and first installment, starting the
  ordinary seven-day payment window then, never at the original offer. First registration
  rechecks blockers and rolls back on conflict. A blocker-free MANUAL offer keeps AC-12.4.
- **AC-21.4** **Given** a current offer made with existing-title warnings or one that had
  activation blockers, with or without recorded interest, **When** reevaluation finds all
  activation blockers gone, **Then** one `billing.agreement-ready` email per version is queued
  and My account enables the actual activation path. CARD uses the authorization dry run,
  including freeze and limits; MANUAL issues once as AC-21.3, ignoring CARD-only freeze/cap.
  Repeated events, refreshes and hourly runs do not duplicate the email. A reappearing blocker
  disables activation again, never sends a second readiness email or bypasses AC-3.7.
- **AC-21.5** **Given** the previous plan ends in the future, **When** waiting for it, **Then** an
  offer must remain available long enough to authorize afterward. The D52 operational policy
  runs the clock only while activation is unblocked; EVERY transition from blocked to ready
  starts a full window, including blockers acquired after offering. The duration is the existing
  `linkExpiryDays` setting (default 14 days), governing both link and offer validity.
  Expiry is deferred while a live `PENDING_AUTHORIZATION` payer has a checkout or installment
  within its own window; only after that window and S3 may offer expiry be evaluated.
  A lapsed MANUAL installment alone does not close the offer: staff can reissue it through
  AC-12.11, and contact, adjustment and continuation remain available while `OFFERED`.
  Readiness mail remains once per version; no token is extended or withdrawn version revived.
  The customer is explicitly told that the gap from old service end to new activation has no
  coverage or grace; HOS-2226 will address succession.
- **AC-21.6** **Given** a valid signed link and existing-title blockers, **When** resolved or
  authorization is attempted, **Then** AC-4.12's generic `BLOCKED`/`AGREEMENT_NOT_AVAILABLE`
  applies with no titles, ids, dates, warnings, interest or adjustment contents. A neutral
  sign-in link can lead to the protected response panel; the public page stays session-blind.
- **AC-21.7** **Given** interest/adjustment on version V1, **When** staff replaces it with V2,
  **Then** V1's history remains visible to authorized staff, V2 has no inherited interest or
  acknowledgement, and a queued V1 readiness notice is suppressed before delivery. Duplicate
  requests cannot accidentally act on V2.

#### US-22: Explain a banked referral month accurately (M4)

- **AC-22.1** **Given** `MONTH_BANKED` with `bankReason: 'AGREEMENT_ONLY'`, **When** its mail is
  rendered in es/en/pt, **Then** the closing uses the exact localized copy below and does not
  promise applying the month to this agreement. Other bank reasons keep their existing closing;
  the balance, reward eligibility and application engine are unchanged.

#### US-23: Count agreements in the existing business panel (M5)

This is the implementation contract for existing HOS-3765 / F7.39a, HOS-3770 / F7.39b,
HOS-3767 / F7.39c and HOS-3768 / F7.39d, not four new competing issues. It implements
AC-F7a-13.1 and AC-F7a-13.2 of `.specs/HOS-3606-admin-panel/fases/F7a.md:163-164`.

- **AC-23.1** **Given** one payer and three children, **When** current prices, subscriber lists
  and counts are read, **Then** only the payer has the agreement price, the customer counts once
  as a payer, and each child is labelled "Via agreement" with zero monetary contribution and
  a link to its agreement. Neither the known payer nor the children enters `unpricedCount`;
  genuinely missing agreement terms remain unknown, never silently zero.
- **AC-23.2** **Given** monthly or annual CARD/MANUAL payers, **When** MRR is calculated, **Then**
  charging payers count once under `byKind.agreement` ("Agreements"), annual amounts are
  normalized using the existing aggregate rounding, and no amount is assigned to a line's
  vertical or private plan. Scheduled cancellation stays in `leaving`, suspension stays out of
  charging totals; internal-account exclusion and `withoutFirstCharge` semantics stay intact.
- **AC-23.3** **Given** credited CARD charges, allocated registered MANUAL installments,
  executed refunds and lost chargebacks on a payer, **When** collected money is read, **Then**
  each payment/adjustment contributes once under Agreements. Existing bucket and date rules
  remain; unallocated, held, undated and open installments do not become monthly income.
  MANUAL historical amounts use receipt snapshots first, then the period's agreement version.
- **AC-23.4** **Given** agreement payments, **When** filtering by concept `AGREEMENT` or a line
  vertical, **Then** the payment is found once with its full amount and agreement label, even
  though the payer's vertical is null. Multiple matching lines never multiply the row, total
  or pagination count. A different vertical excludes it. A vertical filter means "includes
  this vertical", not attributed revenue; filtered totals are not additive across verticals.
- **AC-23.5** **Given** a payer due soon, overdue or without a next date, **When** expected money
  and the six-month projection are read, **Then** its installments count once using agreement
  terms and calendar, with no child charge or unknown-date increment. An already-open MANUAL
  installment uses its period price, a later projected installment the applicable version;
  no speculative price increase or new trial is included.
- **AC-23.6** **Given** a trial with a clock followed by an agreement child in that vertical,
  **When** the payer has an allocated credited period at or after the child joined and after
  the trial started, **Then** the trial counts as paid conversion once and `paidAt` names that
  payment. An authorization, courtesy, unallocated transfer, another vertical, payment before
  joining or child without a payer credit does not convert. M7 and the trial list agree.
- **AC-23.7** **Given** payer and child lifecycle events, **When** movement and unpaid lists
  are read, **Then** only the payer contributes agreement signup, cancellation or unpaid rows;
  children never inflate principals, losses, overdue or pending counts. Agreements have their
  own movement group. Incomplete event history still returns the existing incomplete result.
- **AC-23.8** **Given** the existing business panel, **When** these responses reach it, **Then**
  its current screens and filters show Agreements / Via agreement with working agreement
  links, loading/empty/error states and their existing read permission. There is no new
  dashboard, fake `VerticalEnum` value, revenue split, duplicate integration event or second
  implementation of F7.39a-d.

#### US-24: Retry an agreement attempt cancelled before any charge (M6)

- **AC-24.1** **Given** an `ACUERDO` CARD payer in `PENDING_AUTHORIZATION`, with a provider link,
  zero payment facts and a fresh matching authorization read `cancelled`, **When** S41 runs,
  **Then** payer and all children become `CHARGE_DECLINED` in one agreement-scoped transaction,
  the INITIAL version and agreement remain `OFFERED`, and one attempt-not-completed notice is
  queued on the payer. It writes no payment, refund, coverage loss or child billing fact.
- **AC-24.2** **Given** any payment fact, an active/pending/foreign-reference provider read,
  MANUAL payer, child id or concurrent change of status/link, **When** S41 evaluates, **Then**
  it performs no independent close; S16/activation/S3 retain their own cases. Races with payment
  recording and activation never leave mixed family states; repeated S41 is a no-op.
- **AC-24.3** **Given** the creations sweep or a protected pending-attempt check reaches that
  payer, **When** the provider cancelled it, **Then** both use the same S41 path without waiting
  for window expiry. The mail says the authorization could not be completed, not that a charge
  was declined; it names the agreement and retry destination, once per payer, in es/en/pt.
  Unclaimed customers get the account-appropriate notice without a My account button.
- **AC-24.4** **Given** closure by S41, **When** the owner authorizes again, **Then** a new payer
  can be created subject to all current checks. A consumed old link stays USED under AC-4.14;
  a newly issued link may retry. No checkout-abandoned analytics fact is added for agreements
  (D23), and a child remains excluded from both direct checks and sweep selection.

### UX Considerations

- **Admin wizard** (Billing -> Agreements -> New, shown with `BILLING_MANAGE_AGREEMENTS`;
  Tailwind + Shadcn, TanStack Form, schemas from `@repo/schemas` validated with `safeParse` in
  handlers):
  1. *Customer*: one search by email or name. A match selects that account, with the badge "Account
     not activated yet" when it is unclaimed. An email with no match shows "No account with that
     email: it will be created when you offer", with the customer's name and a required checkbox where
     staff declares that the customer asked for it (US-18). For an existing account it shows live
     subscriptions per vertical, live grants and any live agreement; a new one has none. Then
     a required "Trade name" field stored as `agreement.trade_name`, used by
     the link page (D21) and as the agreement name in emails (D22). It starts EMPTY and is
     never prefilled from `users.display_name`: that field is often a personal name, D21
     forbids showing the first name, and the link page is reachable by anyone holding the
     token. An optional "Internal notes" field (staff only, at most 2000 characters) is stored
     as `agreement.internal_notes`. The wizard can open with every step prefilled from a
     proposal (AC-1.11, HOS-3250).
     The live rows, the current agreement and the locale come from
     `GET /customers/:userId/eligibility`, which steps 1 and 2 share (AC-1.7).
  2. *Verticals*: a new agreement starts with a Partner line already added and marked as suggested.
     Staff picks its plan or removes it with one click; it does not come back during that session. It
      is not added automatically when Partner already has a title or grant (now only a warning;
      staff may add it explicitly), when
     the wizard was prefilled from a proposal or a previous offer, or when replacing an offer (D48,
     AC-1.12). It arrives without a plan, because Gold and Silver sell different things, and "Next"
     stays disabled while any line has no plan. When the customer has no `partners` row, the line shows
     a non-blocking notice: "This customer has no Partner profile yet; create it so the service is
     visible" (AC-1.13). Per vertical, pick an existing private plan version or "based on plan X",
     which opens the existing key editor from `apps/admin/src/features/billing-plan-catalog/`. Base
     plans and add-ons come only from `GET /private-plans/options` (AC-10.6). When a key of the current
     version is missing from what the editor would send, it shows "changed since you opened it"
     (US-17).
     In the editor of a private plan, "Complements" adds existing add-ons with a quantity (only the
     ones that fit the vertical; featured has no quantity, US-14) and shows the resulting limits.
     Dropping one warns which keys it granted stay in the plan unless staff removes them (AC-14.7).
     Below the verticals, "Free items": up to 20 text lines of at most 300 characters, with the
      hint that the customer sees them and the team fulfils them (D40). Existing standalone
      subscriptions, scoped complements and grants appear as warnings with links to their detail,
      never disabled verticals. The review distinguishes offer warnings from activation blockers;
      staff schedules the previous plan to end with its existing cancellation tools (D52).
  3. *Charging*: payment method first, "Card (MercadoPago)" or "Manual (transfer or cash)", for all
     lines (D27); then amount (ARS, integer pesos in the UI, stored in centavos) and cycle (monthly |
     annual). Card adds grace days (prefilled) and live validation against the cap and the floor.
     Manual shows no grace field but the calendar instead ("payable from the 1st to the 10th,
     suspended on the 11th", D29) and a preview of the "how to pay" text, with a notice when the
     setting is empty (D30). Choosing Manual while the previous agreement has not ended shows the
     refusal here (D34).
  4. *Review*: lines with their complements, free items, payment method, price, cycle, grace or
      calendar, warnings and the final "Offer" button. For Manual it says whether the first
      installment opens now or waits for existing blockers to clear (AC-21.3); registration,
      never interest, starts the agreement.
  After offering: detail page with "Copy payment link" ("Copy link" for Manual; a locale select,
  es/en/pt, defaulting to the customer's account locale; URL shown once, with expiry),
  "Regenerate link", "Revoke link", "Withdraw offer", "Replace offer" (only while the agreement is
  `OFFERED`; it opens the wizard at the Verticals step, prefilled with the offered version's terms,
  customer and trade name read-only, previews with `POST /:id/versions/preview` and submits
  `POST /:id/versions`, AC-8.15), "Lower the price" (only when `ACTIVE`; for Manual the dialog says before confirming that an
  installment already due is charged at the amount in force on its 1st, AC-12.30), for
  Card "Retry applying" and "Abandon decrease" (only while a version is `APPLYING`, AC-8.12; on
  `AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED` "Retry applying" shows the provider amount and asks to
  confirm the re-send, AC-8.17), "Realign children" (only when the detail reports a child that
  disagrees with `mapPayerStatus`, AC-6.12), and "End agreement" (scheduled or immediate, D14). A
  Manual agreement adds a "Payments" block (AC-12.39): the open installment with amount and last
  day to pay, "Register payment" (preview, then confirm), "Declare unpaid", late payment and
  unallocated payment, on the payer, without leaving the page. Each money or cancellation act is shown
  only when the actor also holds that act's own permission; otherwise the block says which permission
  is missing (AC-10.6). For an unclaimed customer the detail shows "Account not activated yet", says
  that the listings stay unpublished until the customer activates the account, and offers "Send
  activation link" plus a link to the existing HOS-354 screen to correct the email. The admin
  subscription detail of a payer or child shows its write actions only to users holding
  `BILLING_MANAGE_AGREEMENTS` (D25, AC-10.3) and only those of AC-10.4. The sidebar entry sits next
  to Subscriptions (`apps/admin/src/config/ia/sidebars.ts:621`). A page of the same section,
  Billing -> Agreements -> Settings, holds two cards, shown with the permission: the agreement
  defaults and the "how to pay" text.
- **Plan publication (ACC_18)**: the confirmation of a public plan version gains a block "Private
  plans based on this plan", with the plans affected, what they gain, how many agreements will be told
  by email, and a switch that starts on. Turning it off asks for a reason (10 to 300 characters).
  Removals and reductions say "private plans keep what they have" (US-17).
- **Claim page** (`/{lang}/cuenta/reclamar/`, HOS-354): it announces no free trial for a vertical
  covered by an agreement. "I did not ask for this" (`/{lang}/cuenta/cancelar/`) on an account with an
  agreement answers "This account has an agreement with Hospeda. Write to us" (AC-18.6).
- **Customer, My account**: an "Agreed plan" card at the top of the "Plan" tab of
  `/{lang}/mi-cuenta/suscripcion/`, above `MySubscriptions.astro` (a client island inside a kit
  `Section`, whose `helpId` needs a help article). Every state shows the verticals with their plan
  names and complements, the free items, the price, the cycle and the payment method.
  - *Card, OFFERED*: the response panel of US-19; "Accept proposal" opens the existing
    MercadoPago email form, required and prefilled (AC-3.18). Existing-title blockers instead
    show the customer's titles and "I'm interested" (US-21), plus the other two choices.
    Authorization remains disabled when
    `authorize.allowed` is false (the reason's copy; for `AGREEMENT_PREVIOUS_NOT_ENDED`, "available
    after <end date of the current agreement>"); with a pending checkout, no field: "Continue to
    MercadoPago" and "Use another MercadoPago email", which reveals it empty (AC-3.18), plus the masked declared email from `payer.declaredPayerEmailMasked` of `GET .../agreements/mine`
    (the public link page never shows it, AC-4.5), and another email replaces the attempt (AC-3.17); "processing" on a 409
    `PREVIOUS_ATTEMPT_IN_PROGRESS`/`_CLOSING` (client rule of AC-3.3); a refused email keeps the form
    open with the checkout's notice (AC-3.19).
  - *Manual, OFFERED*: the US-19 panel; "Accept proposal" opens amount, last day to pay
    (`lastPayableDay`) and how to pay, with no MercadoPago authorization or email field.
    Adjustment and continuation stay visible after any adjustment. The plan starts only when
    the team registers payment (AC-12.14).
  - *Manual, OFFERED waiting for existing titles*: the response panel and "I'm interested",
    no amount due or payment instructions; distinguish this from expiry using `responseState`.
  - *Manual, OFFERED with no open installment* (an issued attempt lapsed): the trade name, the lines and "The
    payment window ended. Contact Hospeda", with no amount due and no how to pay (AC-12.14).
    Keep the US-19 panel: "Accept proposal" opens contact guidance, and adjustment and
    continuation are always visible. Staff may reissue the installment through replacement.
  - *ACTIVE*: the once-highlighted welcome of US-20, plus next charge or next installment,
    payment status, "Cancel agreement" with the end date
    from the cancellation preview; while `pendingVersion` is set, the new price is shown as being
    applied, `billing.agreements.card.PENDING_PRICE` (Card, AC-3.16).
  - *GRACE_PERIOD and SUSPENDED*: the same summary and "Cancel agreement", whose preview says
    "ends now" (AC-7.1; consumer law requires the button in every cancellable state). Card shows
    the payment problem. Manual in `GRACE_PERIOD` is a normal cycle, not a problem: it shows the
    open installment, "payable until <`lastPayableDay`>" (the 10th for one opened on the 1st) and how to
    pay; suspended, it says that the
    service returns when the payment is registered.

  The card renders one block per entry of `GET .../agreements/mine` (at most two: an old agreement in
  `CANCEL_SCHEDULED` and a new `OFFERED` one, AC-3.11). Children are shown inside the card, not as
  separate cancellable subscriptions. A customer with only an agreement keeps the tabs and never sees
  the "no subscription" state (AC-3.20). An open installment is also a pending item (D42).
- **Customer, signed link**: `/{lang}/acuerdo/#t=<token>` renders a static shell; a client island
  reads the fragment, removes it (`history.replaceState`), POSTs it to resolve the summary, and
  shows it. The content is fixed by D21: trade name, lines (vertical + private plan name +
  complements by name), free items, amount and cycle. Card adds the link expiry date, the
  required empty MercadoPago email field and "Authorize" (to MercadoPago) or, with a pending checkout,
  "Continue to MercadoPago" and "Use another MercadoPago email" (AC-4.18). Manual adds
  the last day to pay and how to pay and has no MercadoPago button (AC-12.13). A neutral sign-in
  link leads to My account's response panel; no private response controls on this page.
  Never a stored email, tax id, staff
  notes or entitlement detail. Both pages use `StandaloneLayout` without analytics (AC-4.6).
  States: loading, valid, manual payment due, no longer valid (one generic message for
  expired/replaced/used/unknown, no agreement data, AC-4.10), blocked (from `POST /resolve`
  `state: 'BLOCKED'`, or a 409 `AGREEMENT_NOT_AVAILABLE` from `POST /authorize`, AC-4.12; one generic
  "contact Hospeda" copy, with no reason and no blocking rows), processing (AC-3.3), rate limited
  (429: the processing state, with the retry button disabled until `Retry-After`, AC-4.13), email
  required (422 `PAYER_EMAIL_REQUIRED`: the empty field, AC-4.18), email refused (AC-3.19),
  provider error with retry. Return page `/{lang}/acuerdo/resultado/` is a static "we are
  confirming your payment" message; it is the single return destination of every `ACUERDO`
  authorization (My account, link and sweep, AC-3.13), and strips the `preapproval_id`
  MercadoPago appends (`history.replaceState`) without reading it.
- **Plans pages**: `PlanCardCta.client.tsx` renders, for the `AGREEMENT` situation, "Pending
  authorization of your agreement" or "Included in your agreed plan" by `agreementState`
  (AC-7.5), never a checkout button; the other readers of the situation listed in AC-7.5 follow it.
  For a pending MANUAL agreement (`paymentMethod`) the first text is "Pending payment of your agreement".
- **Errors**: typed codes per `apps/api/docs/error-contract.md`; admin maps `reason` to i18n; web
  shows friendly copy (every key is listed in "i18n keys" under API Design). **Loading**:
  skeletons; Authorize disables while in flight. **Accessibility**: WCAG 2.1 AA. **i18n**: es,
  en, pt; emails in the customer's locale.

### Out of Scope

- Everything in "Deferred to V2 (HOS-2226)" below.
- Add-ons sold on top of an agreement (D20); staff folds them into the private plan as complements
  instead (D39).
- Tracking the fulfilment of free items (D40).
- Staff courtesy on an agreement (D19, HOS-2226).
- Customer self-service plan changes inside an agreement.
- Per-vertical revenue attribution of the payer's payments in analytics (V2). Agreement
  revenue itself IS in scope as its own class `ACUERDO` (D23).
- A new revenue dashboard: reuse the existing HOS-3606 readers and screens. Adding Agreements
  to their totals and filters IS MVP scope (D54); no new analytics-event revenue dashboard.
- Standalone Partner signup, by card or manual: it exists (action 6, HOS-2196) and stays as is, apart
  from the refusal of AC-7.6.
- The manual calendar of D29 for Partner and the other manual subscriptions: HOS-3251.
- Commercial proposals, their PDF and email, and the conversion into an agreement: HOS-3250.
- A MANUAL button that itself activates coverage, prorated installments and automatic matching of
  transfers (D28, D29). "Accept proposal" may navigate to instructions; "I'm interested" records
  intent only. Neither is payment or contractual activation.
- Switching the payment method of a live agreement in place (D35).
- Emailing the signed link automatically: staff sends it by their own channel.
- Publishing the listings of an unclaimed customer: accepting the terms is the customer's act
  (HOS-354), so an agreement can be active and paid with nothing published (AC-18.8).
- A feature added to an ADD-ON reaching the agreements that have it as a complement (AC-14.10).

### Deferred to V2 (HOS-2226)

Design preserved in `docs/full-design-pre-v1.md`.

- D3: closing prior subscriptions at authorization through S17/S18/S19 succession with
  children (`admitAgreementPredecessor`, `succeeded_by_id` release, retentions, the
  chargeback successor-cutter rule).
- D4: automatic compensation (`agreement_compensation`, `applyAgreementCompensation`,
  `agreement-compensation-sweep`, promo `origin = 'AGREEMENT'`, courtesy N months).
- D7: cancelling the replaced subscriptions' add-ons.
- D11: annual compensation block until `everyMonths: 12` pause/resume is measured.
- D12: composition change as a re-authorized version.
- D13: grace instead of `CHARGE_DECLINED` on a first decline after activation.
- Re-authorization flow (`REAUTHORIZATION` version kind, `closeSupersededPayer`).
- Courtesy pauses on the payer (staff courtesy and compensation), and S35 on agreements.
- Offering a MANUAL agreement while the previous one is scheduled to end (D34).

V2 items of the decisions of 2026-12-26, not part of `docs/full-design-pre-v1.md`:

- Notices (D44): a price review reminder every 6 months, a proposal expiry reminder, and WhatsApp or
  push versions of the notices of US-16.
- Public launches (D45): choosing private plan by private plan, applying later a launch that had
  excluded them, and the same mail for public subscribers.
- Permission (D46): separate view and edit permissions, and choosing the recipients of
  `billing.manual-installment-unpaid` by permission (today it goes to every SUPER_ADMIN by role).
- Customer account (D47): cancelling from the signed link without an account, and moving an agreement
  to another account.

## Part 2: Technical Analysis

### Architecture

- **Pattern**: a payer row carries money; child PRINCIPALs carry capabilities. One
  propagation service is the only place that maps a payer transition to its children.
- **New modules**:
  - `packages/db/src/schemas/vertical/agreement.dbschema.ts` (`agreement`,
    `agreement_version`, `agreement_version_line`, `agreement_version_item`),
    `.../agreement-link.dbschema.ts`, `private_plan_complement` in `plan-catalog.dbschema.ts`,
    models under `packages/db/src/models/agreement/` (incl. `agreement-sweep.reads.ts`).
  - `packages/service-core/src/services/billing/agreement/`: `agreement-offer.service.ts`,
    `agreement-blockers.ts`, `private-plan.service.ts`, `authorize-agreement.service.ts`,
    `issue-manual-agreement-payer.ts`, `manual-agreement-calendar.ts`,
    `activate-agreement-payer.ts`, `propagate-payer-transition.ts`, `authorization-terms.ts`,
    `agreement-version-change.service.ts`, `agreement-end.service.ts`,
    `agreement-consistency-check.ts`, `agreement-errors.ts`, `agreement-link.service.ts`,
    `agreement-notice-subject.ts` (the trade name and lines of a notice, D44).
  - `packages/service-core/src/services/plan-catalog/propagate-additions-to-private-plans.ts` (D45)
    and `packages/seed/src/data-migrations/helpers/grantToPlansBasedOn.ts`, its seed wrapper.
  - `packages/service-core/src/services/billing/subscription/activate-pending-funnel.ts`
    (the single activation funnel).
  - `packages/schemas/src/api/billing/agreement*.schema.ts`.
  - API: `apps/api/src/routes/billing-agreement/{admin,protected,public}/`;
    cron `apps/api/src/cron/jobs/billing-agreement-consistency-check.job.ts` (M2, "Agreement
    consistency check job").
  - `packages/service-core/src/services/billing/subscription/authorization-return-url.ts`
    gains `buildAgreementReturnUrl` (AC-3.13).
  - Admin: `apps/admin/src/features/billing-agreements/` + routes under Billing.
  - Web: `apps/web/src/pages/[lang]/acuerdo/index.astro`, `.../acuerdo/resultado/index.astro`,
    `apps/web/src/components/billing/agreement/AgreementLink.client.tsx`,
    `.../AgreedPlanCard.client.tsx`.
- **Accounts**: `@repo/service-core` cannot import `apps/api`, where the unclaimed account of HOS-354
  is created, so the offer receives that step as the port `createCustomerAccount` ("Customer account
  (D47)").
- **Package boundaries**: everything lives on the billing side. `@repo/verticals` only gains
  `ACC_28` in `authorization/administrative-actions.ts` and never imports `@repo/db` (G14
  untouched).
- **PRIVATE filtering scope**: only SELLABLE LISTINGS filter out PRIVATE versions. A private
  version is stored `sellable = true, current = true`, so every listing needs the filter:
  - Through the model filter in `findSellableCurrentVersions` (`plan-catalog.model.ts:211`):
    public catalog, current sellable versions, trial ratchet, VIP pick, subscribe destination,
    partner setup, pricing situation, trial start, the integration catalog and the MCP plan
    tools. The guard test asserts them.
  - Readers that do not go through it, each with its own `visibility = 'PUBLIC'` filter:
    `readAdminPlanCatalog` (`plan-catalog.admin-reader.ts`, which feeds the publisher screen and
    the permanent grant plan picker); `loadCatalog` (`plan-publication.reader.ts:40-60`, or the
    `duplicateRank` rule of `plan-publication.validation.ts:206-215` would refuse a PUBLIC rank-0
    publish because of a private version); the plan migration options
    (`plan-migration-options.service.ts:60-95`: sources, targets and increases),
    `plan-migration-validation.ts:58-66` and `plan-migration-retired-versions.service.ts:56`.
  - Acts that take a version id refuse a PRIVATE one with 422 `PRIVATE_PLAN_VERSION_NOT_ALLOWED`, a
    reason added to each route's rejection map (for the permanent grant, `PERMANENT_GRANT_REJECTIONS`
    and `REJECTION_ANSWERS`, `billing-permanent-grant/admin/rejections.ts:22`): plan migration, the
    permanent grant
    (`grant/permanent-grant-floor.ts:24-35` checks only `policy.current` today) and the cycle
    price (`pricing/cycle-price.service.ts:71-80,141-150`, where the extras 072 trigger would
    otherwise surface as a 500).

  By-id reads never filter: a child's coverage resolves its anchored private version by id, and
  Tourist VIP inheritance reads `findPlanVersion({ id })`
  (`packages/verticals/src/effective-set/tourist-vip-inheritance.ts:36`) to check
  `inherits_tourist_vip`; filtering there would throw `UnresolvedCoverageSourceError` for every
  child.

CARD agreement:

```mermaid
sequenceDiagram
  participant S as Staff (admin)
  participant API
  participant C as Customer
  participant MP as MercadoPago
  S->>API: offer agreement (ACC_28), verticals free
  Note over S,API: a new customer's account is created in the offer transaction (D47)
  C->>API: authorize (My account or signed link)
  API->>API: re-check blockers; tx: payer PENDING + children PENDING
  API->>MP: POST /preapproval (amount, everyMonths, no start_date)
  C->>MP: checkout
  MP-->>API: authorized (webhook / read / S3 / credited-pending)
  API->>API: funnel -> activateAgreementPayer: payer + children ACTIVE (S42)
  MP-->>API: first payment credited (on the payer)
  API->>API: CoverageChangedEvent per child vertical
```

MANUAL agreement (D28; behaviour in "Manual payment (D27-D30, D34-D37)"):

```mermaid
sequenceDiagram
  participant S as Staff (admin)
  participant API
  participant C as Customer
  S->>API: offer agreement (ACC_28), method MANUAL
  API->>API: tx: agreement, version, payer PENDING, children PENDING, first installment AWAITING
  C->>API: reads terms and how to pay (My account or signed link, read-only)
  C-->>S: transfer or cash, outside the system
  S->>API: register the payment (ACC_3)
  API->>API: tx: installment, period, receipt, funnel -> activateAgreementPayer (S42)
  API->>API: CoverageChangedEvent per child vertical
```

### MVP response and reporting design (D50-D55, Phase A8)

**Evidence, not assumed completion.** Paths in this section are relative to the repository.
`BIL/` means `packages/service-core/src/services/billing/`; `INS/` means its `insights/` directory.
The whole 23-file `INS/` directory was inspected at `06537b0541`.

| Current evidence | Required change |
|---|---|
| `apps/api/src/services/account-claim/account-claim-publication.ts:69-78,91-92,140-144` passes a per-vertical `trialStartBlocked` callback and retries pending claims on sign-in | Account-wide unanswered-offer policy in the shared publication composition; persist why a claim waits, so withdrawal cannot turn resumption into an unannounced trial |
| `packages/verticals/src/publication/publish-listing.ts:83-116` checks existing coverage before the callback | Preserve that order and quota checks; add the same policy to the trial-start port, including non-publication T1 |
| `BIL/agreement/find-agreement-blockers.ts:26-139` returns subscriptions, grants and scoped add-ons; `validate-agreement-terms.ts:151-171` turns any row into a refusal | Preserve the raw blocker reader for AUTHORIZE and recovery; add one offer classifier, never weaken every caller of the reader |
| `BIL/agreement/agreement-offer.service.ts:196-199` issues a MANUAL family at offer | Defer family issuance only for offers waiting for existing titles; do not remove INV:8 or create overlapping children |
| `BIL/agreement/withdraw-agreement.service.ts:66-87,119-150` has a staff-only closure protocol; MANUAL closure is explicitly not implemented at this baseline | Extract the shared protocol, keep staff authorization intact, add a separately owned customer response; A8 depends on A4b.22 for MANUAL closure |
| `apps/web/src/components/account/agreements/AgreedPlanCard.client.tsx:70-99` already renders the card/form/manual branch | Modify this component and its existing test, do not build a second agreement card |
| `apps/web/src/lib/api/endpoints-public-agreement-links.ts` exists; no public agreement page/island is present in this baseline's source inventory | Extend A5.13/A5.14's eventual page after those dependencies; do not describe it as already shipped |
| `INS/price-subscriptions.ts:127-157` marks payer and children UNKNOWN_KIND; `business-mrr.service.ts:193-197` counts those as unknown | Price the payer from version terms; children have an explicit INCLUDED result, not UNPRICED |
| `INS/trial-conversion.service.ts:80-93` and `list-trials.service.ts:156-167` look for a PRINCIPAL's own paid period | Follow the child-to-payer link for agreement conversion, keeping customer, vertical and joining time constraints |
| `INS/list-charges.service.ts:105-107,156-160,209` uses standalone vertical/add-on scope and plan/add-on concept | Resolve an agreement concept and line-membership filter, without a multiplying join |
| `BIL/subscription/close-provider-cancelled-attempt.service.ts:83-96` and `reconciliation/creations/provider-cancelled-attempts-pass.ts:63-70` exclude the payer | Admit ACUERDO CARD only through the agreement lock/propagation branch; retain child exclusion |
| `packages/service-core/test/integration/services/agreement-provider-cancelled-attempt.test.ts:19-51` explicitly asserts that exclusion | Replace its payer expectation with closure, keep and strengthen its child no-op cases |

#### D52 gate matrix: offering is not activation

The classifier returns `warnings` (current titles to settle) separately from `blocking` and
`problems` (hard offer refusals). `valid` ignores warnings. The raw
`findAgreementBlockers` result remains unchanged for authorize, first payment and restoring
children. A warning includes the existing row shape plus reason and known service-end date;
unknown end dates are null, not guessed. The server supplies the same classification to
eligibility, preview, create, replace and the wizard.

| Condition | Offer/preview | Authorize / first MANUAL registration | Why |
|---|---|---|---|
| Standalone PRINCIPAL in a line vertical, any live status/method | Warning | 409 live subscription | Negotiation is safe; two commitments are not |
| Live VERTICAL_SUBSCRIPTION/LISTING complement targeting a line vertical | Warning | 409 live subscription | Scope-based overlap still must be cleared |
| USER-scope add-on | Neither | Neither | D20 keeps it outside agreement coverage |
| Live permanent grant in a line vertical | Warning | 409 permanent grant | Negotiation is allowed; D8 coverage exclusion remains |
| Tourist line plus another proposed VIP-inheriting line | 422 VIP redundant | 422 VIP redundant | Intrinsically redundant package, not an old title waiting to end |
| Tourist line plus outside live VIP-inheriting PRINCIPAL | 422 VIP redundant | 422 VIP redundant | D18 forbids selling twice; removing this cross-vertical rule was not approved |
| VIP-inheriting line plus outside live tourist PRINCIPAL | 409 live subscription (hard VIP blocker) | Same | Cross-vertical D18 exception, not a title in an offered vertical |
| Another OFFERED agreement | 409 already offered | Stale/current-version checks | One unanswered offer per customer |
| Another ACTIVE agreement, payer not CANCEL_SCHEDULED | 409 already live | 409 previous not ended | One active agreement per customer |
| Old agreement CANCEL_SCHEDULED | CARD allowed, MANUAL 409 previous not ended | 409 previous not ended | D14/D34 remain; another agreement is not a standalone title |
| Same-version pending children | Excluded only for replacement | Excluded | Retry cannot block itself (AC-3.10) |
| Invalid/nonprivate/mismatched/empty lines, duplicate verticals, invalid amount/grace | Existing 400/422 | Existing applicable 400/422 | Invalid terms cannot be offered; current-version check remains offer-only |
| Banned/system/unavailable customer, absent permission, staff acting on self | Existing 422/403 | Existing account/ownership rules | Offering does not bypass access checks |
| CARD paid-signups freeze | Allowed | 409 frozen | D16/D36; MANUAL unaffected |
| Unclosed declined attempt | CARD terms may be offered; MANUAL terms may wait, issuance cannot proceed | Existing PREVIOUS_ATTEMPT_CLOSING | No new commitment while the old authorization may charge |

**MANUAL waiting mode is a technical necessity, not a second acceptance method.** Creating
children at offer would collide with `uq_subscription_commitment_origin`. Store the offer only
when existing-title warnings are present. Readiness reuses `issueManualAgreementPayer` once,
under customer -> agreement -> version -> payer/children locks, after the same declined-attempt
preflight and under-lock recheck as ordinary issuance. The customer never sees instructions
before that installment exists. Registration still rechecks blockers, with own-child exclusions.
An issued attempt that later lapses is EXPIRED, not WAITING_FOR_TITLES; never recreate it
automatically. Staff replaces it with existing tools. A later blocker on such an offer may pause
the response clock, but release neither reissues the installment nor sends
`billing.agreement-ready`. D34 remains a hard block for an old agreement.

#### Offer validity and readiness — DECISION A8-EXPIRY (resolved)

**Observed gap:** only `agreement_link` has `expires_at`
(`packages/db/src/schemas/vertical/agreement-link.dbschema.ts:28`); the agreement/version
tables and S3 do not expire commercial terms. Link expiry is not offer expiry. This amendment
requires explicit offer validity to fulfil M1 without tying publication rights to a token.

**Owner-approved rule (round 2, 2026-12-30):** use the existing configured
`billing.agreementDefaults.linkExpiryDays` as the response-window duration, copied when a
window starts. Store `response_expires_at` in separate response-state data, leaving immutable
commercial terms intact. Create and replacement initialize the row in the same transaction:
CARD and MANUAL start a window if ready, otherwise enter WAITING_FOR_TITLES with a null deadline.
The clock runs only while there are no activation blockers. Any later blocker also pauses it
(clear the deadline); EVERY blocked-to-ready transition starts a full window, even if a previous
window already ran. Repeated ready evaluations do not restart it. This is independent of interest;
readiness mail is still once per version. Staff may withdraw. No grace coverage is created.
The admin setting label must state that it governs both link and offer validity (A8.4).

The hourly agreement job reevaluates readiness and expires due offers with the existing safe
withdrawal protocol. Request paths compare the deadline using the injected clock even if the
job is late. Reevaluate activation blockers under the customer lock BEFORE checking expiry,
including titles acquired after offering. A deadline that passed while the offer was unblocked
is final: a blocker acquired after it does not pause or restart the clock; the job closes the
offer. Do not count the same attempt's children as blockers.
A live `PENDING_AUTHORIZATION` payer with a checkout or installment within its own window
defers offer expiry, even when the response deadline is past. Run/evaluate S3 after that
window ends, then check offer expiry; do not cancel a last-day checkout or a seven-day
installment because `linkExpiryDays` is shorter. No-payer expired offers cease blocking
immediately; a payer with unresolved
authorization/payment is `CLOSING`, not a successful exit, until AC-19.8 completes. Publication
returns a processing reason in that interval. On successful expiry, close as `WITHDRAWN` with
`OFFER_EXPIRED`, revoke links and release pending claim drafts to explicit-publication mode.
CARD S3 attempt expiry and S41 do not themselves expire the offer. A lapsed MANUAL installment
does not silently create another and does not itself close the offer. While the commercial
offer remains valid, staff may reissue via the existing replacement act (AC-12.11); the customer
sees contact guidance plus adjustment and continuation, even between installment and offer expiry.

Link expiry/revocation/consumption rules never change. Readiness email links to authenticated
My account; it contains no bearer token and does not renew one. Unclaimed accounts use the
existing account invitation flow and neutral contact copy; staff may issue a fresh signed
link with the existing tool. A stale queued email is rechecked before delivery. One durable
outbox dedupe key `(template, versionId, recipientId)` ensures one readiness occurrence per
version, including retries; readiness is not proof that a later authorize will succeed.

Default duration is 14 days; the existing configurable range remains 1–60. A8.4 owns clock
initialization, expiry integration and the setting label. A8.6 implements the core predicate
independently: current `OFFERED` agreement + `INITIAL` `OFFERED` version, plus unfinished exits.
A8.4 subsequently adds deadline handling; the final release includes both.

#### Data additions and transaction boundaries

New names below are proposed, not existing tables. Structural changes use a new generated
migration at the then-current sequence, never edits to already-landed migrations.

- `agreement_response_state`: PK/FK `agreement_version_id`, `response_expires_at` nullable,
  `waiting_for_titles` boolean, `ready_at` nullable, `interested_at` nullable,
  `interest_actor_id` nullable FK users, timestamps. Only INITIAL versions own a row. Interest
  and first-readiness timestamps are write-once; `ready_at` is not the latest clock start.
  `waiting_for_titles` represents any activation blocker in the D52 policy, including CARD
  freeze, despite its name. Every blocked-to-ready transition updates the deadline independently
  of `ready_at` and notice dedupe. Deadline/policy changes are audited. Create and
  replacement initialize state in their own transaction; reads have no side effects.
  Also persist `exit_request_id`, `exit_requested_at`, `exit_payer_id`,
  `exit_kind: CUSTOMER or EXPIRY` and `exit_completed_at`, all nullable with pair/consistency
  checks. These identify the idempotent closing operation across process restarts, even after
  the underlying AC-8.6 transaction writes WITHDRAWN and its provider cancel still needs retry.
  The response gate consults unfinished exits independently of agreement status. The own read
  retains such a WITHDRAWN entry as CLOSING until confirmation; no automatic publication uses it.
- `agreement_adjustment_request`: id, version FK, customer FK, trimmed plain text (1–2000),
  `request_id` UUID, created_at; unique `(version_id, customer_user_id, request_id)`. Request id
  reuse with different text is 409 `AGREEMENT_RESPONSE_CONFLICT`. Keep history per version;
  never mutate the offered terms or put customer text in `internal_notes`.
- `agreement_welcome_seen`: PK/FK agreement id, customer id, seen_at. Write on explicit UI
  acknowledgement after a successful render, not on GET or activation. One record per agreement,
  not per version. Account deletion follows existing customer-data retention/anonymization.
- Extend the closed agreement end-reason list/check with
  `CUSTOMER_CONTINUED_WITHOUT_AGREEMENT` and `OFFER_EXPIRED`. The former exceeds the existing
  varchar(32): widen `end_reason` to varchar(64) in that same migration and update its schemas.
  Do not truncate the reason. Agreement statuses and version change kinds stay unchanged.
- Extend claim-listing persistence with `waiting_agreement_id` (FK agreement, not version)
  and a resumption disposition `WAITING_AGREEMENT | EXPLICIT_PUBLICATION_REQUIRED | AUTO`.
  Replacement keeps that association and waiting disposition; V1 withdrawal is not closure.
  Before every claim/sign-in resumption, recheck the agreement under the publication lock:
  actual closure without activation sets explicit mode; activation sets AUTO only for covered
  verticals and explicit mode for every other waiting draft. Persist that disposition before
  attempting publication. Absence of an offer never grants automatic trial consent.
  While the agreement is `OFFERED`, a `WAITING_AGREEMENT` draft is never published in a way
  that starts a trial, even if the response deadline has passed and the hourly job has not
  closed it yet; only existing coverage may publish it. A passed deadline with no live pending
  payer counts as closure without activation for this recheck and sets
  `EXPLICIT_PUBLICATION_REQUIRED`.
  This is a request-time recheck, not a claimed atomic write from every closure handler.
- No rollout data migration or historical welcome/claim backfill: A8 ships with the epic in
  the same first release. Structural migrations and normal create/replacement writes suffice.

**One owner policy, in server composition.** `ListingPublicationService.publish` must supply
the unanswered-offer predicate for every caller, in addition to the claim-only live-child rule.
The trial engine receives it as a port (verticals never imports DB). Offer/response writes and
publication/trial start serialize on the same customer lock before their existing locks;
re-read offer and coverage under that transaction, not through an independent unlocked client.
Keep the global lock order; tests race offer with start and expiry with activation. All status
writers/import adapters that bypass PB1 must enter this policy, or refuse PUBLISHED writes.
The implementation leaf inventories the writers, not only HTTP buttons. No new caller may opt out.

**Customer withdrawal is not a staff act.** The wrapper checks owner + genuine session before
calling a shared closure primitive; it must not fabricate a staff actor or relax
`assertNotOwnAgreement` globally. Preserve AC-8.6 provider preflight outside locks, locked
revalidation, family closure, revocation, post-commit cancellation and retry. Persist a pending
exit intent until cancellation is confirmed; uncertain calls remain processing. Activation
winning the race prevents withdrawal and refreshes the card. Pending/held payment evidence
must be settled or rejected through existing billing rules, never discarded. Expiry uses the
same machinery as a system act. No new external payment operation is introduced.

#### API and permissions additions (closed contracts)

These prose shapes are the A8 contract delta to the pre-A8 schema examples under "API Design".
Add fields to the existing shared schemas and all their consumers together. The endpoint paths
below are HTTP identifiers, not filesystem paths.

| Surface | Request / response delta | Errors / access |
|---|---|---|
| Admin eligibility and both previews | Add `warnings: [{ reason, row, serviceEndsAt: timestamp or null }]`; retain `problems`, hard `blocking`, `valid`; create/replace use the same classifier | Existing BILLING_MANAGE_AGREEMENTS; offer no longer throws VERTICAL_HAS_* for ordinary warnings |
| Protected GET agreements/mine | Add `responseState: READY or WAITING_FOR_TITLES or CLOSING or EXPIRED or null`, `responseExpiresAt`, `interestRecorded`, `adjustmentRequests`, `existingTitles`, `canRespond`; ACTIVE adds `welcome: { highlighted, included, published, nextActions }` | Own account only; no-store; failures are errors, not empty titles; read-only impersonation hides response controls |
| Protected POST agreements/:id/interest | `{ versionId, requestId }` -> 200 `{ recorded: true }` | 401 unauthenticated; 403 impersonation; 404 foreign/unknown id; 409 stale/not-offered/expired; no provider calls |
| Protected POST agreements/:id/adjustment-requests | `{ versionId, requestId, message }` -> 201 `{ requestId, createdAt }`, replay 200 same record | Same access; 400 malformed/blank/overlong/unknown fields; 409 RESPONSE_CONFLICT |
| Protected POST agreements/:id/continue-without | `{ versionId, requestId, confirmed: true }` -> 200 `{ status: WITHDRAWN }` only after safe close; 202 `{ status: CLOSING }` for durable pending cancellation | Same access; 400 no confirmation; 409 AGREEMENT_PAYER_AUTHORIZING / PREVIOUS_ATTEMPT_IN_PROGRESS / AGREEMENT_PAYMENT_UNRESOLVED; 503 failed provider read, no false success |
| Protected POST agreements/:id/welcome-seen | `{}` -> 204, idempotent | Own account, actAs DENY; 409 AGREEMENT_NOT_ACTIVE if never activated; no arbitrary customer id |
| Protected GET agreements/:id/continuation-preview | Current offered `versionId` query -> `{ versionId, itemsForgone, billingConsequences, comparison: comparable quote or null }` | Own account; 404 foreign; 409 stale/non-offered; quote unavailable -> no monetary claim, not an invented comparison |
| Admin GET agreements/:id | Response history, interest, waiting reason, known existing-title end dates, response deadline, closing status | BILLING_MANAGE_AGREEMENTS; customer text escaped; existing write permissions unchanged |
| Existing claim preview | Add `pendingAgreementResponse: boolean`; true suppresses all entries in `trials`, including verticals outside the offer | Existing live claim-token access only; no agreement ids or titles; existing invalid-token errors unchanged; no response mutations via token |
| Publication / trial-start entry points | 409 ALREADY_EXISTS with reason AGREEMENT_RESPONSE_REQUIRED; authorized tiers may carry `{ agreementId, versionId }` | Existing ownership/permission checks first; no offer ids to unrelated users; processing uses AGREEMENT_RESPONSE_CLOSING |
| Public link resolve/authorize | Retain AC-4.12's closed generic responses; a waiting MANUAL offer returns BLOCKED without private cause, not misleading 410 expired | No new public response mutation endpoint; no existingTitles, interest, notes or response history |
| Existing insights endpoints | Extend closed kind unions with AGREEMENT, INCLUDED child representation, agreement id/label, byKind.agreement and counts.agreements; charge query adds concept=AGREEMENT | Existing BILLING_SUBSCRIPTION_INSPECT; invalid filters 400; no new money-write permission |

Common new response errors have top-level `error.reason`; `AGREEMENT_RESPONSE_CONFLICT`,
`AGREEMENT_OFFER_EXPIRED`, `AGREEMENT_RESPONSE_REQUIRED`, `AGREEMENT_RESPONSE_CLOSING`,
`AGREEMENT_PAYMENT_UNRESOLVED` and `AGREEMENT_NOT_ACTIVE` enter the shared schema/error contract.
Register only the safe protected/admin details in the reason allowlist. Every response POST
declares `actAs: DENY`; owners do not need BILLING_MANAGE_AGREEMENTS. No public response gains
these private details. Replay checks precede stale-version rejection only for the same completed
request and owner; they never apply an old command to the latest version.

#### Notices and localized copy

Adjustment, interest and confirmed continuation enqueue staff outbox entries atomically with
their write: `billing.agreement-adjustment-requested` (dedupe request id),
`billing.agreement-interest-recorded` (version id),
`billing.agreement-customer-withdrew` (version id). The recipient is `agreement.created_by` if
still an active holder of BILLING_MANAGE_AGREEMENTS; otherwise notify active permission holders.
Resolve recipients by permission, not role; no eligible recipient records a delivery failure
for operations to recover. Link to the detail; do not include the free-text request in logs.
`billing.agreement-ready` targets the account email in account locale, once per version, when
an offer made with warnings or previously blocked becomes ready, WITH OR WITHOUT recorded
interest. No card charge or acceptance is implied. Later interest never triggers or duplicates
that notice; recurring blocked-to-ready transitions reset the clock, not its delivery dedupe.

S41 reuses `billing.attempt-not-completed` with the agreement subject, account-unclaimed policy
and per-payer dedupe. The current enqueue payload is plan/vertical-shaped
(`BIL/subscription/attempt-not-completed-notice.ts:59-81`); extend its renderer and catalog as
well as the producer. Do not call it unchanged with a null plan and assume it rendered correctly.

All customer strings below live under `billing.agreements.response.*` / `.welcome.*` unless
otherwise named. Fixed UI/email copy is es/en/pt; customer-supplied request/items stay as written.
Claim copy belongs in `account.json`. Admin-only setting/reason strings use the existing
Spanish-only `admin-billing.json` namespace; en/pt wording below is reference copy, not a request
to create forbidden `en/admin-*` or `pt/admin-*` files. Customer panels retain all three locales.

| Key / purpose | es | en | pt |
|---|---|---|---|
| response.title | Tenés una propuesta sin responder | You have a proposal awaiting your response | Você tem uma proposta aguardando sua resposta |
| response.body | Antes de publicar algo que todavía no tenés cubierto, elegí cómo seguir. Lo que ya tenés cubierto sigue igual. | Before publishing something not already covered, choose how to continue. Your existing coverage stays the same. | Antes de publicar algo ainda sem cobertura, escolha como continuar. Sua cobertura atual continua igual. |
| response.accept | Aceptar propuesta | Accept proposal | Aceitar proposta |
| response.adjust | Quiero ajustar algo | I'd like to adjust something | Quero ajustar algo |
| response.message | Contanos qué cambiarías | Tell us what you would change | Conte o que você mudaria |
| response.sent | Tu pedido fue enviado al equipo. La propuesta sigue disponible. | Your request was sent to the team. The proposal remains available. | Seu pedido foi enviado à equipe. A proposta continua disponível. |
| response.continue | Seguir sin acuerdo | Continue without an agreement | Continuar sem acordo |
| response.confirm | Confirmar y seguir sin acuerdo | Confirm and continue without an agreement | Confirmar e continuar sem acordo |
| response.interest | Me interesa | I'm interested | Tenho interesse |
| response.interestSent | Le avisamos al equipo. Tus planes siguen igual y todavía no se cobra el acuerdo. | We notified the team. Your plans stay unchanged and the agreement is not charged yet. | Avisamos a equipe. Seus planos continuam iguais e o acordo ainda não é cobrado. |
| response.separate | Cada servicio tiene su suscripción y su cobro, que pueden caer en fechas distintas. Los cambios, las bajas y los problemas de tarjeta se resuelven por separado. | Each service has its own subscription and payment, which may fall on different dates. Changes, cancellations and card issues are handled separately. | Cada serviço tem sua assinatura e cobrança, que podem ocorrer em datas diferentes. Alterações, cancelamentos e problemas com o cartão são resolvidos separadamente. |
| response.prices | Te alcanzan los cambios de precio del plan público; el acuerdo tiene su propio precio. | Public-plan price changes apply to you; the agreement has its own price. | As mudanças de preço do plano público se aplicam a você; o acordo tem seu próprio preço. |
| response.forgone | Estos planes, complementos y extras de tu propuesta no se incluyen al seguir sin acuerdo: | These plans, complements and extras from your proposal are not included when continuing without an agreement: | Estes planos, complementos e extras da sua proposta não estão incluídos ao continuar sem acordo: |
| response.higherPrice | Con los planes públicos comparados pagarías {{amount}} más por {{cycle}}. | With the compared public plans, you would pay {{amount}} more per {{cycle}}. | Com os planos públicos comparados, você pagaria {{amount}} a mais por {{cycle}}. |
| admin setting: linkExpiryDays | Vigencia del enlace y de la oferta (días) | Link and offer validity (days) | Validade do link e da oferta (dias) |
| response.gap | Cuando termine tu plan actual, no habrá cobertura hasta que se active el acuerdo. | When your current plan ends, there is no coverage until the agreement activates. | Quando seu plano atual terminar, não haverá cobertura até o acordo ser ativado. |
| response.closing | Estamos cerrando el intento de pago. Cuando termine vas a poder continuar desde Mi cuenta. | We are closing the payment attempt. Once it is done you can continue from My account. | Estamos encerrando a tentativa de pagamento. Quando terminar, você poderá continuar pela Minha conta. |
| account claim pending proposal | Tenés una propuesta sin responder. Después de activar tu cuenta, entrá a Mi cuenta para elegir cómo seguir. Tus borradores esperan; no se inicia una prueba. | You have a proposal awaiting your response. After activating your account, open My account to choose how to continue. Your drafts stay pending; no trial starts. | Você tem uma proposta aguardando sua resposta. Após ativar sua conta, acesse Minha conta para escolher como continuar. Seus rascunhos ficam pendentes; nenhum teste é iniciado. |
| ready email subject | Ya podés activar tu acuerdo | You can now activate your agreement | Você já pode ativar seu acordo |
| welcome.title | Tu acuerdo está activo | Your agreement is active | Seu acordo está ativo |
| welcome.included / published / add | Qué incluye / Ya publicado / Cargar {{vertical}} | What's included / Already published / Add {{vertical}} | O que está incluído / Já publicado / Adicionar {{vertical}} |
| agreement metric / child | Acuerdos / Por acuerdo | Agreements / Via agreement | Acordos / Pelo acordo |
| attempt-not-completed agreement body | No se pudo completar la autorización de tu acuerdo. Podés volver a intentarlo. | Your agreement authorization could not be completed. You can try again. | Não foi possível concluir a autorização do seu acordo. Você pode tentar novamente. |
| notifications.referralProgress.monthBankedAgreementLater | Se aplica solo si más adelante tenés una suscripción mensual o una prueba, y ahí te avisamos. | It applies automatically if you later have a monthly subscription or a trial, and we will let you know then. | Ele é aplicado automaticamente se mais adiante você tiver uma assinatura mensal ou um período de teste, e avisaremos você. |

M4 uses a new conditional key instead of changing every banked-month recipient's closing:
`apps/api/src/utils/referral-progress-mail-copy.ts:73-78` currently always selects
`monthBankedLater`; select the new key for AGREEMENT_ONLY only. Existing generic text is at
`packages/i18n/src/locales/{es,en,pt}/notifications.json:129`. Update generated translation types
and the existing `apps/api/test/utils/referral-progress-mail-copy.test.ts` and
`packages/notifications/test/services/outbox/referral-progress-renderers.test.tsx`.

#### Business-reader audit and ownership (D54)

| Existing files in INS/ | A8 scope / existing owner |
|---|---|
| `price-subscriptions.ts`, `read-money-subscriptions.ts`, `subscriber-population.ts`, `list-subscribers.service.ts` | F7.39a / HOS-3765: resolve AGREEMENT_VERSION price/cycle, expose relationship and INCLUDED children; children have no charging entry. Preserve null payment methods, do not filter with SQL `<> AGREEMENT`. Distinct paying customers remain distinct user ids. |
| `money-events.ts`, `resolve-manual-payment-amounts.ts`, `last-credited-charge.ts`, `collected-month.service.ts`, `list-charges.service.ts`, `expected-month.service.ts` | F7.39b / HOS-3770: payer concept and line-membership filtering, one money event per payment, preserve original date/bucket/refund rules. Add a disjoint agreement source subtotal and update expected's source sum accordingly. Map a child's last-charge display to the payer without counting it again. |
| `business-mrr.service.ts`, `projection.service.ts`, `charge-projection.ts`, `mrr.ts` | F7.39c / HOS-3767: separate agreement group and payer-only forecasts. Retain aggregate rounding in `mrr.ts:22-27`; feed the proper manual calendar/version schedule rather than multiplying a child price or assigning a fake vertical. |
| `trial-conversion.service.ts`, `list-trials.service.ts` | F7.39d / HOS-3768: shared paid-conversion lookup via payer and joined-at time. Preserve the existing trial-state list semantics, but make its paidAt reflect agreement payments. |
| `subscription-movement.service.ts`, `movement-coverage.ts`, `list-unpaid.service.ts` | Supplemental A8 leaf: explicit agreement group, exclude child movement even if legacy/imported data contains a child event, payer-only unpaid rows and prices. Preserve incomplete-history semantics (`movement-coverage.ts:48-91`). |
| `insights-month.ts`, `charge-status.ts`, `charge-timing.ts`, `manual-installment-due-at.ts` | Reuse existing month windows, payment statuses and deadline fields. Add agreement fixtures at their consumers; no replacement date engine, new payment state or fixed due-day literal. |

No per-vertical revenue allocation (HOS-3515), no double subtotal in gross/expected, no new
analytics emission. Test monthly and annual, CARD and MANUAL, price decrease with old receipts,
internal/deleted accounts, null payment method, missing version, overlapping line filters,
scheduled end, suspended payer, no first payment and unallocated transfers.

The reader services are present at this baseline, but the panel's planned `/clientes/suscriptores`
screen is not in the local route inventory. UI work attaches to the components delivered by
F7.31 and the existing panel leaves; it must not invent a duplicate screen or claim that UI has
already landed here. Coordinator integration of that dependency is an explicit gate.

### Data Model Changes

Structural changes go in Drizzle migrations **0349** (private plans) and **0350** (agreements), both
from `pnpm db:generate`. The new permission value goes in its own migration **0351** (pattern
`0223_hos1612_migrate_plan_permission.sql`: `ALTER TYPE ... ADD VALUE` cannot share a
transaction with its use). The event of a charge that gave service goes in **0353** (0352 belongs to
HOS-3250). Triggers go in extras **072-075**. The role grant goes in seed
data-migration **0266** (pattern `0176-hos1612-migrate-plan-permission.ts`). These are the
landed numbers.

| Table | Change | Carril |
|---|---|---|
| `plan` | `visibility`, `origin_plan_id` + CHECKs + `uq_plan_id_visibility` | 0349 |
| `plan_version` | `visibility` + composite FK + unique + rank index change | 0349 |
| `private_plan_complement` | new | 0349 |
| `plan`, `plan_version` | visibility and origin immutable, origin always PUBLIC; `billing_option` insert refused on PRIVATE | extras 072 |
| `agreement`, `agreement_version`, `agreement_version_line`, `agreement_version_item` | new | 0350 |
| `private_plan_complement` | terms immutable | extras 073 |
| `agreement_version`, `agreement_version_line`, `agreement_version_item` | terms immutable | extras 074 |
| `agreement_link` | new | 0350 |
| `subscription` | class `ACUERDO`, method `AGREEMENT`, `payer_subscription_id`, `agreement_version_id`, CHECKs, indexes | 0350 |
| `subscription`, `provider_link` | agreement shape triggers | extras 075 |
| `reconciliation_mark` | `ck_reconciliation_mark_reason` regenerated with MOT:25-29 (it is built from `RECONCILIATION_MARK_REASONS` through `quotedList`, `reconciliation-mark.dbschema.ts:52-55`, so `db:generate` emits the drop and re-add) | 0350 |
| `domain_event` | `DOMAIN_EVENT_TYPES` (`domain_event.dbschema.ts:94-131`) gains `agreement_version.failed` (AV7, M4), so `domain_event_event_type_check` (`:232-235`, built from the list) is regenerated | 0350 |
| `domain_event` | `DOMAIN_EVENT_TYPES` gains `agreement_payment.gave_service` (AC-5.8), CHECK regenerated | 0353 |
| `permission_enum` | `billing.manageAgreements` | 0351 |
| `role_permission` | grant of `billing.manageAgreements` to SUPER_ADMIN only (D46) | seed 0266 |
| `referral` | `first_charge_manual_payment_id` + CHECK + partial unique | 0350 |
| `integration_event`, `integration_client` | `integration_event_type_check` and `integration_client_event_types_check` regenerated with `agreement.version_changed` ("CRM feed (D41)") | 0350 |
| `subscription`, `plan_version` | integration capture lists: `agreement_version_id` watched, `visibility` in the keys | extras 061 (edited) |
| `plan_version_entitlement`, `plan_version_limit` | a PRIVATE version admits a signalled raise in place (D45) | extras 041 (edited) |
| `platform_settings` | keys `billing.agreementDefaults`, `billing.manualPaymentInstructions` (rows written by the app) | none |

`manual_payment`, `covered_period`, `refund` and `receipt` do not change: a `manual_payment` hangs
from a subscription id and stores no amount, and `covered_period` already accepts a
`manual_payment_id`. The payer owns installments, periods, receipts and refunds; a child owns none.

**Room for V2 (not added now)**: `agreement_version.change_kind` gains `REAUTHORIZATION`;
table `agreement_compensation`; `promo_code.origin`; `COURTESY_CLOSE_REASONS` gains
`SUCEDIDA_POR_ACUERDO`; `ck_subscription_agreement_child` drops its `succeeds_id IS NULL`
clause so children can succeed predecessors. Each is an additive change on top of V1.

#### `plan` (modify; `plan-catalog.dbschema.ts`)

- `visibility varchar(16) NOT NULL DEFAULT 'PUBLIC'`; `ck_plan_visibility`:
  `visibility IN ('PUBLIC','PRIVATE')`; `ck_plan_private_has_no_role`:
  `visibility = 'PUBLIC' OR role IS NULL`.
- `uq_plan_id_visibility UNIQUE (id, visibility)`.
- `origin_plan_id uuid NULL` FK `plan(id)` (D45): the PUBLIC plan a private plan is based on.
  `ck_plan_private_origin`: `(visibility = 'PRIVATE') = (origin_plan_id IS NOT NULL)`. A base that
  is itself PRIVATE hands down its own origin, so the origin is always a PUBLIC plan (checked by
  the service and by extras 072).
- Immutable: extras `072-plan-visibility-immutability.trigger.sql`, same shape as
  `045-plan-role-immutability.trigger.sql`, covers `visibility` and `origin_plan_id`.
- **Features added later to public plans (D45).** They reach, by default, the private plans whose
  `origin_plan_id` is that plan: "Public launches reach private plans (D45)" (US-17).

#### `plan_version` (modify)

- `visibility varchar(16) NOT NULL DEFAULT 'PUBLIC'`, copied from its plan.
- `fk_plan_version_plan_visibility`: `(plan_id, visibility) -> plan(id, visibility)`.
- `uq_plan_version_id_visibility UNIQUE (id, visibility)` (target for lines).
- `uq_plan_version_sellable_current_rank` recreated with
  `WHERE sellable AND current AND visibility = 'PUBLIC'`; private versions store `rank = 0`.
- Extras 041 (`plan-catalog-immutability`) must cover `visibility` and keep its
  `payment_methods` clause (`NOT (NEW.payment_methods @> OLD.payment_methods)`: that column may
  grow in place); extras 072 also rejects a `visibility` change (tested). The limits and entitlements
  of a PRIVATE version admit the bounded raise of US-17.
- Every writer that clones a `plan_version` (`publishPlanVersion`, seed data-migrations that
  republish a plan) must copy `visibility` and `payment_methods`; noted in
  `packages/seed/CLAUDE.md`.
- Extras 072 adds `reject_billing_option_on_private_version` (BEFORE INSERT on
  `billing_option`). With `fk_subscription_billing_option_version`, no CARD or MANUAL
  PRINCIPAL can anchor a private version.

#### Private plan fields (`private-plan.service.ts`, AC-2.1, AC-2.7 to AC-2.9)

`plan_version` requires `trial_days NOT NULL`, `allows_pause NOT NULL` and `payment_methods NOT
NULL`, carries `grace_days` (default 10) and `inherits_tourist_vip`
(`plan-catalog.dbschema.ts:103-126`), and a metered entitlement carries `plan_quota` and
`trial_quota` together (`plan-catalog.dbschema.ts:183-186`,
`ck_plan_version_entitlement_quotas_together`). Agreements have no trial (the trial is Hospeda's
state machine and children never run it) and no pause (D15), so:

| Column | Rule | Value |
|---|---|---|
| `plan.vertical` | from the request; must equal the base version's vertical (else 422 `PRIVATE_PLAN_BASE_VERTICAL_MISMATCH`) | |
| `plan.slug` | editable, required; unique per vertical (`uq_plan_vertical_slug`, `plan-catalog.dbschema.ts:62`); 23505 -> 409 `PRIVATE_PLAN_SLUG_TAKEN` | |
| `plan.name` | editable, required (shown on the link page, D21) | |
| `plan.description` | copied from the base plan, editable | |
| `plan.pricing_order` | fixed | `0` |
| `plan.role` | fixed | `NULL` (`ck_plan_private_has_no_role`) |
| `plan.visibility`, `plan_version.visibility` | fixed | `PRIVATE` |
| `plan.origin_plan_id` | derived from the base: its plan when PUBLIC, that plan's own origin when PRIVATE; not accepted in the request | |
| `plan_version.rank` | fixed | `0` (outside the rank index) |
| `plan_version.sellable` | fixed | `true` (sellable means "selectable by the wizard"; public listings filter PRIVATE) |
| `plan_version.current` | fixed | `true` (previous current flipped, below) |
| `plan_version.trial_days` | fixed | `0` |
| `plan_version.allows_pause` | fixed | `false` |
| `plan_version.grace_days` | copied from the base version, not editable | ignored inside an agreement (CARD: `agreement_version.grace_days`, D9; MANUAL: the calendar, D29) |
| `plan_version.payment_methods` | fixed | `['CARD']` (the column default, `plan-catalog.dbschema.ts:118-126`); never read inside an agreement (D27) |
| `plan_version.inherits_tourist_vip` | copied from the base version, editable | |
| `plan_version_entitlement.key`, `.plan_quota` | copied from the base version, editable (add, remove, change the quota), then the complements are folded in; keys validated against `catalog_key` (G3) | |
| `plan_version_entitlement.trial_quota` | fixed | `0` for a metered entitlement, `NULL` for a boolean one |
| `plan_version_limit.key`, `.value` | copied from the base version, editable, then the complements are folded in | |
| `private_plan_complement` rows | the request's `complements: Array<{ addonVersionId, quantity }>` (required, may be empty) | |

- **Base version**: any version (current or not) of a plan with `role IS NULL` in the same
  vertical, PUBLIC or PRIVATE. A trial, pre-trial or floor plan is refused (422
  `PRIVATE_PLAN_BASE_HAS_ROLE`): a trial plan's entitlements are derived, never stored
  (`plan-publication.service.ts:148-150`). Unknown base id -> 404.
- **Request schemas are closed** (`z.strictObject`): `trialDays`, `allowsPause`, `graceDays`,
  `paymentMethods`, `originPlanId`, `rank`, `sellable` and `trialQuota` are not accepted (400), so
  the fixed values cannot be overridden.
- **Versioning**: `POST /private-plans/:planId/versions` (`{ basePlanVersionId?, entitlements,
  limits, inheritsTouristVip, complements }`; without a base it starts from the plan's current
  version) follows `publishPlanVersion` (`plan-publication.service.ts:110` onward, insert at
  `:130-148`): in ONE transaction,
  first `SELECT ... FROM plan WHERE id = :planId FOR UPDATE` (creation locks the plan of origin
  `FOR SHARE` first, US-17; seventh review minor 5: two
  concurrent publishes serialize on it, AC-2.10; a residual 23505 on
  `uq_plan_version_one_current_per_plan`, `plan-catalog.dbschema.ts:138`, maps to 409
  `PRIVATE_PLAN_CONCURRENT_PUBLISH`), then
  `UPDATE plan_version SET current = false WHERE plan_id = :planId AND current`, then insert
  the new version `current = true` with its entitlements and limits
  (`uq_plan_version_one_current_per_plan` allows one current per plan). It does NOT call
  `publishPlanVersion` (action 18's writer, gated by `requirePlanPublisher`,
  `plan-publication.service.ts:49`; ACC_18 refuses PRIVATE, see "Permissions"); it is
  ACC_28's own writer with the same order. `origin_plan_id` belongs to the plan, so a new
  version never changes it, whatever its base. Children and offered lines keep the version they
  name (versions are immutable, extras 041, except the additions of US-17, which reach every version
  of the plan in place). A PUBLIC or unknown `planId` -> 404.
- **GET `/private-plans?vertical=`** -> `{ plans: [{ planId, vertical, slug, name, originPlan:
  { planId, name }, currentVersion: { planVersionId, createdAt, inheritsTouristVip,
  entitlements: [{ key, planQuota }], limits: [{ key, value }],
  ownEntitlements: [{ key, planQuota, alsoFromComplement }],
  ownLimits: [{ key, value, alsoFromComplement }] (the flag is a boolean, always present),
  complements: [{ addonVersionId, addonId, slug, name, quantity }] }, liveAgreementCount }] }`
  (closed schema, `liveAgreementCount` = agreements `OFFERED` or
  `ACTIVE` with a line on any version of the plan).
- **Errors**: 400 closed-schema violation; 404 base, plan; 409 `PRIVATE_PLAN_SLUG_TAKEN`,
  `PRIVATE_PLAN_CONCURRENT_PUBLISH` (versions only); 422
  `PRIVATE_PLAN_BASE_VERTICAL_MISMATCH`, `PRIVATE_PLAN_BASE_HAS_ROLE`,
  `PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE`, and `VALIDATION_ERROR` for an unknown catalog key or a
  negative quota/value.

#### `private_plan_complement` (new, D39)

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `plan_version_id` | uuid NOT NULL | the private version |
| `plan_visibility` | varchar(16) NOT NULL DEFAULT 'PRIVATE' | constant, exists for the FK |
| `addon_version_id` | uuid NOT NULL FK `addon_version.id` | |
| `quantity` | integer NOT NULL | `ck_private_plan_complement_quantity`: `>= 1` |

- `uq_private_plan_complement_version_addon UNIQUE (plan_version_id, addon_version_id)`;
  `fk_private_plan_complement_visibility`: `(plan_version_id, plan_visibility) -> plan_version(id,
  visibility)`; `ck_private_plan_complement_private`: `plan_visibility = 'PRIVATE'`.
- Extras 073 refuses UPDATE and DELETE, and an INSERT outside the transaction that created the
  version: extras 041 already has that check as a generic function
  (`reject_catalog_child_insert_into_published_version`), reused here.
- **The table only names the complements.** The entitlements and limits stored on the private
  version ALREADY include them, so the effective set, coverage and every plan reader work with no
  change and never read this table. Its readers are the wizard, the link page, My account and the
  CRM feed ("Complements and free items (D39, D40)").
- **Which add-ons.** Scope `LISTING` or `VERTICAL_SUBSCRIPTION`; `USER` is refused. The vertical
  must be in `addon_product.compatible_verticals`: compatibility lives on the product, so the
  check reads the product whose `version_id` is the chosen add-on version. Any failure is 422
  `PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE`.
- **Folding** happens once, on the server, before the insert: `foldPrivatePlanComplements` (new,
  pure, `packages/verticals/src/plan-catalog/fold-private-plan-complements.ts`; full rule and
  refusals in "Complements and free items (D39, D40)"). What the columns end up holding:
  - A limit whose strategy is `SUM` (`packages/schemas/src/catalog/limit-keys.ts`): plan value +
    `quantity` x add-on value; a key the plan lacks counts as 0. "Unlimited" is stored as the
    sentinel `UNLIMITED_LIMIT_VALUE` (2147483647, `packages/schemas/src/catalog/unlimited-limit.ts:10`)
    and absorbs, as in `packages/verticals/src/effective-set/fold.ts:106-112`: if either side is
    unlimited the result is the sentinel. A finite sum that reaches the sentinel is refused
    (`VALIDATION_ERROR`), or it would silently become unlimited.
  - A limit whose strategy is `MAX` (`max_search_history_entries`, `max_compare_items`,
    `max_free_visible_promotions`): the greater of the two values.
  - An entitlement: the key is stored with `plan_quota` and `trial_quota` `NULL`, replacing a
    metered row of the same key. `addon_version_entitlement` carries only a key, and an add-on
    entitlement resolves with no quota today (`resolve-effective-set.ts:97-101`).
  - Quantity above 1 is accepted only for an add-on whose every grant is a `SUM` limit: a second
    unit of a boolean grant (featured) or of a `MAX` limit would add nothing.
  - The add-on's own validity (`FIXED_DAYS`) and price are ignored: a complement lasts while the
    agreement does and its price is part of the agreement's.
- **Featured** covers every listing of the vertical: `syncListingFeatured` reads the plan's
  `featured_listing` entitlement for all the owner's listings
  (`packages/verticals/src/featured/sync-listing-featured.ts:60-62,94-95`).
- **Stored values already include the complements**, so the write requests carry `entitlements` and
  `limits` WITHOUT them and the server folds once; `GET /private-plans` returns both the stored
  values and the plan's own ones (`ownEntitlements`, `ownLimits`). How the own values are derived,
  and what cannot be separated, is in "Editing without counting twice" of the same section.

#### `agreement` (new)

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `customer_user_id` | uuid NOT NULL FK `users.id` | an existing account, or the unclaimed one the offer creates in the same transaction (D47) |
| `trade_name` | varchar(120) NOT NULL | the customer's trade name (nombre comercial), entered by staff; shown on the link page (D21) and used as the agreement name in emails (D22). No `users` column holds a trade name today (only `display_name`, `user.dbschema.ts:104`). Set at offer; V1 exposes no edit. |
| `status` | varchar(16) NOT NULL | `OFFERED`, `ACTIVE`, `ENDED`, `WITHDRAWN` |
| `end_reason` | varchar(32) NULL | `CUSTOMER_CANCELLED`, `STAFF_CANCELLED`, `ARREARS`, `CHARGEBACK`, `REVOKED`, `PROVIDER_CANCELLED`, `FIRST_CHARGE_DECLINED`, `WITHDRAWN` |
| `ended_at` | timestamptz NULL | |
| `internal_notes` | text NULL | staff only; at most 2000 characters (request Zod, `AgreementCreateRequestSchema`) |
| `created_by` | uuid NOT NULL FK `users.id` | |
| `created_at`, `updated_at` | timestamptz NOT NULL | |

- `ck_agreement_status`, `ck_agreement_end_reason` (closed lists); `ck_agreement_end_pair`:
  `(status IN ('ENDED','WITHDRAWN')) = (ended_at IS NOT NULL) AND (ended_at IS NULL) = (end_reason IS NULL)`.
- A8 widens `end_reason` to varchar(64) and adds the two reasons specified in "Data additions
  and transaction boundaries"; the table above is the pre-A8 base, not a second closed list.
- `uq_agreement_one_offered_per_customer UNIQUE (customer_user_id) WHERE status = 'OFFERED'`.
- `uq_agreement_one_active_per_customer UNIQUE (customer_user_id) WHERE status = 'ACTIVE'`.
  One ACTIVE and one OFFERED may coexist only for the end-and-recreate sequence, and only when
  the NEW agreement is CARD (D14): the service then requires the ACTIVE one's payer to be
  `CANCEL_SCHEDULED` before offering. A new MANUAL agreement is refused with 409
  `AGREEMENT_PREVIOUS_NOT_ENDED` until the previous one is `ENDED` (D34): its children are born at
  ordinary blocker-free offer and would collide with the old ones on `uq_subscription_commitment_origin`.
  D52's deferred MANUAL issuance over standalone titles does not relax this previous-agreement rule.
- An abandoned or declined-while-pending attempt does not end an `OFFERED` agreement. CARD: the
  customer may authorize again (a declined payer's still-live preapproval is cancelled first,
  authorization step 2b, AC-5.6). MANUAL: staff replaces the offer, which creates a new payer and
  a new first installment.

#### `agreement_version` (new)

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `agreement_id` | uuid NOT NULL FK | |
| `version_number` | integer NOT NULL | 1, 2, ... |
| `payment_method` | varchar(16) NOT NULL | `CARD`, `MANUAL` (D27); one method for all the lines, Partner included |
| `amount_minor` | integer NOT NULL | ARS centavos per charge or installment (monthly price, or the annual amount) |
| `currency` | varchar(3) NOT NULL DEFAULT 'ARS' | |
| `cycle` | varchar(16) NOT NULL | `monthly` (everyMonths 1), `annual` (everyMonths 12) |
| `grace_days` | integer NULL | D9, CARD only; NULL for MANUAL, whose payment term is the calendar (D29) |
| `change_kind` | varchar(16) NOT NULL | `INITIAL`, `DECREASE` |
| `status` | varchar(16) NOT NULL | `OFFERED`, `APPLYING`, `ACTIVE`, `SUPERSEDED`, `WITHDRAWN`, `FAILED`, `ENDED` |
| `activated_at`, `closed_at` | timestamptz NULL | written by the AV transitions (rule under the AV table) |
| `created_by` | uuid NOT NULL FK | |
| `created_at`, `updated_at` | timestamptz NOT NULL | |

- `uq_agreement_version_number UNIQUE (agreement_id, version_number)`.
- `ck_agreement_version_payment_method`: `payment_method IN ('CARD','MANUAL')`.
- `ck_agreement_version_kind_status`: `INITIAL` never `APPLYING`; `DECREASE` never `OFFERED` (a
  MANUAL `DECREASE` is inserted already `ACTIVE`, AV9). The method of a `DECREASE` equals that of
  the version it replaces (D35: 409 `AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT` otherwise).
- `ck_agreement_version_closed_at`: `(status IN ('SUPERSEDED','WITHDRAWN','FAILED','ENDED')) =
  (closed_at IS NOT NULL)`; `ck_agreement_version_activated_at`: `(status IN
  ('ACTIVE','SUPERSEDED','ENDED')) = (activated_at IS NOT NULL)` (`SUPERSEDED` and `ENDED` are
  reached only from `ACTIVE`; `WITHDRAWN` and `FAILED` never were active). Both in 0350; they
  pin the AV timestamp rule.
- `uq_agreement_version_one_offered ... WHERE status = 'OFFERED'`,
  `uq_agreement_version_one_applying ... WHERE status = 'APPLYING'`,
  `uq_agreement_version_one_active ... WHERE status = 'ACTIVE'` (all on `agreement_id`; the last
  one is the DB half of "an `ACTIVE` agreement has exactly one `ACTIVE` version", "Lock order").
- `ck_agreement_version_amount`: `amount_minor > 0 AND (payment_method <> 'CARD' OR amount_minor
  BETWEEN 1500 AND 200000000)`. The bounds are MercadoPago's, so MANUAL has only the integer
  maximum (ARS 21,474,836.47). The literals mirror `PROVIDER_AMOUNT_FLOOR_MINOR`
  (`promo/provider-amount-floor.ts:9`) and `PROVIDER_AMOUNT_CEILING_MINOR` (`:15`); a unit test
  asserts the migration SQL and the constants agree. Service code always uses the constants.
- `ck_agreement_version_currency` (`'ARS'`), `_cycle`, `_grace_days` (`>= 0`), closed lists;
  `ck_agreement_version_grace_method`: `(payment_method = 'CARD') = (grace_days IS NOT NULL)`;
  `ck_agreement_version_grace_below_cycle`: `(cycle = 'monthly' AND grace_days < 28) OR
  (cycle = 'annual' AND grace_days < 365)`, literals mirroring `AGREEMENT_CYCLE_MIN_DAYS`
  (asserted by the same SQL-versus-constants unit test as the amount bounds). With `grace_days`
  NULL it evaluates to NULL, which a CHECK accepts, so it binds CARD only.
- **Amount of one installment.** `manual_payment` stores no amount, so every reader that needs one
  (installment mail, own-installment read, receipt, refund) asks
  `agreementAmountAt({ versions, payer, at, purpose: { kind: 'INSTALLMENT' } })` with
  `at` = the installment's `period_start` and the payer's version identity (which resolves the
  single INITIAL candidate: the payer's own version when it is `INITIAL`, else the agreement's
  activated `INITIAL`): the version in force at that instant,
  by the same rule as the `PERIOD` purpose of `expected-amount.ts` ("Class gates"), where the
  `INITIAL` version of a MANUAL payer has no lower bound.
- Extras `074-agreement-version-immutability.trigger.sql`: an UPDATE may change only
  `status`, `activated_at`, `closed_at`, `updated_at`; DELETE refused.

#### `agreement_version_line` (new)

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `agreement_version_id` | uuid NOT NULL FK | |
| `vertical` | varchar(32) NOT NULL FK `verticals.id` | |
| `plan_version_id` | uuid NOT NULL | |
| `plan_visibility` | varchar(16) NOT NULL DEFAULT 'PRIVATE' | constant, exists for the FK |

- `uq_agreement_version_line_vertical UNIQUE (agreement_version_id, vertical)`.
- `fk_agreement_line_version_vertical`: `(plan_version_id, vertical) -> plan_version(id, vertical)`;
  `fk_agreement_line_version_visibility`: `(plan_version_id, plan_visibility) -> plan_version(id, visibility)`;
  `ck_agreement_line_private`: `plan_visibility = 'PRIVATE'`.
- Extras 074 refuses UPDATE and DELETE on lines.

#### `agreement_version_item` (new, D40)

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `agreement_version_id` | uuid NOT NULL FK | |
| `position` | integer NOT NULL | display order |
| `text` | varchar(300) NOT NULL | free text, shown to the customer as written |

- `uq_agreement_version_item_position UNIQUE (agreement_version_id, position)`; at most 20 per
  version (request schema and service).
- Extras 074 refuses UPDATE and DELETE. A `DECREASE` copies the items of the version it replaces.
- The team fulfils them; nothing in the system tracks or grants them.

#### `agreement_link` (new, agreements only, D43)

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `token_hash` | char(64) NOT NULL UNIQUE | hex SHA-256 of the token |
| `customer_user_id` | uuid NOT NULL FK `users.id` | the account the payment is bound to |
| `agreement_version_id` | uuid NOT NULL FK | the offered version |
| `expires_at` | timestamptz NOT NULL | |
| `locale` | varchar(2) NOT NULL | `es`, `en`, `pt` (`ck_agreement_link_locale`); staff's pick, default the customer's account locale; used in the link URL and the return URL (AC-3.13) |
| `consumed_at`, `consumed_subscription_id` | timestamptz / uuid NULL | CARD only: the payer the link LAST reached through a LINK authorize (created, reused, re-minted or replaced; rule below, AC-4.8, AC-4.11); `consumed_at` keeps the first consumption. Always NULL on a MANUAL version |
| `revoked_at`, `revoke_reason` | timestamptz / varchar(16) NULL | `REGENERATED`, `VERSION_CLOSED`, `STAFF_REVOKED`, `ACTIVATED` (a consumed link of a version that activated, AC-4.15) |
| `created_by`, `created_at` | | |

- `ck_agreement_link_consumed_pair`, `_revoked_pair`.
- `uq_agreement_link_open_agreement_version UNIQUE (agreement_version_id) WHERE revoked_at IS NULL AND consumed_at IS NULL`.
- Token: 32 random bytes (`randomBytes`), base64url. Only the hash is stored; no secret, so
  **no new env var**.
- **MANUAL version: read-only (D43).** The link shows the terms, the amount, the last day to pay and how
  to pay. No visit or call consumes it, and `authorize` answers 409 `AGREEMENT_NOT_CARD`. It stays
  open until it expires, staff revokes or regenerates it, or the version closes or activates. The
  consumption rules below are CARD only.
- "Single use" (CARD): a link is consumed by its first LINK authorize and never
  inserts a fresh payer afterwards (step 5 is reachable only for an unconsumed link, AC-4.14
  row 6). A consumed link resolves to the version's live payer while it is
  `PENDING_AUTHORIZATION` (row 8: reuse, re-mint or replacement, each recorded by the rule below),
  whichever path created that payer; it answers 410 `USED` once the version has no live payer
  (row 6) or its live payer is past pending (row 4). AC-4.5 and AC-4.8 follow this.
- **Regenerate (M1, D2).** `issue` revokes with `REGENERATED` EVERY link of the version whose
  `revoked_at IS NULL`: the open one AND every consumed one (its payer pending or already
  abandoned), not only the open one. Without it a consumed link whose payer is still pending
  would keep returning the checkout after a regeneration, against D2.
- **Resolve order (M1).** `resolve` (and the public authorize) evaluate the nine-row total
  order of AC-4.14 and stop at the first hit: 404 unknown; 410 revoked (`REGENERATED` ->
  `REPLACED`, `STAFF_REVOKED` -> `REVOKED`, `VERSION_CLOSED` -> `VERSION_CLOSED`, `ACTIVATED`
  -> `USED`); 410 `EXPIRED`; 410 `USED` for a consumed link whose version has a payer in a
  NON-pending live state (`uq_subscription_live_payer_per_version` also covers `ACTIVE`,
  `subscription.dbschema.ts:44-51`, so "any live payer" would keep a consumed link resolving
  after activation); 410 `VERSION_CLOSED` when the version or the agreement is not `OFFERED`; 410
  `USED` for a consumed link with no live payer; `BLOCKED`; payer `PENDING_AUTHORIZATION` ->
  `CHECKOUT_PENDING` for CARD while its checkout is pending (creation applied, window open) and
  `MANUAL_PAYMENT_DUE` for MANUAL; `AUTHORIZABLE` (CARD only: a
  MANUAL with a lapsed issued attempt answers 410 `EXPIRED`; terms-only waiting answers `BLOCKED`, AC-21.6). The closed
  `cause` set is `REPLACED | EXPIRED | USED | VERSION_CLOSED | REVOKED`.
- **Revocation at activation (M1).** `activateAgreementPayer` revokes, in its transaction,
  every link of the version whose `revoked_at IS NULL`: open links with `VERSION_CLOSED`,
  consumed links with `ACTIVATED` (AC-4.15); a MANUAL link is always open, so it gets
  `VERSION_CLOSED`. Staff revoke (`DELETE /:id/payment-link`,
  `STAFF_REVOKED`) likewise revokes every non-revoked link of the offered version, open and
  consumed (AC-4.16), like `issue` does with `REGENERATED`.
- **Which payer a link records (M3; the single rule, referenced elsewhere; CARD only).** Every
  LINK authorize that ends at a payer writes, in its step 4/5 transaction, the link's
  `consumed_subscription_id` = that payer: the inserted payer (step 5), the reused payer
  (step 4 reuse; an OPEN link is consumed then, recording the reused payer, and `consumed_at`
  is set), the same payer after a re-mint, or the NEW payer of a replacement (changed payer email
  or `CREATION_NOT_APPLIED`). `consumed_at` is set only when NULL. A SESSION authorize never
  touches a link, so a My-account replacement leaves the link on the old payer. Chosen over a
  second column (for example `last_subscription_id`): the column is read only by the AC-4.8 email
  decision, and `ck_agreement_link_consumed_pair` stays satisfied.
- **Reuse, re-mint or replace (D32).** Agreements use their own `resolveAgreementPayerReuse`,
  keyed by the payer id, with the outcomes of `resolveLiveCommitmentReuse`
  (`resolve-live-commitment.ts:404-457`, keyed by user and vertical). Check order in authorization
  step 4: in-flight key and expired window refuse first. While the payer is pending:
  - applied creation, same MercadoPago email (trimmed, lowercased) or no email in the body -> `REUSE`: the stored checkout
    URL (the protected response adds the masked declared email; the public one carries no email,
    AC-4.5);
  - applied creation, different email -> `REPLACE` (`PAYER_EMAIL_CHANGED`), from the session and
    from the link alike;
  - unapplied creation with a provider link -> `REPLACE` (`CREATION_NOT_APPLIED`);
  - rejected creation -> `RECREATE`: a new key on the same payer
    (`mintKeyAfterRejectedCreation`), as S1 does.
- **How a replacement runs** (authorization step 2c, outside any transaction until its guarded
  write; it copies `replacePendingAttempt`, `replace-pending-attempt.service.ts:15`, S1's S39).
  Fresh provider read first: a status other than `pending` or `cancelled` refuses, because the
  payment is already in progress. Then ONE transaction: abandon the old payer and its children (S39
  payer variant, S43) with `recordProviderCancellationDecided` (`S39`), then insert a new payer
  and children and a new `PREAPPROVAL_CREATE` key (on the LINK path the link records the new
  payer, rule above). The partial uniques allow it because they cover only LIVE rows and the old
  rows are written `ABANDONED` first in the same transaction
  (`uq_subscription_live_payer_per_version`, INV:8). After commit, cancel the old preapproval
  (`cancelOurAuthorization`, kind `ATTEMPT_REPLACED`, `before-cancel-notice-kinds.ts`); a failed
  cancel is retried by `our-cancellation-retry` and H-7, as in S39. Then run the provider phase
  for the new payer.
- `CREATION_NOT_APPLIED` means the provider created a preapproval whose fields differ from the
  request, so a `provider_link` exists but there is no checkout URL
  (`start-subscription.service.ts:299-313`, `resolve-live-commitment.ts:443-445`). A re-mint on the
  same row is not possible: `uq_provider_link_subscription` (`provider-link.dbschema.ts:25`) makes
  the link 1:1 with the subscription and the link has no close column. Chosen over UPDATE-ing the
  link's `provider_id`: that would need a new model method that rewrites an identity column the
  rest of billing treats as immutable, and it would leave the abandoned preapproval with no row to
  hang its cancellation decision on.

#### `subscription` (modify; `subscription.dbschema.ts`)

- `SUBSCRIPTION_CLASSES` gains `ACUERDO` (`:33`); `SUBSCRIPTION_PAYMENT_METHODS` gains
  `AGREEMENT` (`:21`).
- New columns: `payer_subscription_id uuid NULL` FK self; `agreement_version_id uuid NULL` FK
  (on the payer; it moves only on a DECREASE).
- CHECK changes:
  - `identity_not_null` (`:159-162`): `class = 'LAPIDA' OR (user_id IS NOT NULL AND payment_method IS NOT NULL AND (vertical IS NOT NULL OR class = 'ACUERDO'))`.
  - `principal_anchor` (`:163-166`): `class <> 'PRINCIPAL' OR (plan_version_id IS NOT NULL AND (billing_option_id IS NOT NULL OR payment_method = 'AGREEMENT'))`.
  - New `ck_subscription_agreement_child`: `(payment_method = 'AGREEMENT') = (payer_subscription_id IS NOT NULL)`
    and `payment_method <> 'AGREEMENT' OR (class = 'PRINCIPAL' AND billing_option_id IS NULL AND succeeds_id IS NULL AND succeeded_by_id IS NULL AND authorization_window_ends_at IS NULL)`.
    V1 children never take part in a succession and carry no window (the payer does).
  - New `ck_subscription_payer_shape`: `class <> 'ACUERDO' OR (vertical IS NULL AND plan_version_id IS NULL AND billing_option_id IS NULL AND payment_method IN ('CARD','MANUAL') AND payer_subscription_id IS NULL AND succeeds_id IS NULL AND succeeded_by_id IS NULL)`.
  - New `ck_subscription_agreement_version_owner`: `(class = 'ACUERDO') = (agreement_version_id IS NOT NULL)`.
- Indexes: `idx_subscription_payer`; `uq_subscription_live_payer_per_version UNIQUE (agreement_version_id) WHERE class = 'ACUERDO' AND status IN (<LIVE>)`.
- INV:8 indexes unchanged (`:193-202`). A child (succeeds_id NULL) occupies
  `uq_subscription_commitment_origin` for `(user, vertical)` (`:193-197`, filtered
  `succeeds_id IS NULL`), so a child and another live ORIGIN PRINCIPAL in the same vertical cannot
  coexist, and a 23505 there maps to `AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION`. V1-a is only
  PARTLY DB-backed: a live successor PRINCIPAL (succeeds_id NOT NULL, never cleared) sits in
  `uq_subscription_commitment_successor` (`:198-202`) instead, so the DB admits it next to a
  child. The enforcing check is `findAgreementBlockers` (any live PRINCIPAL whatever its
  `succeeds_id`; CARD enforces it at authorize step 3; MANUAL at family issuance and first registration;
  OFFER classifies ordinary rows as warnings under D52), and after activation S1's
  `VERTICAL_IN_AGREEMENT` and the succession-admission refusal keep a successor from starting
  (refusal table).
- Extras `075-subscription-agreement-shape.trigger.sql`: on `subscription` with method
  `AGREEMENT`, the payer exists, is `ACUERDO`, same `user_id`, and the child's version is
  PRIVATE; a non-AGREEMENT PRINCIPAL never anchors a PRIVATE version; a payer's `payment_method`
  equals its agreement version's; BEFORE INSERT on `provider_link` refuses an AGREEMENT
  subscription (AC-6.5) and a MANUAL payer.
- `declared_payer_email` is written for a CARD payer only. It is required (D31) and is not
  remembered for other purchases: `remember-payer-email.ts:29` keeps admitting only
  `PRINCIPAL`/`COMPLEMENTO`.

#### `referral` (modify; `referral.dbschema.ts`, D33)

- `first_charge_manual_payment_id uuid NULL` FK `manual_payment.id`, next to
  `first_charge_payment_id` (`:115`); `ck_referral_first_charge_one_source`: at most one of the two
  is set.
- `idx_referral_first_charge_manual_payment_id`, partial unique `WHERE ... IS NOT NULL`, mirroring
  `idx_referral_first_charge_payment_id` (`:130-132`).
- Only a MANUAL agreement payer writes it. Behaviour in "Referrals (D33)".

#### Money on the payer, coverage per child

`subscription-sources.ts:99-164`: a SUBSCRIPTION source's `until` depends on the row's own
status and `service_ends_at` (`untilOf`, `:58-81`); `charged` is
`hasCreditedPayment(row.id)`. Payments, installments, `covered_period` and receipts hang from the
payer. Change: `charged = hasCreditedPayment(row.payerSubscriptionId ?? row.id)`; `until` stays per
child (kept in sync by propagation). The ledger already counts a `REGISTERED` manual payment
(`payment/payment-ledger.ts:31-57`), so the same read serves both methods.

#### Settings (no migration; `platform_settings`)

Two keys in `PlatformSettingsKeySchema` and the upsert union in
`packages/service-core/src/services/platformSettings/platform-settings.service.ts`, read and
written with `BILLING_MANAGE_AGREEMENTS`: new cases in both switches, `requiredReadPermission`
(`:116`) and `requiredWritePermission` (`:141`). Each switch returns one permission per key, and
only the agreement screens read these two, so a holder of that single permission needs no other
(AC-9.3, AC-10.5, D46). `BILLING_SETTINGS_VIEW` and `BILLING_SETTINGS_WRITE`, which ADMIN holds
(`rolePermissions.seed.ts:834-835`), do not open them.

- `billing.manualPaymentInstructions`: `{ text: string (max 2000) }` (D30). ONE text for every
  MANUAL agreement, shown on the link page and in My account. Absent or empty = today's copy ("the
  team sends you the details").
- `billing.agreementDefaults`: `{ defaultGraceDays: int >= 0 (10), maxChargeMinor: int PROVIDER_AMOUNT_FLOOR_MINOR..PROVIDER_AMOUNT_CEILING_MINOR (default the ceiling), linkExpiryDays: int 1..60 (14), applyingStaleHours: int 1..168 (24) }` (Zod imports the constants; `applyingStaleHours` drives AC-8.9). `defaultGraceDays`, `maxChargeMinor` and `applyingStaleHours` apply to CARD only.
  `linkExpiryDays` also sets the offer-response duration under D52 for both methods; A8.4
  renames its admin label to "Vigencia del enlace y de la oferta (días)". Token expiry and
  response deadline remain distinct stored clocks; changing the setting affects new windows.
- **Cycle-length constants (D17, AC-1.8, CARD only).** `AGREEMENT_CYCLE_MIN_DAYS = { monthly: 28, annual:
  365 } as const` in `@repo/schemas` (next to the agreement schemas), the SHORTEST possible
  length of each cycle (February; a non-leap year), so "grace shorter than the cycle" holds for
  every real period. Rule: `grace_days < AGREEMENT_CYCLE_MIN_DAYS[cycle]` (monthly at most 27,
  annual at most 364). The wizard, the create and version schemas and `publishAgreementVersion`
  read this one constant; `defaultGraceDays` is not checked against it (it is a default the
  wizard prefills, and the submit validates).

#### Reconciliation mark reasons (MOT:25-29)

The catalog is closed and named in Spanish (`RECONCILIATION_MARK_REASONS`,
`reconciliation-mark-reasons.ts:2-27`, last entry `IMPORTE_COBRADO_DE_MAS` = MOT:24), so the
agreement reasons follow that language. They are appended in order (the catalog is "ordered by
catalog number") with entries in `RECONCILIATION_MARK_REASON_CATALOG` (`:71-126`). Every mark is
opened through S14 `openReconciliationMark`
(`reconciliation/open-reconciliation-mark.service.ts:77`) with `subject: { kind:
'SUBSCRIPTION', subscriptionId }`; none uses `addon_instance_id`, so
`ck_reconciliation_mark_instance_reasons` (`reconciliation-mark.dbschema.ts:66-69`), which lists the
reasons an add-on instance may carry, does not change.

| MOT | Reason | Subject `subscription_id` | `refundConfirmation` | `defaultProposal` | Opened by |
|---|---|---|---|---|---|
| 25 | `HIJA_DE_ACUERDO_DESALINEADA` | the mismatched CHILD (one mark per child) | `false` | `NONE` | propagation (rule 1) and the consistency job (AC-6.4, AC-6.8); lifted by the realign act (AC-6.12) or opened-and-lifted by a terminal staff act that forces the child (AC-6.13) or by the job forcing a live child of a terminal payer (AC-6.14, `liftedBy = SYSTEM_USER_ID`) |
| 26 | `ACTIVACION_SOBRE_VERSION_CERRADA` | the PAYER (CARD only) | `true` | `REFUND` | `activateAgreementPayer` closed-version guard; every credited payment of the payer is hung on it (AC-5.5) |
| 27 | `VERSION_DE_ACUERDO_SIN_APLICAR` | the PAYER (CARD only) | `false` | `NONE` | a `DECREASE` whose outcome is unknown at publish (AC-8.14), and the consistency job for a stale `APPLYING` version (AC-8.9); lifted on every exit from `APPLYING` ("Lifting MOT:27") |
| 28 | `ADDON_SOBRE_HIJA_DE_ACUERDO` | the CHILD whose vertical the add-on targets | `false` | `NONE` | the consistency job, when a live `VERTICAL_SUBSCRIPTION`/`LISTING` add-on targets a child vertical (D20) |
| 29 | `VIP_TURISTA_DUPLICADO_POR_ACUERDO` | the non-agreement `PRINCIPAL` whose plan version inherits VIP | `false` | `NONE` | the consistency job's check (e), when the D26 refusal and the D18 authorize check raced (AC-6.18); no existing reason fits (`COBRO_DUPLICADO`, MOT:20, is one charge credited twice) |

API reasons stay English like every error reason; only the marks are Spanish. The earlier
reason `AGREEMENT_CHILD_STATE_MISMATCH` is retired (no act refuses for drift, AC-6.8, AC-6.13).

Everything that must move with the catalog (frozen counts recounted, never a new guard):

- `packages/db/test/reconciliation-mark-reasons.test.ts:8-13` (`toHaveLength(24)` and the
  contiguous `1..24` -> 29), `:16-22` (refund confirmations `[1, 2, 3, 7, 12, 15, 20, 23, 24]`
  gain `26`; the title "nine" -> "ten"), `:36-41` (defaults `{ REFUND: 8, NONE: 14, NO_REFUND:
  1, REFUND_DIFFERENCE: 1 }` -> `{ REFUND: 9, NONE: 18, NO_REFUND: 1, REFUND_DIFFERENCE: 1 }`).
- The `@repo/schemas` copy `RECONCILIATION_MARK_REASON_VALUES`
  (`api/billing/reconciliation-mark-vocabulary.ts:5-30`), held equal by
  `packages/db/test/reconciliation-mark-vocabulary-parity.test.ts`.
- Compile-enforced records keyed by the reason: the admin labels
  (`apps/admin/src/features/billing-reconciliation/reconciliation-labels.ts:14`, plus the
  `admin-billing.reconciliationMarks.reasons.*` keys in `packages/i18n` es/en/pt) and the
  summary copy (`packages/notifications/src/templates/billing/reconciliation-summary-enrichment.ts:107`).
- `packages/db/test/integration/reconciliation-mark-from-empty.test.ts:115` (CHECK literals
  equal the list; passes once 0350 regenerates the CHECK) and
  `packages/service-core/test/services/billing/reconciliation/actionable-marks.test.ts:9`
  (`it.each` over the reasons, picks up the new ones).
- The "MOT:1–MOT:24" docblocks (`reconciliation-mark.dbschema.ts:23`,
  `reconciliation-mark-reasons.ts:1,29,59,67,71`, `reconciliation-mark-vocabulary.ts:31`) ->
  "MOT:1–MOT:29".
- `scripts/check-reconciliation-mark-discipline.ts` (G-R1-F) reads the catalog from its AST and
  requires catalog literals at every S14 call: the new call sites pass the literals.
- `04-catalogos.md` gains MOT:25-29.

**Migrations needed**: 0349, 0350, 0351, 0353, extras 072-075, seed 0266. The from-empty suites in
`packages/db/test/integration/` (for example `migrate-from-scratch-single-transaction.test.ts`)
build with all of them; `check-catalog-sql` (G18) stays green.

### State machines

#### Agreement

| Id | From | To | Trigger |
|---|---|---|---|
| AG1 | (none) | OFFERED | staff offers (ACC_28) |
| AG2 | OFFERED | ACTIVE | its version's payer activated (CARD: MercadoPago authorization; MANUAL: staff registers the first installment, D28) |
| AG3 | OFFERED | WITHDRAWN | staff withdraws before any activation (a live pending payer is abandoned first, AC-8.6; MANUAL: the first installment is closed too, with no provider step) |
| AG4 | ACTIVE | ENDED | the payer of the `ACTIVE` version reaches `CANCELLED` or `CHARGE_DECLINED` (`end_reason` from the cause); run only by the propagation (rule 8 of "Propagation design"). Same transaction (the writer took the agreement lock first, "Lock order"): the `APPLYING` version, if any -> `FAILED` (AV7, recorded `agreement_version.failed`; an open MOT:27 lifted, "Lifting MOT:27"), active version -> `ENDED` (AV8), any non-revoked link revoked `VERSION_CLOSED` (AC-6.9). No `OFFERED` version can exist under an `ACTIVE` agreement (`ck_agreement_version_kind_status`), so AG4 has no withdraw step. |

AG2 never meets another `ACTIVE` agreement of the same customer: authorize refuses while any
other agreement is not `ENDED`/`WITHDRAWN` (AC-3.9), and a MANUAL agreement cannot even be offered
then (D34), so `uq_agreement_one_active_per_customer` cannot raise at activation.

`end_reason` derivation (AG4 and AG3 must always write one, `ck_agreement_end_pair`):

| Payer transition that ends the agreement | `end_reason` |
|---|---|
| S12 after a customer S11 or customer cancel decision | `CUSTOMER_CANCELLED` |
| S12 after a staff S11 (`endAgreement` SCHEDULED, or an S11 a staff member performed on the payer through ACC_8, AC-7.9) | `STAFF_CANCELLED` |
| S12 after S7 -> `CANCEL_SCHEDULED` on a `cancelled` read, or after a scheduled end with no decision of ours (CARD only: a MANUAL payer has no provider side) | `PROVIDER_CANCELLED` |
| S12 chargeback (CARD only) | `CHARGEBACK` |
| Customer direct cancel from `GRACE_PERIOD`/`SUSPENDED` (`authority.as = 'OWNER'`) | `CUSTOMER_CANCELLED` |
| Staff direct cancel through ACC_8 (`authority.as = 'ADMIN'`, `cancel-direct-subscription.service.ts:264`, AC-7.9) | `STAFF_CANCELLED` |
| S52 | `STAFF_CANCELLED` |
| S36 | `REVOKED` |
| None in V1: a provider `cancelled` read on a `SUSPENDED` payer writes nothing (S6 already cancelled that preapproval, `provider-notice-mirror.ts`), so the agreement stays `ACTIVE` until the customer or staff ends it, with their own reason. The value stays in the closed list | `ARREARS` |
| Provider cancel mirror on an `ACTIVE` or `GRACE_PERIOD` payer (CARD only) | `PROVIDER_CANCELLED` |
| S16 after activation (CARD only) | `FIRST_CHARGE_DECLINED` |
| AG3 (withdraw) | `WITHDRAWN` |

S12 reads the payer's latest cancellation decision through
`reconciliationInventoryModel.findCancellationDecision`
(`reconciliation-inventory.model.ts:276-298`). Today it returns only
`{ eventId, transition, decidedAt }` (`CancellationDecision`, `:60-66`), so it must also select
and return `actorType` (`domain_event.actor_type`, `domain_event.dbschema.ts:209`, values
`owner | admin | job | provider | delegate`, `:140`). Mapping: `owner` -> `CUSTOMER_CANCELLED`;
`admin` -> `STAFF_CANCELLED`; no decision, `job` or `provider` -> `PROVIDER_CANCELLED`; `delegate`
(an operator acting as the customer) cannot occur, because the protected agreement writes and
cancels are `actAs: 'DENY'`. S11 records
`actor.type = authority.as === 'OWNER' ? 'owner' : 'admin'`
(`cancel-active-subscription.service.ts:268`), so an S11 performed by staff through ACC_8
(`administrative-actions.ts:84-87`, `BILLING_CANCEL_SUBSCRIPTION`) counts as `STAFF_CANCELLED`.
The other callers of `findCancellationDecision` (`live-preapproval-on-closed-row.ts:190,249`,
`reconciliation-sweep.service.ts:252`, `period-charges-comparison.ts:204`,
`cancellation-crossing-charge.ts:112`) ignore the new field.

**S11 records its decision for every `ACUERDO` payer.** Today it does so only for a card payer
with a provider link (`cancel-active-subscription.service.ts:262-272`), so every scheduled end of a
MANUAL agreement would read as "no decision" and become `PROVIDER_CANCELLED`. For class `ACUERDO`
it calls `recordProviderCancellationDecided` (`S11`) whatever the method. There is a precedent for
a recorded decision with nothing at the provider: S40 on a refused creation
(`cancel-pending-attempt.service.ts:71-73,105-113`). No sweep acts on it: the reconciliation
inventory inner-joins `provider_link` (`reconciliation-inventory.model.ts:167-172`), which a MANUAL
payer never has. The other two staff acts need no such record for a MANUAL payer: S52 and withdraw
write `end_reason` themselves and leave nothing at a provider, so they record no decision.

#### Agreement version

| Id | From | To | Trigger |
|---|---|---|---|
| AV1 | (none) | OFFERED | staff publishes an INITIAL version |
| AV2 | (none) | APPLYING | staff publishes a DECREASE of a CARD agreement |
| AV3 | OFFERED | ACTIVE | its payer activated (AG2) |
| AV4 | APPLYING | ACTIVE | `changeAmount` confirmed by a fresh read (at publish, through `POST .../apply`, through `POST .../abandon` when its read shows the new amount, AC-8.12, or by the stale-`APPLYING` check, AC-8.9). CARD only |
| AV5 | ACTIVE | SUPERSEDED | a DECREASE of the agreement becomes ACTIVE (AV4 or AV9) |
| AV6 | OFFERED | WITHDRAWN | staff withdraws or a newer INITIAL replaces it (never AG4: an `ACTIVE` agreement holds no `OFFERED` version) |
| AV7 | APPLYING | FAILED | (CARD only) the provider definitively refused `changeAmount` at publish (AC-8.13), staff abandons after a fresh read shows the OLD or a third amount (`POST .../abandon`, AC-8.12), or AG4 |
| AV8 | ACTIVE | ENDED | AG4 |
| AV9 | (none) | ACTIVE | staff publishes a DECREASE of a MANUAL agreement: there is no preapproval to change, so it applies in one local transaction |

Timestamps (the single rule): every transition into a closed status (AV5 `SUPERSEDED`, AV6
`WITHDRAWN`, AV7 `FAILED`, AV8 `ENDED`) sets `closed_at = now`, and AV3, AV4 and AV9 set
`activated_at = now`; `ck_agreement_version_closed_at` and `ck_agreement_version_activated_at`
enforce it. AV5 and the AV4 or AV9 of one decrease use the SAME `now`, so the old version's
`[.., closed_at)` and the new one's `[activated_at, ..)` PERIOD windows ("Class gates",
`expected-amount.ts`) are contiguous and a charge or installment after it matches exactly one
version.

Write order: the version partial uniques are not deferrable, so every write that retires one
row and promotes another updates the OLD row first. On a CARD decrease: AV5 (old `ACTIVE` ->
`SUPERSEDED`) then AV4 (new `APPLYING` -> `ACTIVE`), then the payer's
`agreement_version_id`. On a MANUAL decrease: AV5, then AV9 (INSERT of the new version already
`ACTIVE`, with its lines and items), then the payer's `agreement_version_id`. On a replacing
INITIAL: AV6 (old `OFFERED` -> `WITHDRAWN`) then AV1; for MANUAL the old payer and children are
abandoned before the new ones are inserted, or `uq_subscription_commitment_origin` refuses them.
AG4 only closes rows, so its order is free. Any of these guarded writes that affects 0 rows
aborts the whole transaction ("Lock order").

#### Subscription: child transitions

Each is the propagated image of an existing payer transition and keeps that transition's
trigger class for `check-clock-transitions-never-grant`. Renumbered for V1 (no succession
rows).

| Id | Child from | Child to | Payer transition |
|---|---|---|---|
| S42 | PENDING_AUTHORIZATION | ACTIVE | activation (S2, S3 active read, credited-pending; MANUAL: S29, the registered first installment) |
| S43 | PENDING_AUTHORIZATION | ABANDONED | window expiry (S3, both methods), pending cancel (S40 payer variant, incl. withdraw/replace), replaced attempt (S39 payer variant, D32), activation over a closed version (AC-5.5) |
| S44 | PENDING_AUTHORIZATION, ACTIVE | CHARGE_DECLINED | S16 first charge declined, CARD only (origins stay these two: S16 itself leaves only those payer states; a child in another live state is MARKED, and later written to `CHARGE_DECLINED` by the job or the realign act, AC-6.14, a `REALIGNS_CHILDREN` write, not an S44 propagation) |
| S45 | ACTIVE | GRACE_PERIOD | S4 (same grace clock); for MANUAL, every recurring installment opened by the cron |
| S46 | GRACE_PERIOD | ACTIVE | S5; for MANUAL, the registered installment |
| S47 | ACTIVE, GRACE_PERIOD | SUSPENDED | S6 arrears (MANUAL: staff declares the installment unpaid, or the grace clock ends), provider pause arrears, chargeback suspension |
| S48 | SUSPENDED | ACTIVE or CANCEL_SCHEDULED | S7 (`REACTIVATED { target }`; `service_ends_at` copied when the target is `CANCEL_SCHEDULED`); for MANUAL, the late registration, always to `ACTIVE` |
| S49 | ACTIVE | CANCEL_SCHEDULED | S11 (only from `ACTIVE`, `cancel-active-subscription.service.ts:223`), mirror of our cancellation on an active read (same `service_ends_at`) |
| S50 | any live | CANCELLED | S12, S12 chargeback, direct cancel (from `GRACE_PERIOD`/`SUSPENDED`), S36 revoke, S52 immediate end, provider cancel mirrors |
| S51 | CANCEL_SCHEDULED | CANCEL_SCHEDULED (`service_ends_at` moved) | crossing-charge extension (`SERVICE_END_MOVED`) |

A MANUAL agreement adds no transition of its own on `subscription`. A healthy one makes the round
trip `ACTIVE -> GRACE_PERIOD -> ACTIVE` every cycle, payer and children together, with coverage
unchanged.

New payer transitions (agreement-only, added to `04-catalogos.md` and
`transition-tables.json`):

| Id | Payer from | Payer to | Trigger |
|---|---|---|---|
| S52 | ACTIVE, GRACE_PERIOD, SUSPENDED, CANCEL_SCHEDULED | CANCELLED | staff ends an agreement IMMEDIATE (ACC_28): never refused for child drift (drifted live children are forced to `CANCELLED`, AC-6.13), then, for CARD, the write with a recorded cancellation decision and the provider cancel after commit (S40/S36 pattern; `S52` joins `SALVEDAD_4_TRANSITIONS` in `provider-cancellation-decision.ts:23` so `our-cancellation-retry` retries it, and `BEFORE_CANCEL_KIND_BY_TRANSITION` (`our-cancellation-retry.ts:44-78`, typed `Record<ProviderCancellationTransition, ...>`, so it does not compile without it) gains `S52: 'DIRECT_CANCELLATION'`, the kind the first attempt uses); for MANUAL, no decision and no provider call, and the same transaction closes the open installment as `DECLARED_UNPAID`; a charge credited after it hangs on MOT:2 (AC-5.9, crossing bullet of "Class gates"); no refund, no refund source read. Children follow S50. |
| S53 | ACTIVE (amount field only) | ACTIVE | agreement price decrease, CARD only (a MANUAL one is AV9 and mutates nothing at the provider): the amount-mutation decision id for `recordAmountMutationDecided`. Both closed lists gain `'S53'`: the runtime `TRANSITIONS` tuple behind `z.enum(TRANSITIONS)` (`amount-mutation-decision.ts:17,20`) and the input type (`:42`); changing only the type would make the Zod parse reject `S53` at runtime. The decision's `changes` carry `{ field: 'agreement_version_id', new: <APPLYING version id> }`, so the amount retry can tell that its version later became `FAILED` (AC-8.12); the reader that returns it is specified in "Version changes and ending" (M4). Full path: `packages/service-core/src/services/billing/reconciliation/sweep/comparisons/amount-mutation-decision.ts` (its port, `amount-mutation-decisions.port.ts`, and `amount-comparison.ts` sit in the same folder). |

Why S52 and not S36 or direct cancel: direct cancel only leaves `SUSPENDED`/`GRACE_PERIOD`
(`cancel-direct-subscription.service.ts:232`); S36 is the only `ACTIVE -> CANCELLED` today, but
it is action 8 "revocation", principal-only (`revocation-reading.ts:102`), does not leave
`SUSPENDED` (`REVOCATION_ORIGINS`, `:19`) and carries a refund preview and refund source
(`:8`, `:24-30`). The owner decided staff compensates by hand, so reusing S36 would either
refund automatically or need a "no refund" flag inside a revocation; a dedicated, small
agreement transition is clearer and keeps S36 unchanged. S36 itself stays available on the
payer as the REFUNDING revocation (D24, AC-6.16); S52 is the no-refund end.

The payer is never `PAUSED` in V1 (no courtesy, no customer pause, provider pause arrears
goes to `SUSPENDED`), so there are no pause rows. Rows go to `spec-consolidada/04-catalogos.md`
(plus an "Acuerdo comercial" section with AG and AV) and `scripts/guards/transition-tables.json`.

### Propagation design

`propagatePayerTransition` in `.../billing/agreement/propagate-payer-transition.ts`:

```ts
/** A payer transition that children must mirror (closed union). */
export type PayerTransition =
    | { readonly kind: 'ACTIVATED' }
    | { readonly kind: 'ABANDONED' }
    | { readonly kind: 'CHARGE_DECLINED'; readonly scopeLock: AgreementScopeLock }
    /** CARD: S4's clock. MANUAL: `installmentTerm`, 00:00 ART of the 11th when opened on the 1st (D29). */
    | { readonly kind: 'GRACE_ENTERED'; readonly graceStartedAt: Date; readonly graceEndsAt: Date }
    | { readonly kind: 'GRACE_EXITED' }
    | { readonly kind: 'SUSPENDED'; readonly cause: 'ARREARS' | 'CHARGEBACK' }
    | { readonly kind: 'REACTIVATED'; readonly target: 'ACTIVE' | 'CANCEL_SCHEDULED'; readonly serviceEndsAt: Date | null }
    | { readonly kind: 'CANCEL_SCHEDULED'; readonly serviceEndsAt: Date }
    | { readonly kind: 'SERVICE_END_MOVED'; readonly serviceEndsAt: Date }
    | { readonly kind: 'CANCELLED'; readonly cause: AgreementEndReason; readonly scopeLock: AgreementScopeLock };

/**
 * Proof that the transaction holds the agreement-scope lock ("Lock order"). Branded with a
 * module-private unique symbol, so only `lockAgreementScopeForPayer` (payer-first writers) and
 * `lockAgreementScope({ tx, agreementId })` (agreement-first acts) can produce one.
 */
declare const agreementScopeLockBrand: unique symbol; // module-private, never exported
export type AgreementScopeLock = { readonly [agreementScopeLockBrand]: true; readonly agreementId: string };

/**
 * Mirrors a payer transition onto every child inside the payer writer's transaction.
 * Locks children FOR UPDATE in id order, writes guarded UPDATEs, records coverage loss per
 * child vertical for off-transitions, is the ONLY runner of AG4 (rule 8), and returns the
 * verticals whose coverage changed so the caller emits CoverageChangedEvent after commit.
 */
export async function propagatePayerTransition(input: {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
    /** Required: status read under the payer lock BEFORE the caller writes the transition. */
    readonly payerPreviousStatus: SubscriptionStatus;
    readonly transition: PayerTransition;
    readonly now: Date;
    /** MARK for every writer; FORCE only for the terminal staff acts (rule 1, AC-6.13). */
    readonly onMismatch: 'MARK' | 'FORCE';
    /** Required with FORCE; passed by every staff writer. Lifts MOT:25 and MOT:27 and is AG4's
     *  AV7 actor; absent -> SYSTEM_USER_ID (rule 8). */
    readonly actorId?: string;
}): Promise<{
    readonly changedVerticals: readonly Vertical[];
    readonly childIds: readonly string[];
    readonly mismatchedChildIds: readonly string[];
    /** Children written to CANCELLED by FORCE (always empty with MARK). */
    readonly forcedChildIds: readonly string[];
}>;
```

Rules:

1. The payer writer locks the payer (in the global order of "Lock order"), retains its status
   as the required `payerPreviousStatus`, writes it, then calls the propagation in the same `tx`.
   Per child: already in the target state (and, for `CANCEL_SCHEDULED`, `REACTIVATED` to
   `CANCEL_SCHEDULED` and `SERVICE_END_MOVED`, already carrying the target `service_ends_at`)
   -> no-op; in an expected source state (table above) -> guarded UPDATE
   (`WHERE status = <expected>`); anything else -> the child is skipped, its id is returned in
   `mismatchedChildIds`, and the writer opens the mark `HIJA_DE_ACUERDO_DESALINEADA` (MOT:25,
   subject = that child) and a Sentry alert in the same transaction (AC-6.8). A guarded UPDATE
   that affects zero rows (impossible under the `FOR UPDATE` lock, but handled) is the same
   case: the child joins `mismatchedChildIds` and is MARKED; it never throws. The propagation never aborts: an abort after
   an irreversible provider effect (S52 or the withdraw/replace cancel) would leave the
   preapproval cancelled and the payer live with no `end_reason`; on provider-driven writers it
   would make the notice or sweep retry forever; and on the customer's S11 or direct cancel it
   would block a legally mandatory act on internal drift. No act is refused for drift either
   (M3: a refusal had no repair path and blocked the only exits from a stuck agreement).
   Instead, the TERMINAL staff acts (S52, S36 on a payer, withdraw, replace) call the
   propagation with `onMismatch: 'FORCE'`: a drifted child in a live state is written to
   `CANCELLED` in the same transaction (coverage loss for its vertical), and MOT:25 is opened
   (or accumulated) and lifted through S15 (`liftReconciliationMark`,
   `reconciliation/lift-reconciliation-mark.service.ts:71`, which takes a `tx`) with
    `liftedBy` = the staff actor (AC-6.13); a drifted child already terminal is left as is.
   **Terminal FORCE drift detection (coordinator decision, implementation review round 2):**
   before testing the transition's origin set, compare each live child's status with
   `payerPreviousStatus`. A differing status takes the FORCE repair path even when S50's
   "any live" origin set would otherwise accept it. This applies to both `CANCELLED` and
   `ABANDONED`; aligned children follow the normal transition without a new mark. Already-terminal
   children remain untouched, including repeated calls after a completed terminal transition.
   Every other writer MARKs. A non-terminal drift is repaired by the realign act (AC-6.12).
   Payer and children commit together.

   | Writer | Drift handling |
   |---|---|
   | S52, S36 on the payer, withdraw, replace (staff, terminal) | FORCE (live drifted child -> `CANCELLED`, mark opened and lifted) |
   | Customer S11 and direct cancel; staff S11 and direct cancel through ACC_8 (AC-7.9) | MARK |
   | Notices, sweeps, crons (S2, S3, S4-S7, S12, S16, mirrors, crossing charge); staff's manual acts (register, late, declare unpaid) and the two manual crons | MARK |
   | Realign act (AC-6.12) | writes every drifted child to `mapPayerStatus(payer)`, lifts its MOT:25 |

   `onMismatch` becomes `'MARK' | 'FORCE'` in the signature above (`FORCE` accepted only with
   a `CANCELLED` or `ABANDONED` transition; any other combination is a programming error the
   unit tests pin).
2. `recordCoverageLossIfUncovered` (`coverage/coverage-loss.ts:34-69`) runs once per child
   vertical that loses a source, never for the payer, with the same rule the common subscription
   writers use. The child's **previous** status must have had coverage — every live status except
   `PENDING_AUTHORIZATION`, `SUSPENDED` included — and its written status must no longer emit it.
   A pending child never had coverage: first-charge rejection, pending cancellation and
   abandonment record no loss or changed vertical. A suspended child becoming terminal records
   the loss, advancing its clock through the `GREATEST` upsert (no duplicate row). FORCE follows
   the same child-local rule, even when the payer itself was pending or suspended. Grace
   entry/exit keep coverage; activation, reactivation, suspension, terminal source loss and
   service-end changes return the affected verticals only when an old or new source exists.
   Existing call sites that pass `subscription.vertical ?? ''`
   use a shared `recordCoverageLossForRow` that skips `ACUERDO`.
3. Post-commit: one `CoverageChangedEvent` per changed vertical through `coverageNotices`;
   the daily `listing-coverage-reconciler` catches any lost event. The existing single-row emitters
   (`emitRemoved`, `emitAddedAfterCommit`, `emitArrearsSuspensionCoverageChanged` and the inline one
   in `decline-first-charge.service.ts:254-274`), which log an ERROR on a NULL vertical, are not
   called for `ACUERDO`; the caller emits the propagation's changed verticals instead.
4. The mapping is an exhaustive `switch` (`never` default), unit tested against S42-S51
   (S52 maps to `CANCELLED`, S50).
5. **Selectors never pick a child.** Every class-filtered selector is listed in the
   `selectors` inventory of `check-agreement-propagation-coverage` with a decision (closed
   list after the sites). Required decisions:
   - `end-scheduled-services.service.ts:91-104`: admit `ACUERDO`, exclude children.
   - `send-grace-reminders.service.ts:52` + `grace-reminder-notice.ts:81-87`: admit payer
     (one email listing the verticals), exclude children with an explicit
     `payment_method <> 'AGREEMENT'`: both filter by class only today, so every child would get its
     own reminder. `send-renewal-notices.service.ts:95-97` already leaves children out by method.
   - `declined-signup-notices.ts:255` (`readOwnPrincipalCandidates`, which feeds the retry and
     expired notices and `countOverdueForUser`, `:185-194`): exclude children, or a declined
     agreement shows one notice per vertical; its inner joins on `planVersions` and `plans`
     (`:253-254`) drop the payer, so add a branch for `ACUERDO` labelled with the trade name.
   - `subscription.model.ts:193` (`countGracePeriodForUser`, no class filter): counts the payer and
     every child today; exclude `AGREEMENT` and MANUAL payers, whose installment has its own source, so
     one agreement is one pending item (D42).
   - `subscription.model.ts:319-335` (`findExpiredAuthorizationWindows`, PRINCIPAL +
     PENDING + window `<= now`): admit `ACUERDO`, exclude `AGREEMENT`; children also carry a
     NULL window (CHECK above). A MANUAL payer reaches it with the `PLAZO:10.manualDays` window.
   - `credited-pending.reads.ts:24-44` (inner join `provider_link`, `class = 'PRINCIPAL'`,
     `<> MANUAL`, `exists(payment SUCCEEDED)`): admit `ACUERDO`; the method filter and the join
     keep it CARD only.
   - `apply-due-scheduled-changes.service.ts:141,165,204`, `apply-scheduled-change.service.ts:67,89,116`,
     `addon-orphanhood.ts:208`, `complement-selection.ts:77,120,164,208`, `pause-quota.ts:31`,
     `plan-migration-launch.service.ts:128`, `plan-migration-s37-guards.ts:70`,
     `scheduled-downgrade-addon-notice.ts:48`, `access-ending-notice.ts:181` (admits the
     payer: one "access ending" mail for the agreement, AC-6.6, never one per vertical),
     `coverage/courtesy-sources.ts:74`, `promo/promo-ending-notice.ts:86`,
     `promo/send-promo-ending-notices.service.ts:50`: exclude children.
   - `plan-publication.anchored-customers.ts:21`, `stats-plan-summary.ts:74`: count children;
     exclude payer.
   - `addon/listing-addon-end-schedule.ts:164`, `addon/cancel-packs-on-trial-lapse.service.ts:223`,
     `addon/trial-lapse-pack-candidates.ts:133`, `coverage/retention-stopped.ts:88`: a child counts
     as its vertical's principal (`PER_USER_VERTICAL_READ`).
   - `promo/carriable-redemptions.ts:113`, `promo/checkout-promo-code.ts:82`: join
     `promo_redemption`, which no agreement row has; unreachable, inventoried.
   - `late-payment-conditions.ts:126,157` (`hasOtherLivePrincipal`): already returns `false`
     for a NULL vertical (`:148`), so the payer is excluded with no change; children count as
     live principals of their vertical (`PER_USER_VERTICAL_READ`).
   - `reconciliation-zero-call.model.ts:183`: unreachable for the payer because the query
     filters `isNotNull(subscriptions.vertical)` at `:128`; no change, inventoried
     `EXCLUDES_PAYER_BY_VERTICAL`.
   - `reconciliation-inventory.model.ts:172` (`inArray` PRINCIPAL/COMPLEMENTO, inner join
     `provider_link`): admit `ACUERDO`; children never appear (no link).
   - `subscription.model.ts:507-522` (`findDeclinedWithProviderLinks`, used by
     `closeDeclinedAttempts`): `ADMITS_PAYER` and `EXCLUDES_CHILDREN`, with the widened query of
     "Authorization flow" step 2b (AC-6.10, AC-6.15).
   - `subscription.model.ts:496` (`abandonReplacedPendingAuthorization`, S39/S40): today
     `class = 'PRINCIPAL'`; the payer variant `abandonPendingAgreementPayer` writes the
     `ACUERDO` row and propagates S43; a child is never abandoned alone.
   - `subscription.model.ts:556` (`findLiveCommitment`): returns the AGREEMENT child as the
     live commitment; S1 refuses it with `VERTICAL_IN_AGREEMENT` before anything else (see
     refusals).
   - `tourist-vip.model.ts:71` and the raw SQL `title.class = 'PRINCIPAL'` at `:119` (non-tourist
     PRINCIPALs that may inherit VIP): count children (an agreement line may inherit VIP). `:98`,
     `:115`, `:140` (cancellable tourist PRINCIPALs):
     exclude children. `apps/api/src/routes/billing-subscription/tourist-vip-inheritance.ts:89`
     (`eq(subscriptions.class, 'PRINCIPAL')` in the suspended non-tourist query; the
     same-named file under `packages/verticals` is shorter and is not this site): `PER_USER_VERTICAL_READ`, children count.
   - **Manual selectors.** `manual-payment.model.ts:27` (`findManualGracesDue`) and `:88`
     (`findDueManualSubscriptions`): `ADMITS_PAYER`; a child is `AGREEMENT`, never `MANUAL`.
     `read-own-manual-installments.ts:61` does not change: its inner joins on the plan drop the
     payer, whose installment is shown in the "Agreed plan" card instead; inventoried.
   - `reconciliation-pause-gift.model.ts:45` (customer pauses), `end-due-pauses.service.ts:36`
     (`PAUSED`): unreachable, no agreement row is ever paused in V1; inventoried.
   - `decline-first-charge.service.ts:225`, `succession-closer.service.ts:76`,
     `reevaluate-succession-predecessors.service.ts:51`, `successor-cut-writes.ts:97`,
     `process-provider-notice.service.ts:453`, `access-ending-notice.ts:161` (its successor
     subquery), `succession-replace-unapplied.ts:50`, `paying-predecessor-successor.ts:39,60`,
     `reconciliation/sweep/successor-grace-check.ts:46`,
     `reissue-deferred-courtesy.service.ts:86`: succession selectors keyed on `succeeds_id`;
     unreachable for agreements (children and payer carry `succeeds_id` NULL by CHECK), so no
     change; `reevaluate-succession-predecessors.service.ts:51` also joins on a predecessor,
     which an agreement row never has.
   - `complement-s11-rule.ts:121,151`, `complement-pause-s32.ts:75`,
     `complement-resume-s33.ts:81`: add-on rules; the payer is skipped at the call sites (see
     class gates) and children hold no add-on (D20); S32/S33 already return `null` for a
     non-PRINCIPAL; inventoried. One read changes: the service end that S11 gives a `USER` add-on
     (the anchors query of `cancelComplementsByS11Rule`) leaves agreement children out, because a
     private plan never extends the customer's own add-on (D20 P7b).
   - `grant-fan-out-check.ts:141`: a PRINCIPAL source with a grant diverges; children never
     hold a permanent grant (D8), the payer has no vertical; inventoried. Unchanged on purpose: its
     query (`reconciliation-zero-call.model.ts:108-162`) selects a live child under a live grant
     anchor of its vertical, so MOT:10 `FAN_OUT_DE_GRANT_INCOMPLETO` is the safety net for a D8
     race (AC-9.4); the consistency job adds no check for it.
   - `mirror-our-cancellation-on-active.ts:188`: already calls the S11 rule only for
     `PRINCIPAL`, so the payer passes; it must admit `ACUERDO` at its own class gate and
     propagate `CANCEL_SCHEDULED`.
   - `after-activation-commit.ts:55`: PRINCIPAL with vertical only; the payer goes through
     `afterAgreementActivated` instead (funnel).
   - `credit-payment.service.ts:403` (charge fact for PRINCIPAL): admit `ACUERDO` and emit the
     payer's `CHARGE_CREDITED` with class `ACUERDO`, no vertical, the version's cycle, no
     `planVersionId`, and `agreementVerticals`/`lineCount` (D23); children never reach it
     (payments hang from the payer).
   - `plan-migration-cohort.ts:79`, `plan-migration-options.service.ts:40`,
     `plan-migration-upcoming-notice.ts:93`: exclude children (PRIVATE versions never migrate,
     and the cohort's inner join on `billing_option` already drops children).
   - `revocation-reading.ts:102`: S36 admits `ACUERDO` (revocation of the payer) and refuses a
     child (`AGREEMENT_CHILD_ACT_ON_PAYER`).
   - `cancel-pending-attempt.service.ts:62-64` (through `resolvePendingAttemptCancellability`,
     `resolve-live-commitment.ts:336`) and `:123`: payer variant plus child refusal (see
     refusals). A pending MANUAL payer has no creation key, so the customer's cancel answers
     `PREVIOUS_ATTEMPT_IN_PROGRESS` today (`:338-339`) and stays refused: it lapses, or staff
     withdraws it.
   - `resume-subscription.service.ts:114,162`, `cancel-paused-subscription.service.ts:76`,
     `forfeit-courtesy-pause.service.ts:88,118`: need a paused row; unreachable, inventoried.
   - `grant/permanent-grant-resume.ts:167`: rows of a committed S13, which refuses an agreement
     vertical; inventoried.
   - **Referral gates** (decisions and behaviour in "Referrals (D33)"):
     `referral-qualification.service.ts:120`, `credit-payment.service.ts:138-139`
     (`firstPayment`), `referral-sweep-work.ts:77` (raw SQL), `referral-reward-store.ts:365,385`,
     `referral-void.service.ts:163`: admit the payer. `referral-reward-store.ts:191` (courtesy
     candidates) and `models/referral/referral-eligibility.reads.ts:69,118` (what counts as a
     title): exclude children. `referee-discount.service.ts:133-134`: an agreement customer gets no
     discount, whatever the method.
   - **Integration translators** (behaviour in "CRM feed (D41)"):
     `packages/service-core/src/services/integration/translators/`
     `translate-subscription-fact.ts:52,66,236`, `billing-values.ts:50-56,145-151`,
     `translate-covered-period-fact.ts:137,150`, `billing-credit.ts:195-213` (throws
     `PAYMENT_WITHOUT_OWNER` without a subject): admit the payer, skip children;
     `translate-catalog-facts.ts`: skip PRIVATE versions.
   - `service-end-s12-chargeback.ts:180`: payer branch, CARD only (see "Cancellation and service end").
   Decisions: `EXCLUDES_CHILDREN`, `ADMITS_PAYER`, `PER_USER_VERTICAL_READ`,
   `EXCLUDES_PAYER_BY_VERTICAL`, `UNREACHABLE_IN_V1` (with the reason). The guard matches
   `eq(subscriptions.class, ...)`, `inArray(subscriptions.class, ...)` and JS gates
   `class === / !== 'PRINCIPAL'`. Blind spot (header): a class compared through a variable or
   helper.
6. **Non-status fields.** `cancellation-crossing-charge.ts:140-170` computes the extension
   only for PRINCIPAL/COMPLEMENTO (`ACUERDO` falls to `OUT_OF_SCOPE`, `:127,130`) and
   `writeCrossingExtensionOnPrincipal` (`:297-315`) updates only PRINCIPAL. Both admit
   `ACUERDO` (CARD only: nothing is charged by itself on a MANUAL payer; terms from the version) and propagate `SERVICE_END_MOVED`.
7. The consistency job (`billing-agreement-consistency-check`, below) uses its own selector
   (`agreement-sweep.reads.ts`: live payers joined to children, live children whose payer is
   terminal (AC-6.14), plus `APPLYING` versions); the
   reconciliation inventory never sees children. It has no separate retry: "retry" means the
   next hourly run, which re-evaluates every open condition; a still-open mark accumulates
   (S14 `ACCUMULATED`) instead of duplicating.
8. **AG4 has one owner (fifth review minor 5).** AG4 runs only inside `propagatePayerTransition`,
   which every payer writer calls exactly once; no writer (S12, S16, direct cancel, S36, S52, the
   mirrors) runs AG4 itself. It runs when the transition is `CANCELLED` (`end_reason` = its
   `cause`) or `CHARGE_DECLINED` (`FIRST_CHARGE_DECLINED`) AND, under the agreement lock the
   writer already took ("Lock order"), `agreement.status = 'ACTIVE'` and the payer's
   `agreement_version_id` is that agreement's `ACTIVE` version. So `ABANDONED` (incl. the AC-5.5
   guard) never runs it, and S16 from `PENDING_AUTHORIZATION` does not either (the agreement is
   still `OFFERED`, AC-5.3). Its steps are the AG4 row of the agreement state machine.
   **The lock is a compile-time requirement (seventh review minor 2).** The two transitions that
   may run AG4, `CANCELLED` and `CHARGE_DECLINED`, carry a `scopeLock: AgreementScopeLock`
   (signature above), so a payer writer that never called `lockAgreementScopeForPayer` (or, for
   the agreement-first acts, `lockAgreementScope`) has no value to pass and does not compile. The
   propagation asserts `scopeLock.agreementId` equals the payer's agreement (a mismatch is a
   programming error, thrown before any write).

#### `mapPayerStatus` and the realign act (M3)

`mapPayerStatus(payer)` in `propagate-payer-transition.ts` is a pure, exhaustive function over
`SUBSCRIPTION_STATUSES` (`subscription.dbschema.ts:22-32`; `never` default) returning the
child's expected status and the child columns that must equal the payer's. It is the single
definition used by the consistency job (AC-6.4), the realign act (AC-6.12) and the unit tests
of the S42-S51 mapping.

| Payer status | Child status | `service_ends_at` | `grace_started_at` / `grace_ends_at` |
|---|---|---|---|
| `PENDING_AUTHORIZATION` | `PENDING_AUTHORIZATION` | not compared | not compared |
| `ACTIVE` | `ACTIVE` | not compared | not compared |
| `GRACE_PERIOD` | `GRACE_PERIOD` | not compared | equal to the payer's (S45) |
| `SUSPENDED` | `SUSPENDED` | not compared | not compared |
| `CANCEL_SCHEDULED` | `CANCEL_SCHEDULED` | equal to the payer's (S48, S49 and S51 all copy it; after a crossing-charge extension the payer's moved value is the expected one) | not compared |
| `CANCELLED` | `CANCELLED` | not compared (terminal) | not compared |
| `ABANDONED` | `ABANDONED` | not compared | not compared |
| `CHARGE_DECLINED` | `CHARGE_DECLINED` | not compared | not compared |
| `PAUSED` | unreachable in V1 (no agreement pause, D15, D19): the job opens MOT:25 on every child and the realign act refuses with 409 `AGREEMENT_PAYER_STATE_UNSUPPORTED` | | |

A child "disagrees" when its status differs, or when a compared column differs (so a missed
S51 is caught). "Not compared" columns are left to the transition that writes them (S5 clears
the grace pair, `exit-grace.service.ts:91-92`); the realign act copies the payer's value for
every compared column and, on a status change, writes the same columns the propagated
transition would (for example `ACTIVE` from `GRACE_PERIOD` clears the grace pair).

**Terminal payer (M5).** Under a terminal payer (`CANCELLED`, `ABANDONED`, `CHARGE_DECLINED`)
ANY terminal child status agrees (AC-6.13 forces `CANCELLED` under an `ABANDONED` payer and
leaves already-terminal children as they are), and only a LIVE child disagrees. Its target is
`terminalTargetFor(payer, child)`: the payer's status, except a child that is not
`PENDING_AUTHORIZATION` under an `ABANDONED` payer goes to `CANCELLED` (`ABANDONED` only ever
follows `PENDING_AUTHORIZATION`, the AC-6.13 rule). This write is a `REALIGNS_CHILDREN` write
(job or realign act), not a propagated transition, so S44 and S50 keep their origin lists.

**Realign act** (`realignAgreementChildren({ agreementId, actor })` in
`agreement-consistency-check.ts`; `POST /api/v1/admin/billing/agreements/:id/realign-children`,
`BILLING_MANAGE_AGREEMENTS`, an `ACC_28` sub-act, audited). The payer is resolved over EVERY
version of the agreement (M5): the live payer of any of its versions (at most one exists, since
a new payer is inserted only after the previous one is no longer live), else the most recent
payer of any version, ordered by `subscription.created_at DESC, id DESC`; none -> 409
`AGREEMENT_NO_PAYER` (the agreement never had a payer). So an `ENDED` agreement resolves its
terminal payer and its stuck live children are repairable. In ONE transaction, locked in the
global order ("Lock order": customer `users` row, agreement, payer, then children `FOR UPDATE` in
id order): each disagreeing child is written to `mapPayerStatus(payer)` (or `terminalTargetFor`, above) with a
guarded UPDATE on its read status; a child that loses coverage gets
`recordCoverageLossIfUncovered` for its vertical; its open MOT:25 (if any) is lifted through
S15 with `liftedBy` = the actor. After commit, one `CoverageChangedEvent` per changed vertical;
no billing fact (children emit none, D23). It never calls the provider and never writes the
payer. It is a writer in the `check-agreement-propagation-coverage` inventory (decision
`REALIGNS_CHILDREN`).

#### Agreement consistency check job (M2)

`agreement-consistency-check.ts` (service-core) holds the logic; the runner is a new cron job.

- **Name** `billing-agreement-consistency-check`: billing jobs carry the `billing-` or
  `subscription-` prefix in `apps/api/src/cron/schedules.manifest.ts` (for example
  `billing-reconciliation-sweep`, `billing-creations-sweep`), kebab-case, and the job file is
  named after it (`apps/api/src/cron/jobs/billing-agreement-consistency-check.job.ts`).
- **Schedule** `38 * * * *` (hourly). Once it calls the provider (the stale-`APPLYING` read,
  check (c), Phase 4) the MP stagger guard (`apps/api/src/cron/mp-cron-stagger.ts:18-39`, run by
  `apps/api/test/cron/mp-cron-stagger.guard.test.ts`) requires `exclusive: true` and a minute
  no other MP-calling job owns; minute 38 is free (the MP callers use 1, 4, 6, 7, 9, 10, 11,
  12, 14, 16, 19, 21, 22, 23, 24, 26, 27, 28, 29, 31, 33, 34, 36, 37, 39, 41, 42, 43
  (`referral-qualification-sweep`), 44, 46, 47, 49, 51, 52, 54, 56, 57, 59; 0 is reserved). The
  guard also refuses `exclusive: true` on a job
  it does not detect as MP-calling (`findMpCronViolations`, `mp-cron-stagger.ts:27-28`; detection
  = the job file imports `utils/payment-provider` or calls `getPaymentProvider(`, guard test
  `:44-49`), so the flag follows the provider call:
  - **Phase 2** (checks (a), (b), (d), no provider): the job is registered WITHOUT `exclusive`,
    and minute 38 is reserved by an entry in the guard test's `PENDING_MP_CRON_SCHEDULES`
    (`:27`, empty today). That entry uses a placeholder name, `billing-agreement-consistency-check-provider`
    with schedule `38 * * * *`: a pending entry whose name is a registered job is dropped
    (`mp-cron-stagger.ts:32`; guard test `:88-90`), so the job's own name would reserve nothing.
  - **Phase 4** (check (c) added): the job file calls `getPaymentProvider()` for check (c)'s
    read (so source scanning detects it; no `MP_CALLING_JOBS_INDIRECT` entry, guard test `:16`),
    gains `exclusive: true`, and the placeholder pending entry is removed in the same PR.
- **Manifest entry** (`CronScheduleEntry`, `schedules.manifest.ts:29-45`): `{ name:
  'billing-agreement-consistency-check', displayName: 'Control de consistencia de acuerdos',
  category: 'billing', schedule: '38 * * * *', description: 'Compare agreement children with
  their payer, promote or mark stale APPLYING versions, and mark add-ons on agreement
  verticals (HOS-2211).' }`, plus the handler in `apps/api/src/cron/registry.ts`
  (`test/cron/schedules-manifest.test.ts` keeps both in sync).
- **Lock**: from Phase 4, `exclusive: true`, the pattern of `billing-creations-sweep.job.ts:13`;
  the runner takes the cron session lock only for an exclusive job (`if (job.exclusive)`,
  `withCronLock`, `apps/api/src/cron/run-cron-job.ts:111-118`), so an overlapping tick is
  skipped. In Phase 2 (non-exclusive) two overlapping runs are harmless: the row locks below
  serialize them and a repeated mark accumulates. Inside a run, each payer is processed in its own transaction
  that takes the locks in the global order ("Lock order": agreement and versions first when it
  writes a version, check (c), or forces a child, check (d); otherwise payer then children
  `FOR UPDATE` in id order), so the job never races a payer writer. Check (c) reads the provider
  BEFORE that transaction and re-validates in it (provider-call rule of "Lock order", AC-8.18);
  on a mismatch it skips the payer this run.
- **Per run**: (a) child row versus `mapPayerStatus(payer)` for a LIVE payer -> MOT:25 per
  mismatched child (no write to the child; staff repairs with the realign act, AC-6.12); (d) a
  live child of a TERMINAL payer -> forced to `terminalTargetFor` with MOT:25 opened and lifted
  by `SYSTEM_USER_ID` and coverage loss (AC-6.14; the only child write the job makes, because no
  later payer transition will ever move that child); (b) live
  `VERTICAL_SUBSCRIPTION`/`LISTING` add-on on a child vertical -> MOT:28; (c) `APPLYING` (CARD only) older
  than `applyingStaleHours` -> AC-8.9 (promote or MOT:27); (e) a customer with a live
  `AGREEMENT` child in vertical `tourist` AND a live non-agreement `PRINCIPAL` whose plan version
  `inherits_tourist_vip` -> MOT:29 on that `PRINCIPAL` (AC-6.18; read-only, no write to either
  row); (a), (b), (d) and (e) ship in Phase 2,
  (c) in Phase 4 with the decrease.
  `dryRun` writes nothing and calls no provider, like the other billing jobs.
- **Budget**: `timeoutMs: 120_000` (tens of agreements, at most 5 children each).
- Listed with the other billing crons in the root `CLAUDE.md` "Crons" block (Phase 7).

#### Activation funnel (keep and fix 1)

Four sites activate a pending row today:

- the notice path, `notice/complement-authorized.ts:30-42` (`activateAuthorizedPending`,
  throws for any class but PRINCIPAL/COMPLEMENTO);
- the by-id read path, `subscription/activate-subscription.service.ts:42`;
- `activatePendingRow` in `expire-authorization-windows.service.ts:76-97`, called from S3 on an
  `active` read (`:274-292`) and from `activateCreditedPendingAuthorizations` (`:105-145`).
  It calls `activatePendingWithSignupNotice` + `afterSubscriptionActivated`;
- the manual registration, `register-manual-payment.service.ts:269-280` (S29): it calls
  `activatePendingAuthorization` and `enqueueSignupConfirmedNotice` itself, inside its own
  transaction, and `ports.afterActivation` after commit (`:302-304`).

The first three call ONE funnel, `activatePending({ subscriptionId, now }, ports)` in
`subscription/activate-pending-funnel.ts`, which reads the class and dispatches: `ACUERDO` ->
`activateAgreementPayer`; `PRINCIPAL`/`COMPLEMENTO` -> today's code. A child is never
activated directly (refused). The fourth keeps today's code for a `PRINCIPAL` and, for a payer,
calls `activateAgreementPayer` directly with its own `tx`: the registered payment and the
activation commit together (D28), and no other act activates a MANUAL agreement. The rule
`activation-after-commit` (`scripts/package-scanners/rules-billing.ts:103`,
`check:package-scanners`) is extended so every activation site must go through the funnel or
`activateAgreementPayer`, and `afterAgreementActivated` is a registered after-commit.

`activateAgreementPayer` takes an optional `tx` (without one it opens its own) and RETURNS its
after-commit work instead of running it, so the caller runs it once its transaction commits.
**On the MANUAL path** the registration has already taken the locks (agreement, versions, payer,
installment; "Lock order"), checked that the payer is `PENDING_AUTHORIZATION` with its first
installment, and marked the installment. A version or agreement that is not `OFFERED` answers 409
and rolls the whole registration back; the closed-version branch below is for a provider that
already authorized, which cannot happen here. The rest is the same: S42, AV3, AG2, link
revocation, `billing.agreement-confirmed`; no `signup-confirmed` mail and no
`billing.agreement-link-used`.

For a CARD payer (one tx): lock agreement, version, payer, children, links ("Lock
order"; the funnel reads the class WITHOUT a lock before dispatching, so no activation site
holds the payer lock when it starts). **Pending check first (fifth review B1, AC-5.7).** The
three CARD sites read unlocked and rely on a guarded write to lose a race (`activatePendingRow`
returns `skipped` on `if (!wrote)`, `expire-authorization-windows.service.ts:94`; the notice
loop's `if (!changed) continue`, `process-provider-notice.service.ts:378`; the by-id read checks
the status before its provider read, `activate-subscription.service.ts:66`), so a second caller
can arrive after the first committed. Immediately after taking the locks, if the payer is not
`PENDING_AUTHORIZATION`, return the resolved no-op `{ activated: false, terminal: true }`: no
write, no provider call, no mark, no email, no after-commit. Only then is the closed-version
guard evaluated, and everything after it (the payer's guarded UPDATE `WHERE status =
'PENDING_AUTHORIZATION'`, AV3, AG2, the propagation, the link revocation, the emails, the facts)
runs only when that UPDATE wrote the row; zero rows (impossible under the lock, handled) is the
same no-op. **Closed-version guard
(AC-5.5):** if the version is not `OFFERED` or the agreement is not `OFFERED`, do not
activate. Same structure as S40: in the funnel's transaction move the payer and children to
`ABANDONED` (S40 payer variant, S43), record `recordProviderCancellationDecided`, and open
`ACTIVACION_SOBRE_VERSION_CERRADA` (MOT:26, subject = the payer, each credited payment hung)
with a Sentry alert; after commit cancel the
preapproval (`ATTEMPT_CANCELLED`). Return `{ activated: false, terminal: true }`. The row is no
longer `PENDING_AUTHORIZATION` whatever the cancel's outcome, so the S3 and credited-pending
sweeps stop selecting it (`expire-authorization-windows.service.ts:105-145,274-292`); a
cancel that fails is retried by `our-cancellation-retry`, and a live preapproval on the closed
row is H-7's case (a) (`live-preapproval-on-closed-row.ts:158-175`: a recorded decision ->
`retryOurCancellation`). On the notice path, today `if (!changed) continue`
(`process-provider-notice.service.ts:378`) would retry three times and answer `ERROR`, and the
provider would resend forever; a `terminal` result sets `resolved = true` and `break`s, so
the notice is acked. Otherwise: `activatePendingAuthorization` on the payer; propagate `ACTIVATED`
(S42); version AV3; agreement AG2; revoke every non-revoked link of the version (open ->
`VERSION_CLOSED`, consumed -> `ACTIVATED`, AC-4.15); enqueue
`agreement-confirmed`, and `agreement-link-used` only when the version has a consumed
`agreement_link` whose `consumed_subscription_id` is the activated payer (AC-4.8, D22;
dedupe key = version id; a payer reached only through My account does not trigger it, a
LINK-driven replacement does, per the "Which payer a link records" rule). Post-commit
`afterAgreementActivated`: coverage events per child vertical and the payer's single
`SUBSCRIPTION_ACTIVATED` fact (class `ACUERDO`, no vertical, `agreementVerticals` and
`lineCount` from the version's lines) (D23). No fact is emitted for any child: the
`ACTIVATED` propagation's post-commit emits none, and `after-activation-commit.ts` (the
PRINCIPAL path) never sees a child or the payer (AC-11.5). Then `cancelInheritedTouristVips` (never cancels an
AGREEMENT child; with AC-1.7 and AC-1.9 there is no live tourist PRINCIPAL to cancel).

The redundant add-ons mail (`billing.redundant-addons-notice`, HOS-3205) is not sent because of an
activation in V1, and nothing has to change for that: its coverage listener
(`apps/api/src/utils/redundant-addons/coverage-listener.ts`) runs, but it mails only packs explained by
a recent plan change, read through `succeeds_id` (`redundant-addons.ports.ts`), and a child has none
(AC-3.2). A redundant pack stays visible in the add-ons panel.

#### First charge and first credit

- Decline: `record-charge-fact.service.ts:328-348` calls `enterGraceOnRejectedCharge`, then
  `declineFirstCharge` on `NO_CREDITED_PAYMENT`. `decline-first-charge.service.ts:100` gates on
  `class !== 'PRINCIPAL'`: admit `ACUERDO` (PENDING or ACTIVE, no credited payment) and
  propagate `CHARGE_DECLINED` (S44). Coverage loss per child vertical only when the source
  was `ACTIVE` (same rule as `:242`). `enter-grace.service.ts:88` admits `ACUERDO` (its
  credited-payment guard at `:95-99` is unchanged, so a payer without a credit is not graced).
- Credit: `credit-payment.service.ts:138-144` (`firstPayment`, PRINCIPAL/COMPLEMENTO only),
  `:379-392` (coverage event PRINCIPAL with a vertical) and `record-charge-fact.service.ts:358-365`
  (`isFirstCharge`) gain an `ACUERDO` branch: on the first credit of a LIVE payer emit one
  `CoverageChangedEvent` per child vertical (none for a terminal payer, AC-5.9)
  (`trial-conversion.ts:28` converts only a `charged === true` source); none for the payer.
- After every CARD credit, `advanceCardNextChargeAt` (`payment/card-next-charge-advance.ts:40,85`)
  admits `ACUERDO` with the cycle of its version; otherwise `next_charge_at` would wait for the
  nightly sweep.
- MANUAL: the first installment is credited in the same commit that activates, so the one event
  per child vertical of `afterAgreementActivated` already finds a `charged` source. Nothing is
  declined: an unpaid first installment expires with the window (S3, S43).
- Receipts: `readPlanAt` (`payment/receipt-snapshot.ts:100`) returns `null` for a
  non-PRINCIPAL, so both snapshots (card and manual) gain an `ACUERDO` branch: trade name, lines,
  cycle, and the version amount through `agreementAmountAt`.

#### Cancellation and service end (keep and fix 3, 4)

- `readS11ServiceEndFacts` (`s11-service-end.ts:98`) throws
  `S11_ANCHORED_BILLING_OPTION_MISSING` without `planVersionId` and `billingOptionId`
  (`:113-119`). Callers: `cancel-active-subscription.service.ts:232`,
  `cancel-paused-subscription-support.ts:239`, `cancellation-preview.ts:100` (and `:124` through
  `resolvePausedCancellationEnd`), `cancellation-crossing-charge.ts:141`. Add an `ACUERDO`
  branch at the top: `readAgreementServiceEndFacts` reads the active version
  (method, `everyMonths` from the cycle, amount) and the payer's latest credited covered period,
  from a card charge or a registered installment; the end is the paid period end (no courtesy in
  V1). `computeS11ServiceEnd` (`:46`) computes that end with `billingPeriodEnd` today; for
  `ACUERDO` it uses `agreementPeriodEnd` (next bullet).
  The paused-cancel path refuses `ACUERDO` (unreachable in V1; tested).
- **Period end of a payer.** No table stores a period end; each reader computes it from
  `period_start`. For an `ACUERDO` row every reader uses `agreementPeriodEnd({ paymentMethod,
  cycleMonths, periodStart })` (new, `manual-agreement-calendar.ts`): `billingPeriodEnd` for CARD,
  the calendar for MANUAL (D29). `billingPeriodEnd` would be wrong for MANUAL: a first payment
  registered on Mar 20 covers until May 1, not until Apr 20. Sites that must branch:
  `s11-service-end.ts:49`, `receipt-snapshot.ts:151`, `translate-covered-period-fact.ts:137`,
  `register-manual-payment.service.ts:165` and the late registration
  (`manual-payment-reimputation.ts:23,31`). The full table is in "Manual payment (D27-D30,
  D34-D37)".
- **Re-dated periods.** Registering the first installment writes its `period_start` = the
  registration instant (the value set at the offer was only the offer's), and so does a late
  payment while `SUSPENDED`, with the late registration day in the same entry rule
  (interpretation, told to the owner). `markRegistered` (`manual-payment.model.ts:267`) gains an
  optional `periodStart`, as `markRegisteredFromDeclaredUnpaid` (`:294-320`) already has.
- `service-end-s12.ts`: `lockDueRow` returns `NOT_APPLICABLE` when `row.class !== expectedClass`
  (`:158`), and the principal path passes `expectedClass: 'PRINCIPAL'` (`:202-203`) and throws on
  a NULL vertical (`:204-206`). Add `serviceEndS12ForPayer` with `expectedClass: 'ACUERDO'`:
  cancels the payer, skips the vertical-level coverage loss, propagates `CANCELLED`
  (`CUSTOMER_CANCELLED` / `STAFF_CANCELLED` from the cancellation record), which runs AG4
  (propagation rule 8). Same for
  `service-end-s12-chargeback.ts` (`CHARGEBACK`). `end-scheduled-services` dispatches by class.
- S7, CARD (`reactivate-suspended.service.ts:199`): the destination switch (`:210-218`) can pick
  `CANCEL_SCHEDULED` on a `cancelled` read and computes `service_ends_at` (`:296-327`). Admit
  `ACUERDO` and propagate `REACTIVATED { target, serviceEndsAt }` (S48).
  The MANUAL return is `register-late-manual-payment.service.ts:357-369` (writers table).
- **Add-on S11 rule (blocker).** `cancelComplementsByS11Rule` throws unless the row is a
  `CANCEL_SCHEDULED` PRINCIPAL with user and vertical (`complement-s11-rule.ts:119-128`). It is
  called from S11 (`cancel-active-subscription.service.ts:253`, inside the cancellation
  transaction, so the throw would roll back the legally mandatory customer cancel) and from S7
  toward `CANCEL_SCHEDULED` (`reactivate-suspended.service.ts:338-346`). Both call sites skip
  it when `class = 'ACUERDO'` (V1 children hold no add-on, D20, and the payer has no vertical);
  `decided` is then `[]`. `mirror-our-cancellation-on-active.ts:188` already gates on
  `PRINCIPAL`. `selectComplementTargets` throws for a non-PRINCIPAL
  (`complement-selection.ts:73-80`); its only cancellation caller,
  `cancellation-preview.ts:190`, already runs it only when the row has a vertical (`:178`),
  so the payer's preview skips it; inventoried. The preview's earlier
  `findOrphanhoodCandidates` call (`cancellation-preview.ts:164`) accepts a NULL vertical
  (`addon-orphanhood.ts:72`) but reaches the customer's add-ons by owner; it is skipped for
  `ACUERDO` so the payer's preview lists no add-on of an unrelated subscription.
- Customer cancel from `GRACE_PERIOD`/`SUSPENDED` goes to direct cancel
  (`apps/api/src/routes/billing-subscription/cancellation.ts:144-147`), which admits `ACUERDO`
  and propagates `CANCELLED` (S50). There is no S11 from `GRACE_PERIOD`. A MANUAL payer is in grace
  while an installment is unpaid, so cancelling on those days ends the service at once and closes
  the installment (`cancel-direct-subscription.service.ts:172`); the preview says so.

#### Payer writers that must call the propagation

"CARD" and "MANUAL" name the payers that can reach the writer; unmarked rows admit both.

| Area | Writer | Transition |
|---|---|---|
| Birth (MANUAL) | new `issue-manual-agreement-payer.ts`: payer and children inserted together, `PENDING_AUTHORIZATION`, in the offer transaction | none (births, inventoried) |
| Activation | the funnel (above); MANUAL: `register-manual-payment.service.ts:269-280` | ACTIVATED |
| Window expiry | `expire-authorization-windows.service.ts:274,328-341,379`; `subscription.model.ts:421-479` (`abandonPendingAuthorization`, S3; for MANUAL it also closes the open installment, `:436-446`) | ABANDONED |
| Pending cancel or replacement | `cancel-pending-attempt.service.ts:57,98` + `subscription.model.ts:486-504` (`abandonReplacedPendingAuthorization`, S39/S40): payer variant `abandonPendingAgreementPayer`, also used by withdraw/replace (AC-8.6), the changed-email replacement (D32) and the closed-version guard (AC-5.5). For MANUAL (withdraw/replace) it closes the open installment itself, because the shared method does not | ABANDONED |
| First charge declined (CARD) | `decline-first-charge.service.ts:100,199,243` | CHARGE_DECLINED |
| Grace (CARD) | `enter-grace.service.ts:88,136`; `exit-grace.service.ts:90,217` | GRACE_ENTERED / GRACE_EXITED |
| Grace (MANUAL) | `manual-grace-entry.ts:6` (`enterManualGraceInTx`, called by `open-manual-installment.service.ts:123`); `register-manual-payment.service.ts:290` | GRACE_ENTERED / GRACE_EXITED |
| Arrears (CARD) | `suspend-for-arrears.service.ts:167`; `arrears-suspension-write.ts:68,85`; `notice/provider-pause-arrears.ts:47,97` | SUSPENDED(ARREARS) |
| Arrears (MANUAL) | `declare-manual-unpaid.service.ts:157`; `expire-manual-grace.service.ts:76` (both through `writeArrearsSuspensionInTx`, `arrears-suspension-write.ts:28`) | SUSPENDED(ARREARS) |
| Chargeback (CARD) | `suspend-for-chargeback.service.ts:123`; `suspend-for-chargeback-write.ts:64,86` | SUSPENDED(CHARGEBACK) |
| Reactivation (CARD) | `reactivate-suspended.service.ts:199,246` | REACTIVATED |
| Reactivation (MANUAL) | `register-late-manual-payment.service.ts:357-369` | REACTIVATED (target `ACTIVE`) |
| Scheduled cancel | `cancel-active-subscription.service.ts:158,208`; CARD: `notice/mirror-our-cancellation-on-active.ts:183` | CANCEL_SCHEDULED |
| Crossing charge (CARD) | `cancellation-crossing-charge.ts:127-170,297-315` | SERVICE_END_MOVED |
| Direct cancel | `cancel-direct-subscription.service.ts:161,221,280` (from `SUSPENDED`/`GRACE_PERIOD` only, `:232`) | CANCELLED |
| Immediate end | new `agreement-end.service.ts` (S52, `onMismatch: 'FORCE'`) | CANCELLED(STAFF_CANCELLED) |
| Realign | new `realignAgreementChildren` (AC-6.12) and the job's check (d) (AC-6.14); write children only, never the payer | children to `mapPayerStatus(payer)` / `terminalTargetFor` |
| Service end | `end-scheduled-services.service.ts:101`; `service-end-s12.ts`; `service-end-s12-chargeback.ts` | CANCELLED |
| Provider cancel mirrors (CARD) | `notice/process-provider-notice.service.ts:438,462`; `notice/mirror-cancelled-on-grace.ts:87,126` | CANCELLED |
| Revocation | `revoke-subscription.service.ts:146,330` (S36, `onMismatch: 'FORCE'`; for MANUAL the refund stays unsettled (`REQUESTED`) until staff settles it, D37) | CANCELLED(REVOKED) |

What the MANUAL writers need besides the propagation call:

- `open-manual-installment.service.ts`: the class gates at `:80` and `:99` admit `ACUERDO`; the
  plan-version check and `planPolicy` read (`:60-69`) and the scheduled change (`:85`) are skipped
  for it. The installment opens at `next_charge_at` (a 1st, `period_start` = that 1st).
- `enterManualGraceInTx` computes `graceEndsAt = now + graceDays` (`manual-grace-entry.ts:17`). It
  gains an explicit `graceEndsAt` for a payer: `suspendsAt` of `installmentTerm` ("Calendar"), always
  ten payable days counted from the opening day. The opened notice (`:148`) and the fact (`:172-173`)
  use the same instant. `ck_subscription_grace_clock_pair` holds for any run, however late, because
  the end is always after the opening.
- `expire-manual-grace.service.ts:55` and `declare-manual-unpaid.service.ts:105` admit `ACUERDO`,
  use the per-line suspension content ("Class gates") and skip S32 (`:194`; children hold no
  add-on).
- `register-manual-payment.service.ts:131` and `register-late-manual-payment.service.ts:147` admit
  `ACUERDO`; cycle and amount come from the version, not from `billing_option` (`:155-164`;
  `:153-172`), or every registration would fail with `INTERNAL_ERROR`. The late one also skips the
  scheduled change (`:371`), the inherited VIP cancel (`:413`) and S33 (`:418-436`).
- `register-unallocated-manual-payment.service.ts:98` gates on the method alone, so it already
  accepts a payer. It moves no state and propagates nothing.

#### Lock order (one global order, minor 3)

Every transaction that touches agreement rows takes its row locks (`FOR UPDATE`) in ONE order
and skips the levels it does not need: **customer `users` row -> agreement -> its versions (id
order) -> payer -> open installment -> children (id order) -> links (id order)**. These acts take the
`users` row, always as their first explicit lock:

- authorize;
- every offer, CARD or MANUAL, plus the MANUAL replacement (whose children are born there);
- S13 (first explicit lock of `runS13InTransaction`, `permanent-grant-s13.ts`, before its
  subscription locks);
- the realign act (`lockAgreementScopeWithCustomer`), because it may turn a closed child live again;
- the purchase (CARD or MANUAL) of, or the plan change to, a version that inherits Tourist VIP
  (`lockCustomerForVipPlanPurchase`), before the predecessor subscription. A purchase of any other
  version does not take it;
- the credit of a subscription's charge (`lockCreditedSubscription`), before the subscription and
  its payment. It writes the last payer email on that row while it holds the subscription, so the opposite order
  would deadlock with the plan change above.

The first four and the VIP purchase serialize their checks (D8, D18, AC-1.7, AC-1.9) against each
other's write (seventh review minor 3, AC-9.4); the credit takes it only for the order. They take
it `SELECT ... FOR NO KEY UPDATE`, never `FOR UPDATE`: two `NO KEY UPDATE` locks conflict, so the acts serialize, while the `KEY
SHARE` lock an FK insert takes on the referenced user (for example
`permanent_grant.beneficiary_user_id`, `permanent-grant.dbschema.ts:27-29`) does not conflict
with it. "Explicit" matters for S13: the grant insert (`permanent-grant.service.ts:93-120`)
already holds `KEY SHARE` on the customer before `runS13InTransaction` runs, and the S13 preview
(`permanent-grant-preview.ts:110,235`) runs the same transaction and takes the same lock. That
`KEY SHARE` does not block the `NO KEY UPDATE` of authorize or of the MANUAL offer, and S13's own
`NO KEY UPDATE` still queues behind it, so AC-9.4's serialization holds. The offer takes it for D47
too: the removal of an unclaimed account locks the same row `FOR UPDATE`
(`accountClosureModel.lockAccount`), so either the agreement exists and the removal stops, or the
account is already closed and the offer, which checks its availability after the lock, answers 422
`AGREEMENT_CUSTOMER_UNAVAILABLE` (AC-18.6). An account created by the offer itself is a row of its
own transaction and needs no lock. Users of the rest: activation (both methods), AG4 (inside the
propagation its payer writer calls, rule 8), DECREASE publish, `apply`, `abandon`, withdraw,
replace, `endAgreement` (S52), realign (after the `users` row), the consistency job's (c) and (d),
link `issue`/`revoke` (agreement -> version -> links, "Agreement link") and authorize (steps 1 to 5, "Authorization flow").

The installment level (`manual_payment`) exists for MANUAL payers only and keeps today's order
"subscription, then installment" (`register-manual-payment.service.ts:102`). The full order for a
MANUAL act is: customer `users` row (offer, replacement and realign only) -> agreement -> versions -> payer
-> open installment -> children -> links -> referral. Every act on an installment calls
`lockAgreementScopeForPayer` before it locks the payer: register (first or recurring), late,
unallocated, declare unpaid and the grace expiry job. Only a first registration needs the agreement
rows, but one entry point for all of them leaves no second order to get wrong. The opening job
writes no agreement or version row and takes payer -> installment -> children, a stretch of the
same order.

The referral step of a first payment locks the `referral` row
(`referral/referral-lock.ts`) after all of these, as the last act before commit, where
`creditPayment` already runs it (`credit-payment.service.ts:447`).

A writer that never writes an agreement or version row (S4, S5, S6, the chargeback suspension, S7,
S11, the crossing charge, provider pause arrears, and the MANUAL opening job) takes only payer ->
installment -> children, a stretch of the order, and needs no change. Existing payer writers that CAN run AG4 lock the payer first in
shared code today (`lockDueRow`, `service-end-s12.ts:138-150`, used by S12; direct cancel at
`cancel-direct-subscription.service.ts:210`; also S16, S36 and the provider cancel mirrors).
Their `ACUERDO` branch complies by calling `lockAgreementScopeForPayer({ tx, payerSubscriptionId
})` BEFORE that lock: it reads the payer's `agreement_version_id` without a lock, then locks
the agreement and all its versions, and only then lets the shared code lock the payer (a second
`FOR UPDATE` on a row the transaction already holds is a no-op). Every version writer holds the
agreement lock, so the versions cannot move under it. A deadlock that slips through (Postgres
`40P01`) aborts one transaction, which its caller already retries (notice resend, next cron
tick, a staff retry); an integration test runs activation, S52 and AG4-through-S12 concurrently
on one agreement and asserts no `40P01`.

**Provider calls and locks (sixth review M1; the single rule).** No row lock is ever held across a
provider read or call. Every flow that reads or calls the provider before writing (withdraw and
replace, AC-8.6; the DECREASE publish's post-provider transactions, `apply` and `abandon`,
AC-8.18; the replacement on a changed email, step 2c; the job's check (c); authorize step 2b) runs: (1) an unlocked pre-read that records the
exact preconditions it relies on; (2) the provider read or call, outside any transaction; (3) ONE
transaction that takes its locks in the order above and RE-VALIDATES those preconditions, as
applicable: payer status, the payer's `provider_link.provider_id` (or its absence), the payer's
latest `PREAPPROVAL_CREATE` key and its `completed_at`, the version status, the agreement status;
(4) on a mismatch it writes nothing and answers its own refusal: withdraw/replace 409
`AGREEMENT_PAYER_AUTHORIZING` (except a payer S3 abandoned meanwhile, AC-8.6); publish, `apply`, `abandon` 409 `AGREEMENT_VERSION_NOT_APPLYING`
(plus the AC-8.18 MOT:5 case); the job skips that payer until the next run; authorize per its
step 3 re-checks, and 409 `PREVIOUS_ATTEMPT_IN_PROGRESS` when the attempt read by step 2c changed. Writes that must be atomic (S43 with `recordProviderCancellationDecided` and
AV6, plus AG3 on withdraw; AV5 with AV4 and the payer's `agreement_version_id`; AV7 with the
MOT:27 lift) all happen in that one guarded transaction. This mirrors S40: unlocked reads and
the provider read (`cancel-pending-attempt.service.ts:57-72`), then a locked re-check of status
and `providerId` (`:76-97`) whose mismatch is `CONFLICT` and a refusal (`:116`). A provider
CANCEL stays write-then-cancel: it runs after the guarded transaction commits. MANUAL flows call no
provider, so each is only step (3).

**Zero-row writes abort (sixth review M2; the single rule).** Inside these transactions, a
guarded UPDATE of an agreement, version or payer row (`WHERE status = <read status>`) that
affects 0 rows throws and rolls the WHOLE transaction back (never a partial state, in particular
never AV5 without AV4 or AV9), and the flow answers as on a re-validation mismatch. Two exceptions keep
their own rule: child UPDATEs inside the propagation MARK and never abort (propagation rule 1),
and the funnel's payer UPDATE treats 0 rows as the resolved no-op (AC-5.7). Invariant: an
`ACTIVE` agreement has exactly one `ACTIVE` version: at most one by
`uq_agreement_version_one_active` (0350), at least one because AG2 commits with AV3, AV5 never
commits without AV4 or AV9, and AG4 leaves `ACTIVE` together with AV8.

#### Writers that must refuse an AGREEMENT child or the payer

**Refusal table (the single act x target -> reason map; every refusal is 409 `ALREADY_EXISTS`
and writes nothing).** `AGREEMENT_CHILD_ACT_ON_PAYER` (with `details.payerSubscriptionId`) is
answered only where the SAME act runs on the payer; an act that a binding decision refuses for
the whole agreement answers that decision's reason on the child and on the payer alike. A staff
act checks the D25 gate (AC-10.3) before this table.

| Act | Child id | Payer id | Keyed by a covered vertical |
|---|---|---|---|
| Cancel (S11, direct), cancellation preview, pending-attempt cancel | `AGREEMENT_CHILD_ACT_ON_PAYER` | runs (payer branch) | n/a |
| Revoke S36 (staff, ACC_8) | `AGREEMENT_CHILD_ACT_ON_PAYER` | runs, with refund (D24, AC-6.16; MANUAL: a refund request settled by hand, D37) | n/a |
| Pause (customer or staff), S35 courtesy forfeit | `AGREEMENT_PAUSE_NOT_AVAILABLE` (D15) | `AGREEMENT_PAUSE_NOT_AVAILABLE` | n/a |
| Temporary courtesy and its preview | `AGREEMENT_COURTESY_NOT_AVAILABLE` (D19) | `AGREEMENT_COURTESY_NOT_AVAILABLE` | n/a |
| Plan change (`request-plan-change.service.ts`, keyed by subscription id) | `AGREEMENT_MANAGED` | `AGREEMENT_MANAGED` | n/a |
| Promo code, trial extension code (keyed by vertical) | n/a | n/a | `AGREEMENT_MANAGED` |
| Add-on purchase (`VERTICAL_SUBSCRIPTION`/`LISTING` target, or USER scope with only agreement verticals, AC-7.7) | n/a | n/a | `AGREEMENT_ADDONS_NOT_AVAILABLE` (D20) |
| Manual payment acts (register, late, declare unpaid, unallocated) and their previews | `AGREEMENT_CHILD_ACT_ON_PAYER` | runs on a MANUAL payer; a CARD payer answers today's `MANUAL_PAYMENT_NOT_MANUAL` | n/a |
| Authorize (session or link) on a MANUAL version | n/a | `AGREEMENT_NOT_CARD` | n/a |
| S1 checkout (and the `resolveLiveCommitmentReuse` backstop right after `resolve-live-commitment.ts:416`, audit row), succession admission (`admit-succession-predecessor.ts:82`, unreachable behind S1), team Partner setup, CARD and MANUAL (`partner-billing-setup.service.ts:274,331-335`, today a generic commitment conflict) | n/a | n/a | `VERTICAL_IN_AGREEMENT` |
| Permanent grant S13 and its preview | n/a | n/a | `PERMANENT_GRANT_VERTICAL_IN_AGREEMENT` (D8) |

A manual act on a payer or a child also needs `BILLING_MANAGE_AGREEMENTS`, on top of the ACC_3 or
ACC_4 permission (D25). The check lives in the services, because the route does not know the
class. The customer's writes on an agreement are `actAs: 'DENY'`: an operator acting as the customer
cannot authorize or cancel one.

Sites:

- Cancel, preview, revoke on a child (`cancel-active-subscription.service.ts:208`,
  `cancel-direct-subscription.service.ts:221`, `cancellation-preview.ts:82`,
  `revoke-subscription.service.ts`, `revocation-reading.ts:102`).
- Pending cancel (`cancel-pending-attempt.service.ts:62-64`, today `commitmentTaken()` for any
  non-PRINCIPAL): a child id answers per the table; a CARD payer id runs the payer
  variant in S40's order: fresh read (`active` -> refused, the activation proceeds), then one
  transaction with `abandonPendingAgreementPayer` (S43) and `recordProviderCancellationDecided`
  (`S40`), then the provider cancel, retried by the sweep if it fails.
  The customer may cancel their own pending CARD payer from My account.
- `pause-policy.ts:74-77`: refuses children and `ACUERDO` before its `NOT_PRINCIPAL` answer at
  `:74` (table).
- `temporary-courtesy-preflight.ts:79` (shared by the grant and the referral reward engine) and
  `temporary-courtesy-preview.ts:149`: refuse `ACUERDO` and children (table) before their
  `NOT_PRINCIPAL` answer; the admin subscription detail hides the courtesy action for both.
- `forfeit-courtesy-pause.service.ts` (S35, coverage loss at `:165-171`): refuses `ACUERDO` and
  children (table).
- `request-plan-change.service.ts`: refuses a child and the payer; `admit-succession-predecessor.ts:82`:
  refuses a child (table).
- `promo/redeem-discount-eligibility.ts:99`, `redeem-trial-extension-code.service.ts`: refuse
  when the vertical has a live child (table).
- `addon/purchase-addon-eligibility.ts` (D20): an explicit refusal in `resolvePurchaseTitle`
  (`:113`), right after the target resolves (`if ('reason' in target) return target;`, `:131`):
  - target with a vertical (`LISTING`, `VERTICAL_SUBSCRIPTION`) where the owner has a live
    AGREEMENT child -> `{ reason: 'AGREEMENT_ADDONS_NOT_AVAILABLE' }` (new value of
    `PurchaseAddonRefusalReason`, mapped to 409);
  - USER scope (`target.vertical === null`, the loop over `compatibleVerticals` at `:144-163`):
    skip every vertical with a live AGREEMENT child; if no non-agreement vertical has a title
    and at least one vertical was skipped because it has an agreement child, answer
    `AGREEMENT_ADDONS_NOT_AVAILABLE` instead of `NO_VALID_TITLE` (AC-7.7); with nothing
    skipped, `NO_VALID_TITLE` stays.
  Why an explicit refusal and not the generic `NO_VALID_TITLE`: `hasTitle` (`:30-58`) asks
  `creditedPaymentsFromLedger.hasCreditedPayment({ subscriptionId: child.id })`
  (`payment/payment-ledger.ts:31-44`), which reads `payments.subscription_id = child.id`; the
  agreement's payments hang from the PAYER, so the ledger cannot follow a child to its payer and
  a paying agreement would look "unpaid". Without the refusal the customer would get a
  misleading `NO_VALID_TITLE`, and if `hasTitle` were ever taught to follow the payer, children
  would silently start buying add-ons.
- `coverage/addon-sources.ts:100-104` (`placementOf`, D20 P7b): a `USER` add-on is
  placed in every compatible vertical today; it returns `null` for a vertical where the owner
  has a live AGREEMENT child, so only the private plan governs that vertical. The add-on itself
  is untouched and keeps charging (no automatic cancel); its other verticals are unchanged.
  The child's activation already emits `CoverageChangedEvent`, which invalidates the effective
  set.
  **Add-on orphanhood is unreachable by construction**, so V1 does not run A5 per child:
  `runOrphanhood` returns `[]` for the payer (`addon-instance-a5.ts:348`, non-PRINCIPAL), and a
  child can never hold an add-on because (a) purchase refuses it, and (b) a live `COMPLEMENTO`
  of the customer in a line's vertical is a blocker at offer and authorize (AC-1.7), so no
  add-on predates the child. Chosen over running
  A5 per child because A5 is the cancel side of a purchase V1 forbids; running it would add
  a fan-out with no reachable input. The consistency check asserts "no live
  `VERTICAL_SUBSCRIPTION`- or `LISTING`-scope add-on targets a child or a listing of a child's
  vertical" and opens `ADDON_SOBRE_HIJA_DE_ACUERDO` (MOT:28, subject = the child) if one ever
  appears. `USER`-scope add-ons are
  excluded from that predicate: they are owner-wide, D20 P7b keeps a pre-existing one alive on
  purpose, and `placementOf` already keeps it out of agreement verticals.
- S1 (`start-subscription.service.ts`): right after `assertNewPaidSignupsOpen` and BEFORE
  `closeDeclinedAttempts` (`:378`), read the live commitment; when it is an AGREEMENT child,
  throw `VERTICAL_IN_AGREEMENT`. It must run before `resolveLiveCommitmentReuse`, whose first
  check throws `COMMITMENT_TAKEN` for any non-pending commitment
  (`resolve-live-commitment.ts:416`) and would hide the typed reason.
  **D26 (AC-7.10; the single rule).** A new `assertNoAgreementTouristLineForVipPlan({ userId,
  inheritsTouristVip })`, next to `assertTouristVipPurchaseAllowed`
  (`assert-tourist-vip-purchase-allowed.ts:6`), runs right after it in S1
  (`start-subscription.service.ts:366-370`), in the
  manual start (`start-manual-subscription.service.ts:72-76`) and in the plan change's
  `startSuccession` (`start-succession.service.ts:132-136`, reached from `requestPlanChange`,
  `request-plan-change.service.ts:29,302`; it reads the same `readBillingChoice`, `:129`): when the chosen plan version
  inherits VIP and the user has an `AGREEMENT` child in vertical `tourist` in
  `LIVE_SUBSCRIPTION_STATUSES`, it throws 422 `VALIDATION_ERROR`, reason
  `AGREEMENT_TOURIST_VIP_REDUNDANT` (no `details`). The flag comes from `readBillingChoice`
  (`start-subscription.service.ts:150-176`), whose select over the already joined `planVersions`
  (`:153-162`) gains
  `inheritsTouristVip`. The symmetric case (a VIP-inheriting child, then a tourist purchase) is
  already refused by `assertTouristVipPurchaseAllowed` through the inheritance port, whose title
  rows (`tourist-vip.model.ts:53-82`) include a child in `TITLE_EMITTING_STATUSES` (`:14`).
  **How S1 answers both reasons.** Both join `StartSubscriptionRejectionReasonSchema`
  (`subscription-start.schema.ts:21`) and its frozen test; `AGREEMENT_TOURIST_VIP_REDUNDANT` also
  joins `S1_REJECTIONS_WITH_UNPROCESSABLE_ENTITY_STATUS` (`billing-subscription/index.ts:43`), or the
  route would answer it as 400. `REJECTION_BY_REASON` (`apps/web/src/lib/billing/signup-checkout.ts:296`)
  maps `VERTICAL_IN_AGREEMENT` to `billing.agreements.errors.VERTICAL_IN_AGREEMENT` and
  `AGREEMENT_TOURIST_VIP_REDUNDANT` to `billing.agreements.blocked.AGREEMENT_TOURIST_VIP_REDUNDANT`,
  both `retryable: false, showPlansLink: false`; an unmapped reason would tell the customer to retry.
- `grant/permanent-grant-s13.ts` (lock `:101-116`) and `permanent-grant-preview.ts`: refuse when
  an AGREEMENT child is live in a granted vertical; S13 reads it after locking the customer's
  `users` row ("Lock order", AC-9.4).
- `tourist-vip.model.ts:140`, `cancel-inherited-tourist-vip.service.ts`: never cancel a child.
- Plan migration cohorts and options: PRIVATE versions never migrate; children excluded.
  **D26 for S37 (AC-7.10):** when the target version inherits VIP, a cohort row whose customer
  has an `AGREEMENT` child in vertical `tourist` in `LIVE_SUBSCRIPTION_STATUSES` is excluded.
  `readPlanMigrationCohort` (`plan-migration-cohort.ts:48-90`) gains a
  `hasAgreementTouristChild` `EXISTS` next to `alreadyInMigration` (`:64-73`); the two
  exclusion classifiers (`plan-migration-preview.service.ts:49-54`,
  `plan-migration-launch.service.ts:154-159`) add `'AGREEMENT_TOURIST_VIP_REDUNDANT'` after
  `ALREADY_IN_MIGRATION`, read against the target version's `inherits_tourist_vip`; the value
  joins both `excludedReason` enums (`plan-migration-admin.schema.ts:55,93`) and the admin
  exclusion labels (`admin-pages.json:1787`, es/en/pt).

#### Class gates that must admit the payer

- Reconciliation: `grace-expiry-check.ts:122,314`, `lost-rejection-check.ts:27`,
  `provider-pause-check.ts:24`, `pending-first-charge-check.ts:20`, `next-charge-sync.ts:24`,
  `comparisons/expected-amount.ts`: for `ACUERDO`, by purpose. These gates compare
  against the provider, so they concern CARD payers; the version rule of `PERIOD` also serves
  `agreementAmountAt`, where `t` = the installment's `period_start`. `AUTHORIZATION` (the live
  preapproval amount): the `APPLYING` version's `amount_minor` when one exists, else the
  `ACTIVE` version's. `PERIOD` (a charge, called with `{ kind: 'PERIOD', chargeCreatedAt }` from
  `credited-charge-amount.ts:33`): the version that was effective at `chargeCreatedAt`
  (`effective_from <= t` and (`closed_at IS NULL` or `t < closed_at`)), mirroring how the
  PRINCIPAL branch picks a scheduled change by `effectiveAt` (`expected-amount.ts:206-222`).
  `effective_from` is computed, not stored: for the `INITIAL` version it is the `created_at`
  of the payer being compared (the charge belongs to that payer, and with credited-pending the
  first charge is created BEFORE the activation, so `activated_at` would always answer
  `NO_VERSION`, AC-8.11). The pure helper's signature is
  `agreementAmountAt({ versions, payer: { paymentMethod, createdAt, agreementVersionId }, at, purpose })`.
  For a charge or installment, the single `INITIAL` candidate is the payer's own version when it
  is still `INITIAL`, including a `WITHDRAWN` initial version when the compared instant lies in
  its half-open interval; once a `DECREASE` has moved `agreement_version_id` to it, the candidate
  is the agreement's activated `INITIAL` (the one that opened the chain, whose `activated_at` is
  not null). A replacement offer's INITIAL (never activated) must never supply the
  old payer's price. No matching candidate returns `NO_VERSION`, not another payer's amount.
  For a `DECREASE` version, `effective_from` is its `activated_at` (AV4 or AV9), and the
  `APPLYING` interval before it is the `VERSION_APPLYING` case below. For `agreementAmountAt`, and
  for `PERIOD` on a MANUAL payer, the `INITIAL` version has no lower bound: it covers every instant
  before the first `DECREASE`'s `activated_at` (the first installment's `period_start` is taken from
  the injected clock before the insert, `start-manual-subscription.service.ts:114`, so it can precede
  the payer's `created_at`). The `created_at` bound applies only to CARD charges;
  `NOT_COMPARABLE` when `t` falls while a version of the agreement was `APPLYING` (the provider
  may have charged either amount), or when no version matches. The `NOT_COMPARABLE` reason
  union (`expected-amount.ts:31`, today `'NOT_PRINCIPAL' | 'NO_ANCHOR'`) gains
  `'VERSION_APPLYING'` (the first case) and `'NO_VERSION'` (the second), and the `COMPARABLE`
  `source` union (`:29`) gains `'AGREEMENT_VERSION'`. Without it the amount
  comparison's retry (`amount-comparison.ts:54-78`, inside the 3-day window after a recorded
  decision) would call `changeAmount` back to the OLD amount and revert the decrease.
  `recordAmountMutationDecided` accepts only `'S30' | 'S37' | 'S10'`, twice: the runtime
  tuple `TRANSITIONS` parsed by `z.enum(TRANSITIONS)` (`amount-mutation-decision.ts:17,20`) and
  the input type (`:42`); both gain `'S53'`.
- Add-on S11 rule call sites (`cancel-active-subscription.service.ts:253`,
  `reactivate-suspended.service.ts:338-346`): skip for `ACUERDO` (see "Cancellation and service
  end").
- Crossing settlement after a credit (AC-5.8, AC-5.9): `classifyCancellationCrossing`
  (`cancellation-crossing-rule.ts:32-65`) returns `NONE` today for an `ABANDONED` or
  `CHARGE_DECLINED` row (default, `:62-63`) and for a `CANCELLED` one whose decision is `S36` or
  `S52` (`:45-56`), so a credited charge on such a payer would hang on no mark (the sweep only
  compares the amount of a credited payment, `period-charges-comparison.ts:180-194`). For
  `class = 'ACUERDO'` it returns `MARK` for every terminal status (`ABANDONED`, `CHARGE_DECLINED`,
  `CANCELLED`), whatever the cancellation decision and also with none, with two exceptions. (1) On a
  `CANCELLED` payer, a payment that gave service returns `NONE`, because the provider repeats its
  notices. An ordinary S12 or S36 row already answers `NONE` through its decision; a payer cannot,
  because its later charges must be marked. The proof is durable: an `agreement_payment.gave_service`
  event (`entity_type = 'payment'`), written once per payment in the transaction of the act that
  gives the service: the credit of a payer in force (`reason = 'ACTIVE'`), S5, S7, or the crossing
  settlement of a scheduled end (`'S51'`, also when the date does not move, if the payment was
  credited after the end was decided). A credit in grace, suspended, with a scheduled end or on a
  closed payer writes nothing by itself. "Credited before the agreement ended" is NOT that proof: a
  charge credited while suspended that never reactivated, or one whose S51 was lost, gave nothing.
  (2) A payment whose refunds not `FAILED` already add up to its amount returns `NONE` (S36 asks for
  its own). Without the event or that refund it returns `MARK`: a person discards an extra mark, and
  nobody returns a missing one. A payment already hung on `COBRO_DUPLICADO` does not get a second
  mark. The MARK path
  (`cancellation-crossing-charge.ts:222-224`, which returns `OUT_OF_SCOPE` without a decision and
  maps its transition) uses `COBRO_POSTERIOR_A_LA_BAJA` for those rows; its detail record carries
  the decision's transition when there is one and omits it otherwise. Other classes are unchanged.
  **S52.** Only for that detail record, `S52` joins `CROSSING_MARK_TRANSITIONS_ON_CANCELLED` (`:4`), the
  `CrossingMarkTransition` type (`:9`), the `crossingMarkReason` record (`:15-24`, `S52:
  'COBRO_POSTERIOR_A_LA_BAJA'`, like S23/S24) and the `includeGrace` record of
  `crossingMarkDetail` (`:92-98`, `S52: false`). No frozen length covers the constant; the
  `it.each` lists of `cancellation-crossing-rule.test.ts` (`:28`, `:106-112`) gain `S52`. The
  credit itself is unchanged: `credit-payment.service.ts:199-208` writes the covered period on the
  payer (the money record) and never on a child; the children stay `CANCELLED`, which emits no
  coverage source (`untilOf`, `subscription-sources.ts:60-82`), and the `ACUERDO` first-credit
  coverage branch ("First charge and first credit") emits child events only for a live payer.
- `creation-sweep.model.ts:145,150,152` (inner join on `billing_option`, `class = 'PRINCIPAL'`,
  method `CARD`): admit `ACUERDO` and use the terms resolver instead of the join. A MANUAL payer has
  no creation key and never matches.
  When the creations sweep recreates (`creations-sweep.service.ts:268-281`), today it builds
  the `reason` from vertical and plan slug and passes `ports.returnUrl` (the session result
  screen). For `ACUERDO` the terms resolver supplies the `reason`, the return URL, and a skip:
  if the version is no longer `OFFERED`, the sweep does not recreate and abandons the payer
  instead (S43, same as AC-5.5). The return URL for an `ACUERDO` row is ALWAYS
  `buildAgreementReturnUrl` (`${siteUrl}/{lang}/acuerdo/resultado/`, flow step 7), whether the
  payer came from My account or from a link: that page is a static, session-blind "we are
  confirming your payment" that serves both, so the sweep never needs to know the origin. On
  the sweep path `{lang}` is the customer's account locale (flow step 7). No `created_via`
  column is added.
- Retry after a refused creation (HOS-2728): `recordCreationRejected` and
  `mintKeyAfterRejectedCreation` (`subscription.model.ts`) take the subscription id and its key, so
  they serve a payer unchanged; the callers that look the row up by user and vertical do not, and
  the agreement flow uses `resolveAgreementPayerReuse` instead (`agreement_link` section).
- `authorizePendingSubscription` (`start-subscription.service.ts:179-325`): for `ACUERDO` it skips
  `assertPlanAcceptsPaymentMethod` (`:198`, D27) and the promo composition of the amount (`:213`).
- Notices: `renewal-notice.ts:142` (the PLAZO:13 notice, monthly and annually, lists the verticals),
  `send-renewal-notices.service.ts:95`; the MANUAL method is already admitted there. Its two inner
  joins on `planVersions` and `plans` (`:131-132`) would make the payer disappear: "Automatic notices
  of an agreement (D44)". The
  installment notices `manual-installment-unpaid-notice.ts:52-59` (required `vertical`) and
  `manual-installment-opened-notice.ts:118-129` (without a plan the mail is silently not sent), and
  `signup-incomplete-notice.ts:63-69`, take the trade name and the lines instead.
- `facts/billing-fact-sink.ts:12`: `subscriptionClass` gains `'ACUERDO'` and `Common`
  (`:8-15`) becomes a union where `vertical` is required for `PRINCIPAL`/`COMPLEMENTO` and
  absent for `ACUERDO` (which carries `agreementVerticals` and `lineCount` instead);
  `SUBSCRIPTION_CANCELLED.path` (`:102-108`) gains `AGREEMENT_ENDED`; only the payer emits,
  children emit no fact at all (D23, "Analytics (D23)"). The API sink
  `apps/api/src/utils/analytics/analytics-facts.ts` changes with it (admits `ACUERDO`, omits
  `vertical`, writes the two agreement properties).
- Admin: `subscription-admin.schema.ts:18,53` gains `ACUERDO` and `AGREEMENT` (today one
  unknown class breaks the whole list).
- Suspension notices (a gate, not only an enum): `readArrearsSuspensionNoticeContent`
  throws on a NULL vertical (`arrears-suspension-notice.ts:138-139`). It runs BEFORE the write
  in S6 (`suspend-for-arrears.service.ts:196`) and, through
  `readChargebackSuspensionNoticeContent` (`chargeback-suspension-notice.ts:8,40`), before the
  chargeback suspension (`suspend-for-chargeback.service.ts:146`), and in the manual expiry
  (`expire-manual-grace.service.ts:41`) and "declare unpaid" (`declare-manual-unpaid.service.ts:146`).
  Unfixed, neither a chargeback nor an unpaid installment would
  ever suspend the payer, and the children would stay covered. For `ACUERDO` it builds per-line
  content: one entry per child with its vertical and its own `touristVipLost`, and
  `ChargebackSuspensionNoticeContentSchema` (`vertical: string`) gains a `lines` variant for
  the payer. The per-line one-time add-on list (today the query at
  `arrears-suspension-notice.ts:156-169`, by owner and `vertical = ANY(compatible_verticals)`)
  excludes `USER`-scope add-ons for an agreement line: they do not apply to
  agreement verticals (D20 P7b) and the payer's suspension does not touch them, so listing
  them as "lost" would be false.
- Duplicated enums (all `paymentMethod`, see the inventory): `subscription-self-cancel.schema.ts:77`
  (`OwnSubscriptionsResponseSchema`) does NOT change (minor 8, AC-3.14): the generic
  own-subscriptions list keeps excluding both agreement rows. `subscription/read-own-plan-state.ts`
  already drops them (`eq(subscriptions.class, 'PRINCIPAL')` at `:140` and `:208` drops the payer,
  and the INNER join on `billing_option` drops every child, which has no option); V1 keeps
  that join INNER and adds an explicit `ne(subscriptions.paymentMethod, 'AGREEMENT')` to both reads,
  so the exclusion does not depend on the join. Four consumers read it: `read-mine.ts`,
  `read-signup-notice.ts` (both in `apps/api/src/routes/billing-subscription/`),
  `routes/host/protected/dashboard.ts:184` and `apps/api/src/mcp/tools/plan/my-plan-reader.ts`.
  Each must also ask whether the customer has a live agreement, or an agreement customer would be
  told they have no plan. The payer and children are shown only in the
  "Agreed plan" card (`GET .../agreements/mine`); `:197,205,213,220,230`
  (the cancellation preview) keep `CARD | MANUAL` (the payer's method; a child
  is refused first) but their `vertical: z.string()` becomes nullable with an `agreementId`
  for the payer's preview; `arrears-suspension-notice.ts:31,115` keep `CARD | MANUAL` (the
  suspended payer's method). `packages/analytics/src/catalog-billing.ts:15` gains
  `ACUERDO`, `common` gains `agreement_verticals` and `line_count`, and
  `billing_subscription_cancelled.path` (`:125-132`) gains `AGREEMENT_ENDED` (D23,
  "Analytics (D23)").

#### Analytics (D23)

An agreement's analytics events are always the agreement's own: only the payer emits billing
facts, as class `ACUERDO` with `vertical` OMITTED, and children emit none (D23, revised
2026-11-15). The catalog in `packages/analytics` is the contract; the API sends to Umami
(`apps/api/src/lib/analytics-client.ts`), whose mapper drops `null`/`undefined` properties, which
is why `vertical` is OMITTED and never sent as `null`.

- **Emitters (service-core).** `BillingFact` (`facts/billing-fact-sink.ts:8-15`):
  `subscriptionClass` gains `'ACUERDO'`; `Common` becomes
  `{ subscriptionClass: 'PRINCIPAL' | 'COMPLEMENTO'; vertical: Vertical; agreementVerticals?: never; lineCount?: never } | { subscriptionClass: 'ACUERDO'; vertical?: never; agreementVerticals: readonly Vertical[]; lineCount: number }`.
  `agreementVerticals` and `lineCount` come from the lines of the payer's
  `agreement_version_id` (`uq_agreement_version_line_vertical` makes the verticals distinct),
  read by the payer writer inside its transaction and handed to the post-commit, so a version
  change between commit and emission cannot skew them.
  - The payer emits: `SUBSCRIPTION_ACTIVATED` (in `afterAgreementActivated`; the version's
    amount and cycle; no `planVersionId`, no `billingOptionId`), `CHARGE_CREDITED`
    (`credit-payment.service.ts:401-429`, emitted at `:471`), `CHARGE_REJECTED`
    (`record-charge-fact.service.ts:374-384`), `GRACE_STARTED`, `SUSPENDED_FOR_ARREARS`,
    `RECOVERED`, `CANCEL_SCHEDULED` (S11 payer path and our mirrored cancellation) and
    `SUBSCRIPTION_CANCELLED` (S12 payer branch with `path: 'SERVICE_END'`, direct cancel with
    `DIRECT_FROM_GRACE`/`DIRECT_FROM_SUSPENDED`, S36 with `REVOKED`, and S52 with the NEW
    `AGREEMENT_ENDED`). `CHECKOUT_STARTED`/`CHECKOUT_ABANDONED` are not emitted for
    agreements in V1.
  - **Every payer emitter skips a NULL vertical today**, so without a change the payer would
    emit nothing (silently). Each builds the fact only when `VerticalEnumSchema.safeParse(
    subscription.vertical)` succeeds and hard-codes `subscriptionClass: 'PRINCIPAL'`; each gains
    an `ACUERDO` branch that builds `{ subscriptionClass: 'ACUERDO', agreementVerticals,
    lineCount }` with no `vertical` key:
    - `GRACE_STARTED`: `enter-grace.service.ts:154-170` (guard `:155`, class `:163`);
    - `SUSPENDED_FOR_ARREARS`: `buildSuspendedFact` (`facts/suspended-fact.ts:15-22`), called
      from `suspend-for-arrears.service.ts:333-339` (S6; `buildSuspendedFact` has no other
      caller today); the chargeback suspension has no fact kind of its own and emits nothing,
      unchanged;
    - `RECOVERED`: `exit-grace.service.ts:301-316` (from grace) and
      `reactivate-suspended.service.ts:413-427` (S7, from suspension);
    - `CANCEL_SCHEDULED`: `cancel-active-subscription.service.ts:304-321` and
      `notice/mirror-our-cancellation-on-active.ts:210-225`;
    - `SUBSCRIPTION_CANCELLED`: the emitters listed below, plus S52;
    - `SUBSCRIPTION_ACTIVATED`: `afterAgreementActivated` (new); `CHARGE_CREDITED` /
      `CHARGE_REJECTED`: the credit and charge-fact sites above.
    - MANUAL: `GRACE_STARTED` at `open-manual-installment.service.ts:158-176` and `RECOVERED` at
      `register-manual-payment.service.ts:311-332`. A healthy MANUAL agreement emits both once per
      cycle, as a manual subscription does today. `daysOfGrace` is 10, the payable days. The
      registration emits no `CHARGE_CREDITED`, for a payer or for any other manual payment, and a
      manual suspension (declared unpaid or past its term) emits no `SUSPENDED_FOR_ARREARS`, as
      today.
  - **Children emit no fact: the mechanism.** A child's state is written only by the
    propagation (the payer writer's `childIds`), and the propagation's post-commit emits no
    fact; the per-site writers already refuse or exclude children (refusals,
    `EXCLUDES_CHILDREN` in the class-gate inventory). Because a missed gate would silently
    double count, every emitter that builds a `PRINCIPAL` fact from a subscription row ALSO
    skips agreement children explicitly: a new helper `isAgreementChild(row)` in
    `facts/` (`row.paymentMethod === 'AGREEMENT'`, equivalent to
    `row.payerSubscriptionId !== null` under `ck_subscription_agreement_child`) is added to the
    emitter's existing condition, next to `vertical.success`. Sites that need the skip (each
    hard-codes `subscriptionClass: 'PRINCIPAL'` today):
    - `after-activation-commit.ts:55-132` (`SUBSCRIPTION_ACTIVATED`);
    - `expire-authorization-windows.service.ts:377-404` and
      `cancel-pending-attempt.service.ts:121-145` (`CHECKOUT_ABANDONED`);
    - `cancel-active-subscription.service.ts:304-321` and
      `notice/mirror-our-cancellation-on-active.ts:210-225` (`CANCEL_SCHEDULED`);
    - `cancel-paused-subscription.service.ts:215-240` (`CANCEL_SCHEDULED` /
      `SUBSCRIPTION_CANCELLED`);
    - `cancel-direct-subscription.service.ts:310-325`,
      `end-scheduled-services.service.ts:243-261`, `revoke-subscription.service.ts:373-387`,
      `cancel-inherited-tourist-vip.service.ts:121-135`,
      `emitS13CancelledFacts` (`grant/permanent-grant-s13.ts:368-399`; S13 refuses an agreement
      vertical, so this is a backstop) (`SUBSCRIPTION_CANCELLED`);
    - `enter-grace.service.ts:154-170` (`GRACE_STARTED`);
    - `buildSuspendedFact` (`facts/suspended-fact.ts:15`, `SUSPENDED_FOR_ARREARS`; it takes the
      full `SelectSubscription`, so the skip lives in the builder);
    - `exit-grace.service.ts:301-316`, `reactivate-suspended.service.ts:413-427` (`RECOVERED`);
    - `open-manual-installment.service.ts:161` (`GRACE_STARTED`) and
      `register-manual-payment.service.ts:318` (`RECOVERED`): the `MANUAL` gate already keeps a
      child out, but they emit for a payer, so they branch by class like the rest and carry the
      skip.
    Where the emitter's reading does not carry `paymentMethod` today, the implementer adds it
    to that reading. Sites that cannot see a child and need no skip:
    `credit-payment.service.ts:471` and `record-charge-fact.service.ts:374` (payments
    hang from the payer; a child has none) and `addon/addon-fact-emit.ts:204` (add-on facts
    only). A static rule, `agreement-child-emits-no-fact` (new, in `scripts/package-scanners/`, run
    by `check:package-scanners`), lists every
    `emitBillingFact(`/`buildSuspendedFact(` call site under `services/billing` and fails
    unless the site calls `isAgreementChild` or is in its allowlist with a reason. The allowlist has
    five entries: the three above, plus the two new payer-only emitters `afterAgreementActivated`
    and the S52 fact in `agreement-end.service.ts`. Blind spot (header): a fact emitted through a
    helper that is not one of those two names.
  - S16 after activation is NOT a cancellation: it moves the payer to `CHARGE_DECLINED`, which
    `CHARGE_REJECTED` with `nextState: 'CHARGE_DECLINED'` already reports. Cancellations that the
    provider made and we mirror (`CANCELLED`) emit nothing new in V1: no `SUBSCRIPTION_CANCELLED`
    emitter exists on that path today (the emitters are `end-scheduled-services.service.ts:243-261`,
    `cancel-direct-subscription.service.ts:310-325`, `cancel-paused-subscription.service.ts:215-240`,
    `revoke-subscription.service.ts:373-387`, `cancel-inherited-tourist-vip.service.ts:121-135` and
    `grant/permanent-grant-s13.ts:383`).
  - **`path` gains `AGREEMENT_ENDED`.** The enum is closed in two places that must change
    together: `BillingFact`'s `SUBSCRIPTION_CANCELLED.path` (`facts/billing-fact-sink.ts:102-108`)
    and `billing_subscription_cancelled.path` (`packages/analytics/src/catalog-billing.ts:125-132`).
    It is used by S52 for the payer only (from `ACTIVE`, `GRACE_PERIOD`, `SUSPENDED` or
    `CANCEL_SCHEDULED`); the children cancelled by S50 in the same act emit nothing. No frozen
    count covers this enum: the catalog tests accept single values
    (`packages/analytics/test/billing-catalog.test.ts:144-158`, the HOS-1994 and B8b cases),
    so V1 adds one more `accepts the agreement-ended cancellation path` case there.
  - Amounts stay integer centavos.
  - `docs/analytics/event-catalog.md` gains the class, the two properties and the new `path` value
    in the same PR (`check:analytics-catalog-emitters` only checks that each event has a row).
- **Catalog (`packages/analytics/src/catalog-billing.ts`).**
  - `subscriptionClass` (`:15`) gains `ACUERDO`. In `common` (`:18-23`) `vertical` becomes
    `vertical.optional()`, and `common` gains `agreement_verticals:
    z.string().min(1).max(500).optional()` (500 = the Umami property value limit; the five
    verticals comma-joined are 45 characters) and `line_count:
    z.number().int().positive().max(50).optional()` (bounded, so it needs no
    `REVIEWED_UNBOUNDED_NUMBERS` entry; V1 has at most 5 lines per agreement).
  - **Shape rule, one `.superRefine` per billing event.** A shared helper
    `refineBillingClass` (module-private in `catalog-billing.ts`) is applied with
    `.superRefine(refineBillingClass)` to every billing event object that spreads `common`:
    when `subscription_class` is `PRINCIPAL`/`COMPLEMENTO`, `vertical` is required and
    `agreement_verticals`/`line_count` are forbidden; when it is `ACUERDO`, `vertical` is
    forbidden and `agreement_verticals`/`line_count` are required (AC-11.3). The same refine
    makes `billing_subscription_activated`'s `plan_version_id` and `billing_option_id`
    required for `PRINCIPAL`/`COMPLEMENTO` and forbidden for `ACUERDO` (both become
    `.optional()` in the object). They stay needed as optional ONLY because of the payer: it
    has no plan anchors (`ck_subscription_payer_shape`: `plan_version_id IS NULL AND
    billing_option_id IS NULL`); children no longer emit activation, so nothing else needs
    the relaxation. `subscription_class` stays required on every billing event. A refine is
    applied per event because spreading `common` does not carry refinements. `trialCommon`
    (`:24`) is unchanged.
  - **Why a refine and not a discriminated union, and which Zod types are allowed.**
    `packages/analytics/test/umami-limits.test.ts` walks every catalog schema and
    fails on Zod types it does not know. Supported: object, enum, literal, union (including
    `z.discriminatedUnion`), array, optional, nullable, default, prefault, readonly,
    nonoptional, pipe, number, string, boolean, null, undefined; `.refine`/`.superRefine` are
    fine. FORBIDDEN in this change: `z.intersection`/`.and()`, `z.record`, `z.tuple`,
    `z.lazy`. A `.superRefine` on the object (preferred here) keeps each event a `ZodObject`
    (Zod 4, `packages/analytics/package.json`: `zod ^4.0.8`, attaches refinements as checks
    without wrapping), so `.shape` stays readable and the existing `...common` spread pattern
    is kept. The alternative, `z.discriminatedUnion('subscription_class', [ACUERDO branch,
    PRINCIPAL|COMPLEMENTO branch])` per event, is also walker-safe but doubles every event
    definition and removes `.shape`; if an implementer picks it, the parity test must read
    the vertical enum from the non-agreement branch, e.g.
    `schema.options.find((o) => o.shape.subscription_class.options.includes('PRINCIPAL')).shape.vertical.options`.
  - The `vertical` enum (`:13`) gets NO fake agreement value:
    `apps/api/test/utils/analytics/catalog-parity.test.ts:22-23` pins it to
    `Object.values(VerticalEnum)`; it reads `.shape.vertical.options`, which becomes
    `.shape.vertical.unwrap().options` once the field is optional (the refine keeps `.shape`).
- **API sink (`apps/api/src/utils/analytics/analytics-facts.ts`).** Unchanged, it would drop
  every payer fact before the catalog sees it:
  - `createAnalyticsFactSink` (`:267`) skips any fact whose `subscriptionClass !== 'PRINCIPAL'`
    (`:270-274`, logged at debug). It must admit `ACUERDO` (and keep dropping `COMPLEMENTO`,
    whose behaviour this spec does not change). It needs no child filter: children never
    reach it (the service-core emitters skip them), and a `PRINCIPAL` fact carries no
    payment method to filter on.
  - `toEvent` builds `common` (`:81-89`) with `vertical: fact.vertical` in both branches, so the
    key is PRESENT with value `undefined` for a payer. It must spread `vertical` only when the
    fact carries one, so `'vertical' in properties` is false for `ACUERDO`, and for `ACUERDO`
    write `agreement_verticals: [...fact.agreementVerticals].sort().join(',')` (sorted
    ascending here, in ONE place, whatever order the emitter read) and
    `line_count: fact.lineCount`. The plan-change branch (`:300-316`) also writes
    `vertical: fact.vertical`; the payer has no plan version and no plan-change fact is
    emitted for it in V1, so that branch stays as is.
  - `CheckoutStartedFact` (`:48-62`) hard-codes `subscriptionClass: 'PRINCIPAL' | 'COMPLEMENTO'`
    (`:53`); it stays so (no agreement checkout fact in V1), but the `Fact` union must accept
    the widened `BillingFact` from service-core.
- **Limits and privacy.** New property keys must pass `FORBIDDEN_PROPERTY_KEY_REGEX`
  (`packages/analytics/src/shared.ts:8-9`); `agreement_verticals` and `line_count` match none
  of its tokens. Billing events never carry `pf_entity_id`. `line_count` is bounded
  (`.max(50)`), so nothing goes into `REVIEWED_UNBOUNDED_NUMBERS`
  (`packages/analytics/test/umami-limits.test.ts:34`; `amount_minor` already
  exists). `agreement_verticals` is bounded at 500 characters, the Umami value limit.
- **Counting (for the dashboard follow-up).** No double counting by construction: one
  agreement event yields exactly one fact, on the payer (AC-11.6). Accepted consequence
  (D23): agreement verticals do NOT appear in per-vertical analytics counts, because no fact
  carries them as `vertical`. To count agreements touching a vertical X, filter
  `subscription_class = 'ACUERDO'` and `agreement_verticals` contains X; revenue is the sum
  of charge facts over all classes, with `ACUERDO` facts carrying the whole agreement price.
- **Out of scope.** Per-vertical split of the payer's revenue (V2) and a revenue dashboard
  (separate follow-up).

#### Terms resolver

`resolveAuthorizationTerms({ subscriptionId, tx })`: PRINCIPAL -> anchored `billing_option`;
ACUERDO -> its `agreement_version` (`payment_method`, `amount_minor`, `currency`, `cycle`,
`reason`). Used by:

- CARD: `authorizePendingSubscription` (`start-subscription.service.ts:179-325`), the creations
  sweep, `advanceCardNextChargeAt`, and `resolveGraceDays` (version `grace_days` for `ACUERDO`,
  plan policy otherwise; `enter-grace.service.ts:112-124`). `resolveGraceDays` is never asked for a
  MANUAL payer, whose `grace_days` is NULL: its deadline is the calendar's.
- MANUAL: `register-manual-payment.service.ts` and `register-late-manual-payment.service.ts`
  (cycle and amount).
- Both: `readAgreementServiceEndFacts` and the receipt snapshots.

**Calendar (D29).** `manualAgreementCalendar` (`agreement/manual-agreement-calendar.ts`, pure,
injected clock, America/Argentina/Buenos_Aires) is the only source of a MANUAL agreement's dates:

- `nextInstallmentAt({ entryAt, cycleMonths })` = 00:00 ART of the 1st of month `M + cycleMonths +
  (day >= 15 ? 1 : 0)`, with `M` and `day` the Argentina month and day of `entryAt`. Monthly: Mar 1,
  6 or 14 -> Apr 1; Mar 15, 20 or 31 -> May 1. Annual: Mar 14 2027 -> Mar 1 2028; Mar 15 2027 ->
  Apr 1 2028.
- `installmentTerm({ openedAt })` = `{ suspendsAt, lastPayableDay }`: start of the opening day in
  ART plus 10 days, and the day before it. Opened on the 1st: 00:00 of the 11th, and the 10th.
- `agreementPeriodEnd` ("Cancellation and service end"), for both methods.
- First covered period: `[registration instant, nextInstallmentAt)`; `next_charge_at` is its end.
- Recurring installment: opens at `next_charge_at` with that 1st as `period_start`; `grace_ends_at`
  = `suspendsAt`.
- Late payment while `SUSPENDED`: the entry rule again, with the late registration day.
- Window of the first installment, from the offer: `PLAZO:10.manualDays` (7 days).

### `paymentMethod` branch audit

The payer is `CARD` or `MANUAL`: `=== 'CARD'` and `=== 'MANUAL'` branches reach it once their
class gate admits `ACUERDO`. Children are `AGREEMENT`: both comparisons skip them, and the
negated forms (`!== 'MANUAL'`, `!== 'CARD'`) would wrongly include them.

**Counts (`origin/staging` f0bfe55712).** Command:
`rg -n "paymentMethod|payment_method" packages apps -g '*.ts' -g '!**/test/**'`, minus the test
code the glob does not exclude (`__tests__/`, `*.test.ts`, `*.spec.ts`, `apps/e2e/`), returns
**307** production lines, all listed below. Paths drop the
`packages/service-core/src/services/billing/` prefix for service-core billing files.

Legend: **U** unaffected (with the reason), **B** must branch for `AGREEMENT`/`ACUERDO`, **X**
must exclude (children or payer).

| Site (file:lines) | Class | Reason |
|---|---|---|
| *Not the subscription column* | | |
| `packages/schemas/src/common/listing-policies.schema.ts:45,55,58,61,127,146`; `apps/web/src/lib/listing/listing-policies.ts:92,134,229,238,240,267,373,380`; `apps/web/src/lib/listing/listing-house-rules.ts:30,39,212,214,215,216,217`; `apps/web/src/lib/seo/listing-policies-jsonld.ts:17,66,67,68`; `apps/web/src/lib/seo/venue-jsonld.ts:75`; `apps/web/src/lib/i18n-critical-prefixes.ts:124`; `apps/admin/src/features/listing/config/listingPoliciesSection.ts:85,92`; `apps/admin/src/lib/validation/rules/commonRules.ts:153`; `apps/api/src/services/ai-context/listing-policies-context.ts:30,135`; `packages/service-core/src/services/listing/base-listing.service.ts:731`; `packages/service-core/src/services/listing/listing-policies-write.ts:9,10`; `packages/service-core/src/services/accommodation/accommodation.service.ts:897`; `packages/seed/src/test-users/hostAccommodation.ts:279` | U | a listing's accepted payment methods (cash, card), unrelated to billing |
| `packages/schemas/src/enums/permission.enum.ts:658,659,660,661,662,663` | U | `paymentMethod.*` permission names |
| `packages/notifications/src/catalog/entries/notification-billing.ts:86,378`; `packages/notifications/src/catalog/entries/outbox-billing-notices.ts:44,57,79,93,107`; `packages/notifications/src/catalog/entries/outbox-billing-ops.ts:546,565`; `packages/notifications/src/catalog/entries/outbox-billing-signup.ts:71,251,264,285,299`; `packages/notifications/src/services/notification-templates/billing.ts:71,175`; `packages/notifications/src/services/outbox/signup-declined-reason.ts:21`; `packages/notifications/src/types/notification.types.ts:470,780,791` | U | notification payloads, catalog samples and a provider decline code; the payload changes a payer needs are in "Notifications (outbox)" |
| `packages/payments/src/provider/provider-concepts.ts:85`; `packages/payments/src/adapters/mercadopago/mercadopago-payment-page.ts:45,94,97`; `packages/payments/src/fake-server/payment-pages-route.ts:37,40`; `packages/payments/src/battery/watch-operations.ts:307`; `packages/schemas/src/api/billing/link-preapproval.schema.ts:14` | U | MercadoPago wire fields and a comment |
| `packages/db/src/schemas/vertical/plan-catalog.dbschema.ts:123,146,147,148`; `packages/schemas/src/api/billing/plan-payment-methods.schema.ts:5,15,28,31,34,43,45,48,49`; `packages/schemas/src/api/billing/partner-billing-setup.schema.ts:23,44,51`; `packages/schemas/src/api/billing/signup-notice.schema.ts:83`; `packages/schemas/src/catalog/plan-publication.schema.ts:63`; `packages/service-core/src/services/plan-catalog/plan-publication.confirmation.ts:30,31`; `packages/service-core/src/services/plan-catalog/plan-publication.service.ts:141,142`; `subscription/plan-payment-methods.ts:20,25,34,54`; `apps/api/src/routes/billing-subscription/read-signup-notice.ts:159,166,177`; `apps/web/src/lib/billing/signup-checkout.ts:236`; the seed data-migrations `0133-hos-2037-video-link-all-plans.ts:146`, `0156-hos-2077-ai-chat-venue-experience-basic-pro.ts:170`, `0188-hos-2398-drop-tourist-keys-from-owner-plans.ts:172`, `0205-hos-2709-tourist-vip-drop-whatsapp-perk.ts:140`, `0214-hos-2961-free-tourist-compare.ts:129`, `0225-hos-2730-ai-chat-quota-venue-experience.ts:164`, `0242-hos-2943-featured-listing-premium-only.ts:144`, `0243-hos-2706-solo-vip-premium-only.ts:146` | U | `plan_version.payment_methods`, never read inside an agreement (D27) |
| `subscription/start-subscription.service.ts:144,161,199,336,351`; `subscription/start-manual-subscription.service.ts:63` | U | the same plan column, for standalone signups; the terms resolver skips `:199` for `ACUERDO` ("Authorization flow", step 6) |
| *Schema and models (`packages/db/src`)* | | |
| `schemas/vertical/subscription.dbschema.ts:77` | U | the column itself |
| `schemas/vertical/subscription.dbschema.ts:131,132,133` | B | `ck_subscription_payment_method` is built from `SUBSCRIPTION_PAYMENT_METHODS`, which gains `AGREEMENT` |
| `schemas/vertical/subscription.dbschema.ts:161` | B | `identity_not_null` rewritten (payer has NULL vertical) |
| `models/subscription/subscription.model.ts:298`; `models/subscription/manual-pending-authorization.ts:24` | U | insert a standalone CARD or MANUAL `PRINCIPAL`; agreements insert through their own writers |
| `models/subscription/subscription.model.ts:434,436` | U | the MANUAL branch of `abandonPendingAuthorization`: a MANUAL payer reaches it and its `AWAITING` installment is closed as it should (AC-12.10); a child is never abandoned alone |
| `models/subscription/credited-pending.reads.ts:29` | B | `ne(…, 'MANUAL')` -> `eq(…, 'CARD')` and admit `ACUERDO` |
| `models/subscription/manual-payment.model.ts:28,89` | B | due-installment and due-grace selectors must return the MANUAL payer |
| `models/creation-sweep/creation-sweep.model.ts:152` | B | `eq CARD` matches the CARD payer, but the same query filters `class = 'PRINCIPAL'` and inner joins `billing_option` (`:145-160`): admit `ACUERDO`, terms from the resolver |
| `models/reconciliation-inventory/reconciliation-pause-gift.model.ts:47` | U | unreachable, no agreement pause |
| *Schemas (`packages/schemas/src`)* | | |
| `api/billing/subscription-admin.schema.ts:53` | B | enum gains `AGREEMENT` (one unknown value breaks the admin list); `AdminSubscriptionClassSchema` (`:18`) gains `ACUERDO` |
| `api/billing/subscription-read.schema.ts:13` | U | `z.string()` |
| `api/billing/subscription-self-cancel.schema.ts:77` | U | `OwnSubscriptionsResponseSchema` stays `CARD \| MANUAL`: the generic list excludes the payer and the children (AC-3.14) |
| `api/billing/subscription-self-cancel.schema.ts:197,205,213,220,230` | U | cancellation preview of the payer, CARD or MANUAL; a child is refused first (`vertical` becomes nullable separately) |
| `integration/subscription-created.data.schema.ts:33`; `integration/integration-captured-tables.ts:134` | U | the payer is CARD or MANUAL and children emit nothing (D41); the class and the subject change, "CRM feed (D41)" |
| *API and admin (`apps`)* | | |
| `apps/api/src/routes/billing-subscription/read-own-manual-installments.ts:62` | U | stays `PRINCIPAL` (inner joins on the plan): the payer's installment is served by `/agreements/mine` (`openInstallment`) |
| `apps/api/src/routes/billing-subscription/read-subscription.ts:14` | U | pass-through to a `z.string()` |
| `apps/api/src/services/partner-billing-setup/partner-billing-setup.service.ts:106,141,155,192,216,225,240,261,274,291,299,362,371,382`; `apps/api/src/routes/partners/admin/billing-setup.ts:147,167,173`; `apps/admin/src/features/partners/hooks/usePartnerBillingSetup.ts:27`; `apps/admin/src/features/partners/hooks/usePartnerManualPayments.ts:10,50` | U | the standalone Partner setup (action 6, HOS-2196); a Partner vertical inside an agreement is refused before, `VERTICAL_IN_AGREEMENT` (refusal table) |
| *service-core integration (`packages/service-core/src/services/integration/translators`)* | | |
| `translate-subscription-fact.ts:51,52` | X | already returns no `subscription.created` for a child; the skip must cover every event of a child (D41) |
| `translate-subscription-fact.ts:103` | B | the payer's `subscription.created` carries its method and the `agreement` block (D41) |
| `integration-billing-read-port.ts:43,268` | B | reads the payer's terms from its agreement version |
| *service-core billing* | | |
| `addon/purchase-addon-complement.ts:43`; `addon/addon-instance-a5.ts:268,275`; `addon/addon-instance-a6.ts:127,136` | U | COMPLEMENTO rows; purchase is refused on agreement verticals (D20) |
| `grant/permanent-grant-s13.ts:95`; `grant/permanent-grant-s20.ts:97`; `grant/permanent-grant-resume.ts:136` | U | S13 refuses before when a child is live, and no grant coexists with a child (D8) |
| `notice/provider-pause-arrears.ts:47,97` | B | class gate admits `ACUERDO`; `!== 'CARD'` already excludes children and a MANUAL payer |
| `payment/card-next-charge-advance.ts:26,84` | B | admit an `ACUERDO` CARD payer at the class gate (`:85`), cycle from the version; otherwise `next_charge_at` never advances |
| `plan-migration/plan-migration-s37.service.ts:191,290`; `plan-migration/plan-migration-upcoming-notice.ts:71,204` | U | PRIVATE versions never migrate; children excluded by selector |
| `promo/promo-exhaustion.service.ts:56`; `promo/promo-ending-notice.ts:60,87`; `promo/send-promo-ending-notices.service.ts:52` | U | no agreement promo in V1 |
| `promo/redeem-discount-eligibility.ts:107` | B | `=== 'MANUAL'` lets `AGREEMENT` through: refuse an AGREEMENT child with `AGREEMENT_MANAGED` before it (AC-7.3) |
| `reconciliation/sweep/provider-pause-check.ts:24`; `reconciliation/sweep/grace-expiry-check.ts:122,314`; `reconciliation/sweep/lost-rejection-check.ts:27`; `reconciliation/sweep/pending-first-charge-check.ts:20`; `reconciliation/sweep/next-charge-sync.ts:23` | B | admit `ACUERDO` at the class gate; the CARD test already excludes children and a MANUAL payer, which has nothing at the provider |
| `reconciliation/sweep/next-charge-sync.ts:11` | U | a `Pick<>` type |
| `reconciliation/sweep/successor-grace-check.ts:46` | U | succession, unreachable (CHECK) |
| `subscription/admin-subscription-detail.service.ts:64,143`; `subscription/admin-subscription-list.service.ts:85,128` | U | the method is a pass-through (the enum is the change); outside this comparison both reads must take a payer's amount and cycle from its agreement version, because they left join `billing_option` (AC-10.1) |
| `subscription/read-own-plan-state.ts:116,334,367,416,422` | U | the payer and the children never reach the output (AC-3.14); the exclusion itself is a new `ne(…, 'AGREEMENT')` |
| `subscription/admit-succession-predecessor.ts:82` | B | refuse an AGREEMENT child (`VERTICAL_IN_AGREEMENT`, refusal table) before the MANUAL test |
| `subscription/admit-succession-predecessor.ts:94,151` | U | unreachable once `:82` refuses |
| `subscription/arrears-suspension-notice.ts:31,45,57,89,93,100,103,109,115,142,190` | B | a CARD and a MANUAL payer are both suspended; `:138-139` throws on a NULL vertical, so the payer branch builds per-line content first (AC-12.26). A child is never the subject |
| `subscription/cancel-active-subscription.service.ts:262` | B | the S11 decision (who cancelled) is recorded only for a CARD row with a link (`:262-272`): for `ACUERDO` it is recorded whatever the method, or a MANUAL scheduled end derives `PROVIDER_CANCELLED` (AC-12.33) |
| `subscription/cancel-direct-subscription.service.ts:258`; `subscription/revocation-reading.ts:130`; `subscription/cancellation-preview.ts:276` | U | a CARD payer gets the provider cancel, a MANUAL one has none; a child is refused first |
| `subscription/cancel-paused-subscription.service.ts:134`; `subscription/resume-subscription.service.ts:108,131,154,176` | U | unreachable, no agreement pause |
| `subscription/chargeback-suspension-notice.ts:9,45`; `subscription/service-end-s12-chargeback.ts:130` | U | literal `CARD`: only a CARD payer can have a chargeback |
| `subscription/service-end-s12.ts:277,284` | U | a listing add-on's own card cancel (COMPLEMENTO) |
| `subscription/complement-pause-s32.ts:148`; `subscription/complement-resume-s33.ts:53,55`; `subscription/complement-s11-rule.ts:169`; `subscription/complement-selection.ts:29,140,148,175` | U | COMPLEMENTO rows; children excluded by selector |
| `subscription/declare-manual-unpaid.service.ts:105`; `subscription/expire-manual-grace.service.ts:54` (class gate at `:55`); `subscription/open-manual-installment.service.ts:79,98` (class gates at `:80,99`); `subscription/register-late-manual-payment.service.ts:147`; `subscription/register-manual-payment.service.ts:131`; `subscription/manual-installment-opened-notice.ts:30,32,92` | B | gated on `PRINCIPAL` and `MANUAL`: admit the MANUAL payer, with cycle, amount and calendar from the version and its transitions propagated ("Manual payment (D27-D30, D34-D37)") |
| `subscription/register-unallocated-manual-payment.service.ts:98` | U | tests only the method, so it already admits a MANUAL payer; the staff gate and the lock order change (AC-12.28) |
| `subscription/start-manual-subscription.service.ts:89` | U | inserts the standalone MANUAL `PRINCIPAL`; the agreement issues its payer through its own writer |
| `subscription/enter-grace.service.ts:88`; `subscription/exit-grace.service.ts:217`; `subscription/reactivate-suspended.service.ts:199`; `subscription/suspend-for-arrears.service.ts:167`; `subscription/suspend-for-chargeback.service.ts:123` | B | admit `ACUERDO` at the class gate; the CARD test excludes children |
| `subscription/expire-authorization-windows.service.ts:274,341,362` | X | `!== 'MANUAL'` would include `AGREEMENT`: children are excluded at the selector (`findExpiredAuthorizationWindows`) and carry no `provider_link`; a CARD payer gets the provider cancel, a MANUAL one skips the provider |
| `subscription/grace-reminder-notice.ts:70,170`; `subscription/signup-incomplete-notice.ts:66`; `subscription/renewal-notice.ts:120,224` | U | pass-through of the payer's method |
| `subscription/renewal-notice.ts:143`; `subscription/send-renewal-notices.service.ts:97` | U | `CARD`/`MANUAL` only: admits the payer, excludes children (the class gate at `renewal-notice.ts:142` is a separate change) |
| `subscription/temporary-courtesy-preflight.ts:71,127`; `subscription/temporary-courtesy-preview.ts:52,166`; `subscription/reissue-deferred-courtesy.service.ts:77,137` | U | unreachable, courtesy refused first with `AGREEMENT_COURTESY_NOT_AVAILABLE` in the shared preflight (`temporary-courtesy-preflight.ts:79`, D19) |
| `subscription/pause-policy.ts:65` | U | select |
| `subscription/pause-policy.ts:77` | B | refuse `AGREEMENT` and `ACUERDO` alike (`AGREEMENT_PAUSE_NOT_AVAILABLE`, D15, refusal table) |
| `subscription/plan-change-cycle-deadlines.ts:43`; `subscription/request-plan-change.service.ts:289` | U | plan change refused on a child first |
| `subscription/resolve-live-commitment.ts:420` | B | the backstop is a new check placed right after the status check (`:416`) and before the billing-option check (`:417-418`), so it precedes this `MANUAL` test: `AGREEMENT` throws `VERTICAL_IN_AGREEMENT`. A non-pending child already fails `:416` with `COMMITMENT_TAKEN`; S1's earlier check owns that case |
| `subscription/pending-authorization-block.ts:66` | U | feeds the own-subscriptions list, which excludes agreement rows |
| `subscription/s11-service-end.ts:72,169,177,184` | U | pass-through; the `ACUERDO` branch (`readAgreementServiceEndFacts`) runs before these reads |
| `subscription/paying-predecessor-successor.ts:8,16,39,60,90`; `subscription/start-succession.service.ts:130,228,250,284`; `subscription/succession-closer.service.ts:59`; `subscription/succession-replace-unapplied.ts:50`; `subscription/succession-target-guard.ts:59`; `subscription/successor-cut-after-commit.ts:92`; `subscription/successor-cut-writes.ts:39,91,128,161,193`; `subscription/successor-cutter.ts:22`; `subscription/successor-window.ts:13,42`; `subscription/successor-window-credit.ts:42,70`; `subscription/cancel-succession-predecessor-support.ts:41`; `subscription/cancel-succession-predecessor.service.ts:104` | U | succession, unreachable (children and payer carry `succeeds_id` NULL by CHECK) |

`check-payment-method-branches` re-runs a narrower search and fails on a comparison outside its
reviewed inventory. It matches the JS forms (`paymentMethod ===/!== 'CARD'|'MANUAL'`, plus
`'AGREEMENT'` from V1) in the `src` of `packages/service-core`, `packages/db` and `apps/api`,
AND the Drizzle forms `eq(…paymentMethod, …)`, `ne(…)` and `inArray(…)`/`dbInArray(…)` over
`subscriptions.paymentMethod` (also through a schema namespace such as
`dbPackage.subscriptions`), which today appear at 8 sites: `credited-pending.reads.ts:29`,
`creation-sweep.model.ts:152`, `reconciliation-pause-gift.model.ts:47`,
`send-promo-ending-notices.service.ts:52`, `send-renewal-notices.service.ts:97`,
`manual-payment.model.ts:28,89` and `read-own-manual-installments.ts:62`.
**What the guard compares:** its inventory is those comparison SITES, not the audited lines. At
the baseline the JS search returns **67** lines and the Drizzle forms **8** sites, so the frozen
inventory starts at **75** entries and grows by every comparison V1 adds, each reviewed: the
`ne(…, 'AGREEMENT')` exclusions of `read-own-plan-state.ts` (AC-3.14),
`findDeclinedWithProviderLinks` (AC-6.10) and the referral eligibility read (D33), plus each new
JS comparison, for example in `pause-policy.ts`. The audit is the review input that classified
them; the guard does not read it.

### Authorization flow

CARD agreements only (D27, D28): a MANUAL one is accepted by its registered payment ("Manual
payment (D27-D30, D34-D37)"), and `authorizeAgreement` answers 409 `AGREEMENT_NOT_CARD` for it
(step 1).

`authorizeAgreement({ agreementId, versionId, via: SESSION | LINK, payerEmail? })` (no
`returnUrl` input: the terms resolver hands every `ACUERDO` row `buildAgreementReturnUrl`, step
7, so no caller can pass another destination):

**Payer email (the single rule; D31, AC-3.18, AC-4.18).** `payerEmail` is the
email of the MercadoPago account the customer will pay with, typed by the customer. It may be omitted
ONLY when the version's payer has a pending checkout (`PENDING_AUTHORIZATION`, creation applied,
window open): the call then returns the stored checkout and never replaces it. In any other state a
missing email is 422 `VALIDATION_ERROR`, reason `PAYER_EMAIL_REQUIRED`, with nothing written, sent or
consumed (the body is well formed and the refusal depends on state; a malformed email is a 400 of the
body schema), and the island then reveals the empty email field; the check runs in the
unlocked pre-pass, after steps 1 and 2 and before step 2b (so a MANUAL version still answers
`AGREEMENT_NOT_CARD`), and step 4 re-checks the state under the locks (409 if it changed). The bodies are
closed: public `{ token, payerEmail? }`, protected `{ versionId, payerEmail? }`, both with
`StartSubscriptionRequestSchema.shape.payerEmail` (`z.string().trim().email().max(255)`,
`packages/schemas/src/api/billing/subscription-start.schema.ts:10`). The value is not lowercased
when stored; every comparison trims and lowercases, as S1 does (`resolve-live-commitment.ts:428-429`).
It becomes the inserted payer's `declared_payer_email` (step 5), a re-mint overwrites it with the
newly typed one (`mintKeyAfterRejectedCreation`), a replacement writes it on the new payer, and the
provider call sends it as `payer_email` (adapter `mercadopago-payment-provider.ts:304`). A
creations-sweep recreation reuses the stored value, and the sweep searches loose preapprovals by it
(`coalesce(declared_payer_email, users.email)`, `creation-sweep.model.ts:130`). It is never
identity, never echoed by a public response or the page (D21), and shown masked only in protected
responses (AC-4.5). While a checkout is pending, both screens offer it with no email field, and "Use another
MercadoPago email" reveals an empty one (AC-3.18, AC-4.18). The link page field always starts empty.
The My account field, when no checkout is pending, is prefilled with
the remembered MercadoPago email (`GET /api/v1/protected/billing-subscription/payer-email`,
HOS-2616) and, when there is none, with the account email. An agreement's email is NOT remembered
for other purchases: `payment/remember-payer-email.ts:29` keeps admitting only `PRINCIPAL` and
`COMPLEMENTO`, because on the link path whoever holds the link types it.

**Transaction boundaries (minor 3).** Steps 1 and 2 first run once WITHOUT locks, so a refusal
never reaches the provider; then steps 2b and 2c run OUTSIDE any transaction (they call the
provider); then steps 1 to 5 run in ONE transaction that takes its locks in the global order ("Lock
order": customer `users` row -> agreement -> version -> payer -> children -> links), re-checking step 1 under the
locks and re-validating step 2b's outcome in step 3 and step 2c's in step 4 (provider-call rule of
"Lock order"); step 6
and every post-commit cancel run after commit. This is S1's write-then-call
shape (`createPendingAuthorization` commits before `authorizePendingSubscription` calls the
provider, `start-subscription.service.ts:448-497`). **LINK path (M2):** the unlocked pre-pass
first evaluates AC-4.14 rows 1 to 6 (unknown, revoked, expired, consumed with a non-pending live
payer, version or agreement not `OFFERED`, consumed with no live payer), BEFORE step 1 and
therefore before steps 2b and 2c; a hit answers its 404/410 at once, so a dead token never reads or
cancels a preapproval nor enqueues a before-cancel notice (AC-4.17). The transaction evaluates
the same rows 1 to 6 again right after step 1's locks and before step 1's own checks, so on the
LINK path a closed version or agreement answers 410 `VERSION_CLOSED`, never 409
`AGREEMENT_VERSION_NOT_OFFERED`/`AGREEMENT_NOT_LIVE`.

1. Lock the customer's `users` row `FOR NO KEY UPDATE` (AC-9.4), the agreement, then the version `FOR UPDATE`. Agreement `OFFERED` (else
   `AGREEMENT_NOT_LIVE`); version `OFFERED` and `change_kind = 'INITIAL'` (else
   `AGREEMENT_VERSION_NOT_OFFERED`); version `payment_method = 'CARD'` (else 409
   `AGREEMENT_NOT_CARD`, nothing written). SESSION requires the actor to be the customer (else 404).
   Any OTHER agreement of the customer whose status is not `ENDED`/`WITHDRAWN` -> 409
   `AGREEMENT_PREVIOUS_NOT_ENDED` (AC-3.9, D14). This, not the vertical overlap, is what keeps
   AG2 from colliding with `uq_agreement_one_active_per_customer` while the provider charges.
2. `assertNewPaidSignupsOpen` (HOS-1749, D16; CARD only, D36); a refusal writes nothing and
   consumes no link.
2b. **Close the customer's declined attempts with a live provider link (M2, AC-5.6).** S16 can
   leave a declined payer's preapproval LIVE: with the before-cancel notice `NOT_YET_SENT` it
   sets `cancelCall = 'DEFERRED'` (`decline-first-charge.service.ts:142-143`). S1's guard
   `closeDeclinedAttempts` (`close-declined-attempts.ts:11-57`, called at
   `start-subscription.service.ts:378`) cannot
   see a payer, because `findDeclinedWithProviderLinks` filters
   `eq(subscriptions.vertical, input.vertical)` (`subscription.model.ts:518`) and the payer's
   vertical is NULL. `authorizeAgreement` calls the SAME `closeDeclinedAttempts` with
   `{ userId, verticals: <the version's line verticals> }`; it reads each row's preapproval,
   skips a `cancelled` one, sends the before-cancel notice (`FIRST_CHARGE_DECLINED`) and the
   cancel for any other, and throws 409 `ALREADY_EXISTS`, `reason: 'PREVIOUS_ATTEMPT_CLOSING'`
   while any is not yet cancelled (writes nothing, consumes no link). `FindDeclinedInput`
   (`subscription.model.ts:63-67`) changes `vertical: string` to `verticals: readonly string[]`
   and the query becomes `user_id = :userId AND status = 'CHARGE_DECLINED' AND payment_method
   <> 'AGREEMENT' AND (vertical = ANY(:verticals) OR class = 'ACUERDO')` (Drizzle:
   `eq(subscriptions.userId, …)`, `eq(subscriptions.status, 'CHARGE_DECLINED')`,
   `ne(subscriptions.paymentMethod, 'AGREEMENT')`, `or(inArray(subscriptions.vertical, …),
   eq(subscriptions.class, 'ACUERDO'))`). S1 (`:378`), which the
   Partner team setup (action 6) also goes through, and the manual signup
   (`start-manual-subscription.service.ts:77`) pass `[choice.vertical]`, so a standalone signup
   also closes every declined `ACUERDO` payer of the user (AC-6.15). Children never match (no
   link; `ne` above, AC-6.10). The payer reached `CHARGE_DECLINED` through S16, which needs its
   provider link, so the `!row.providerLink -> closing` branch (`close-declined-attempts.ts:18-21`) never fires for it.
   Issuing a MANUAL agreement calls it too, before its transaction (staff then receives the 409).
2c. **Read the attempt to replace (D32, AC-3.17).** When the unlocked pre-pass finds a live
   pending payer that step 4 would REPLACE (an applied creation declared with a different email,
   or a `CREATION_NOT_APPLIED` one), the act reads its preapproval, copying
   `replace-pending-attempt.service.ts:27-48`: the snapshot's `reference` must be the payer's id
   and its status `pending` or `cancelled`; anything else (for example `active`, the customer
   already authorized) -> 409 `ALREADY_EXISTS`, `reason: 'COMMITMENT_TAKEN'`, nothing written and
   that payer's activation proceeds. No write and no cancel happen here. S1's own function cannot be called:
   it and `abandonReplacedPendingAuthorization` (`subscription.model.ts:486-504`) are
   `PRINCIPAL`-only and know no children.
3. Re-validate: lines PRIVATE, cap, AC-1.9, and `findAgreementBlockers({ userId,
   verticals, includeTouristIfVip, at: 'AUTHORIZE' })` (blocking subscriptions and live
   permanent grants, AC-3.7). `findAgreementBlockers` takes `at: 'OFFER' | 'AUTHORIZE'`: with
   `OFFER` its raw result is classified by D52 into warnings and hard blockers in every
   offer/preview/replacement path; ordinary in-line titles are not 409s. It skips children
   (`payment_method = 'AGREEMENT'`) whose payer is the customer's own
   `CANCEL_SCHEDULED` payer (AC-1.7, D14); with `AUTHORIZE` (and `versionId` required) it
   skips exactly the children whose `payer_subscription_id` is a live payer of THIS
   `agreement_version` (`uq_subscription_live_payer_per_version`, at most one): those are the
   rows an earlier press of this same authorization committed, they are `PENDING_AUTHORIZATION`
   (a live status, `subscription.dbschema.ts:44-51`) and, without the exclusion, the second
   press would answer 409 before step 4 and AC-3.3, AC-4.5, the re-mint after a rejected
   creation and the `CREATION_NOT_APPLIED` replacement would be unreachable (AC-3.10). The
   OLD agreement's children while its payer is `CANCEL_SCHEDULED` are NOT skipped at
   `AUTHORIZE` (consistent with D14: the new agreement is authorizable only once the old one is
   `ENDED`); in practice step 1 refuses first with `AGREEMENT_PREVIOUS_NOT_ENDED`, and once the
   old agreement is `ENDED` its children are `CANCELLED` (not live) and block nothing. Every
   other live row (any method, any class listed in AC-1.7) still blocks.
   **Declined re-read (sixth review minor 5).** AFTER the blocker read, the same transaction
   re-runs step 2b's predicate (the widened `findDeclinedWithProviderLinks`) with no provider
   call; any row step 2b did not confirm `cancelled` (typically a standalone PRINCIPAL that went
   `CHARGE_DECLINED` with a deferred cancel after 2b) -> 409 `PREVIOUS_ATTEMPT_CLOSING`, nothing
   written, no link consumed (AC-5.6). No row lock is needed: `CHARGE_DECLINED` is terminal, so a
   row that was live at the blocker read was refused there, and one declined then is still
   declined now.
   **Authorize dry run (seventh review M2; the single definition).** `POST /resolve` (AC-4.12,
   AC-4.14 row 7) and the `authorize` of `GET .../agreements/mine` (AC-3.11) evaluate, without
   locks or writes, steps 1 and 2 and the checks of step 3 EXCEPT the declined re-read: that
   re-read is meaningful only after step 2b's provider confirmations, and
   `findDeclinedWithProviderLinks` keeps returning a historical declined row whose preapproval is
   long cancelled, so in a dry run it would block forever (AC-3.15). Steps 2b and 2c never run either.
   Hence `PREVIOUS_ATTEMPT_CLOSING` is never a dry-run answer (not in
   `AgreementAuthorizeBlockReasonSchema`); only the real authorize returns it, and the client
   shows "processing" for it (AC-3.3). The dry run returns the precise reason: `/agreements/mine`
   shows it, while `/resolve` answers only `state: 'BLOCKED'` and logs it (AC-4.12).
   The 422 refusals this step can produce at authorize (terms that were valid at offer but no
   longer are, AC-3.12): `AGREEMENT_AMOUNT_OUT_OF_RANGE` (staff lowered `maxChargeMinor` below
   the amount) and `AGREEMENT_TOURIST_VIP_REDUNDANT` (a VIP-inheriting
   PRINCIPAL outside the agreement appeared next to its tourist line, AC-1.9). The others
   cannot change after the offer: lines stay PRIVATE (extras 072), the grace rule reads fixed
   constants, and an offered version stays authorizable when its plan version stops being
   current (edge cases).
4. Live payer for the version -> `resolveAgreementPayerReuse`, checks in S1's order
   (`resolve-live-commitment.ts:422-456`):
   - key still in flight (a concurrent press during the first press's provider call) -> 409
     `PREVIOUS_ATTEMPT_IN_PROGRESS` (AC-3.3);
   - `now >= authorization_window_ends_at` (the S3 job, `payment-window-expiry` at minute 23, has
     not abandoned it yet) -> 409 `ALREADY_EXISTS`, `reason: 'COMMITMENT_TAKEN'` (S1's own answer,
     `commitmentTaken()`, `:348`), with no reuse, no write and no provider call: S3 owns that payer
     and reads the provider first (an `active` read activates instead of abandoning), so an inline
     abandon could drop a paid attempt;
   - applied creation, same email or no email -> reuse the checkout URL;
   - applied creation, different email -> REPLACE, cause `PAYER_EMAIL_CHANGED` (D32);
   - `CREATION_NOT_APPLIED` -> REPLACE, whatever the email;
   - rejected or throttled creation -> re-mint on the same payer with the newly typed email.

   A body with no email reaches this step only when the pre-pass saw a pending checkout. If the payer
   is no longer in that state under the locks, the answer is 409 `PREVIOUS_ATTEMPT_IN_PROGRESS`,
   nothing written.

   **REPLACE** writes only when step 2c read this same payer: its status, `provider_link` and
   newest key are unchanged under the lock (else 409 `PREVIOUS_ATTEMPT_IN_PROGRESS`, and the
   client's retry starts over). In this transaction it abandons the payer and its children (S39
   payer variant, S43) with `recordProviderCancellationDecided` (`S39`), then step 5 inserts the
   new payer, children and key; the partial uniques allow it because the old rows are written
   first. After commit, `cancelOurAuthorization` (kind `ATTEMPT_REPLACED`) cancels the old
   preapproval when the read showed it `pending`; a failed cancel is retried by the sweep. A new
   payer means a new `reference`.
   On the LINK path the link records the payer the reuse, re-mint or replacement ends at (the
   "Which payer a link records" rule, AC-4.8, AC-4.11). S1's `PLAN_ALREADY_GRANTED` has no
   counterpart here: D8 already refuses the vertical in step 3.
5. Same transaction: insert payer (`ACUERDO`, `CARD`, `PENDING_AUTHORIZATION`, version id,
   `declared_payer_email`, window from `deadlines.values['10'].cardHours`), insert children
   (`PRINCIPAL`, `AGREEMENT`, payer id, line version, no option, no window,
   `PENDING_AUTHORIZATION`), insert the idempotency key (`PREAPPROVAL_CREATE`, subject =
   payer); for LINK, consume the link (`billing.agreement-link-used` is NOT enqueued here: it waits
   for the activation, AC-4.8, D22). A 23505 on INV:8 ->
   `AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION` (a blocker appeared between step 3 and the
   insert); on `uq_subscription_live_payer_per_version` -> 409 `PREVIOUS_ATTEMPT_IN_PROGRESS`
   with no in-transaction re-read (seventh review minor 4: unreachable, because step 1 holds the
   version lock while step 4 reads the live payer; the mapping is defence only, the client retry
   of AC-3.3 then reaches step 4).
6. Provider phase with `authorizePendingSubscription`. For `ACUERDO` the terms resolver replaces
   everything the function reads from the plan today (`start-subscription.service.ts:189-225`): no
   anchor check, no `assertPlanAcceptsPaymentMethod` (`:198-201`; `plan_version.payment_methods`
   is never read inside an agreement, D27), no billing choice, no promo composition
   (`resolveAuthorizationAmount`), and `buildAgreementReturnUrl` (step 7). Amount, currency, cycle
   and reason come from the version. The `reason`, the text the customer sees in MercadoPago, is
   `Hospeda · <trade_name>`. Everything after `provider.authorize` (`:226-324`) is reused
   unchanged. The agreement path never goes through `createPendingWithPromos` and accepts no
   `promoCode`, so it gets no referee discount either (D33). The request is `everyMonths` 1 or 12,
   agreement `reason` and **no `firstChargeAt`** (EX-38, M9, G11).
   Failures follow S1: REJECTED/429 completes the key with the result `storedCreationRefusal`
   builds, and the next press re-mints; the creations sweep does not recreate after a rejection;
   5xx leaves the key to the sweep. The answers are those of AC-3.19.
   **Reference (lie M15).** Every creation, re-mint, replacement and sweep recreation sends
   `reference` = the payer's id. A first charge names no preapproval
   (`packages/payments/src/fake/fake-lists.json`, M15), so the adapter links it by our
   subscription id in `external_reference`, confirmed by the preapproval's authorized payments
   (`mercadopago-reference-link.ts`), and `payment/authorization-for-reference.ts` filters no
   class, so it finds an `ACUERDO` payer. A first-charge notice may answer `DEFERRED` until that
   confirmation exists; activation and first-credit tests run with M15 on.
7. Return URL, ONE destination for every `ACUERDO` path (AC-3.13). Today
   `authorizePendingSubscription` builds the return URL itself
   (`start-subscription.service.ts:218-221`) from `buildAuthorizationReturnUrl`
   (`authorization-return-url.ts:22-29`), whose path is the hardcoded
   `AUTHORIZATION_RETURN_PATH = '/es/mi-cuenta/suscripcion/'` (`:8`) plus
   `?subscription=<id>`: the session result screen of S1, in Spanish whatever the customer's
   locale. It gains an optional `returnUrlBuilder` input (default: today's builder, so S1 is
   unchanged), and the terms resolver hands every `ACUERDO` row the new
   `buildAgreementReturnUrl({ siteUrl, lang })` in the same file, returning
   `${siteUrl}/{lang}/acuerdo/resultado/` with NO query parameter (no agreement id, no
   subscription id, no token: the page is static and session-blind). SESSION, LINK and the
   creations sweep all use it; S1 rows keep `buildAuthorizationReturnUrl`. `{lang}`:
   - SESSION: the customer's account locale, read as the existing
     `readAccountLocaleByEmail` does (`COALESCE(settings->>'languageWeb', settings->>'language')`,
     `packages/db/src/models/partner/partner-application.model.ts:340-350`), through a by-user-id
     sibling;
   - LINK: `agreement_link.locale` (staff's pick when generating the link, defaulting to
     the same account locale), so the return page matches the link page;
   - creations sweep: the customer's account locale (the sweep does not know the origin);
   - any value outside `es | en | pt`, or none -> `es`.

### Version changes and ending (D5, D14)

`publishAgreementVersion({ agreementId, terms, actor })`:

- Agreement `OFFERED`: the new version replaces the offer (`INITIAL`; AV6 on the old row
  first, then AV1; link revoked). **Validation first (M4, AC-8.15):** under the agreement lock
  and before anything else, the new terms run the SAME validator as `POST /` (one function,
  `validateAgreementTerms({ customerUserId, terms, at: 'OFFER', replacingVersionId })`, with
  `customerUserId` null only when previewing a new customer (D47), who has nothing to block; shared
  by `POST /`, `POST /preview`, `POST /:id/versions/preview` and the replace): `AGREEMENT_NO_LINES`,
  `AGREEMENT_LINE_NOT_PRIVATE`, `AGREEMENT_LINE_NOT_CURRENT`, `AGREEMENT_AMOUNT_OUT_OF_RANGE`
  and `AGREEMENT_GRACE_NOT_BELOW_CYCLE` (both CARD only), `AGREEMENT_TOURIST_VIP_REDUNDANT` (422).
  D52 classifies `AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION` and
  `AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT` as warnings for ordinary in-line titles; only
  D52 hard blockers still refuse (including its cross-vertical VIP 409). `findAgreementBlockers` with
  `replacingVersionId` also skips the children of a live payer of THAT version (the act abandons
  them). A refusal touches nothing. If the old version has a live CARD payer, the act then runs
  branches 1 to 4 of AC-8.6 (their single definition: latest `PREAPPROVAL_CREATE` key,
  definitive refusal, S40 order, fallback) under the provider-call rule of "Lock order". Its
  branch 2 uses the exported `isDefinitiveCreationRefusal` (`resolve-live-commitment.ts:210`):
  only a measured refusal with no earlier ambiguous one proves the provider holds nothing. A bare
  rejection or a throttle falls to the fallback (409 `PREVIOUS_ATTEMPT_IN_PROGRESS`), as in S40.
  A live MANUAL payer has no creation key and takes branch 0 of AC-8.6 (AC-12.32): under the locks,
  payer and children `ABANDONED`, the open installment closed `DECLARED_UNPAID`, AV6, no provider
  call and no cancellation decision. In every case the old payer and children are written
  `ABANDONED` before the new version's rows, or the one-per-vertical index refuses the new
  children. The new terms may carry the other payment method (D35, AC-12.41); a MANUAL result
  issues its payer in the same act only when ready, otherwise waits under AC-21.3.
  Both methods initialize the new version's response-state row in that transaction (A8.4).
  `withdrawAgreement`
  follows the same sequence and adds AG3. Without this, a customer could pay a withdrawn offer
  and the three provider-driven activation sites would loop (`expire-authorization-windows.service.ts`,
  `process-provider-notice.service.ts`, the credited-pending sweep); AC-5.5 is the safety net if it happens anyway.
- Classification for an `ACTIVE` agreement, in this order (minor 9): (a) other payment
  method (D35), other cycle, other lines (a line set compared as `(vertical, plan_version_id)`
  pairs; a line's complements are part of its private version, so they need no comparison of
  their own), other free items, or a higher amount -> 409
  `AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT`; (b) same method, amount, cycle, lines and items -> 422
  `AGREEMENT_VERSION_NO_CHANGE`, whatever `grace_days` says (AC-8.10): a grace-only change is
  NOT a provider-free version in V1, it needs end-and-recreate (V1-b spirit; every version of
  an active agreement is a provider-backed `DECREASE`, so there is one change path); (c) lower
  amount, same method, cycle, lines and items -> `DECREASE`, validated exactly per AC-8.16 (CARD:
  floor and `maxChargeMinor`, grace below `AGREEMENT_CYCLE_MIN_DAYS`, D17; MANUAL: amount above 0
  and no `graceDays`; no line, VIP or blocker re-check in either). The new version copies the
  lines and the free items (D40). A CARD decrease may also carry a new `grace_days`, which applies to grace periods entered
  after AV4, because `resolveGraceDays` reads the payer's version at grace entry and a running
  grace keeps its stored `grace_ends_at`.
- MANUAL agreement `ACTIVE`, lower amount -> `DECREASE` in ONE local transaction (AC-12.29 to
  AC-12.31): under the agreement, version and payer locks, payer `ACTIVE` (while an installment is
  open it is `GRACE_PERIOD`, so 409 `AGREEMENT_PAYER_NOT_ACTIVE`: staff registers that payment
  first) and `next_charge_at > now` (under the payer lock; otherwise the same 409: that installment is
  already due at the old amount and the opening job has not opened it yet, so staff retries after it
  is opened and paid); AV5 on the old version, then the new version is inserted already `ACTIVE` (AV9) with the
  same instant as the old one's `closed_at`, the payer's `agreement_version_id` moves, and
  `billing.agreement-price-decreased` is enqueued. Answer 201 `{ applied: true, status: 'ACTIVE' }`.
  The next installment asks for the new amount; an issued receipt keeps the old one. There is no
  provider, so `APPLYING`, S53, MOT:27, `apply`, `abandon`, the stale check and the whole bullet
  below do not exist for it (`apply` and `abandon` answer `AGREEMENT_VERSION_NOT_APPLYING`).
- CARD agreement `ACTIVE`, same cycle and lines, lower amount -> `DECREASE` (locks: agreement ->
  versions -> payer, "Lock order"): payer `ACTIVE` (RP6
  refuses changes on a paused authorization) and no `APPLYING` version; insert `APPLYING`;
  `recordAmountMutationDecided({ transition: 'S53', changes: [{ field:
  'agreement_version_id', new: <APPLYING id> }] })` in the same transaction;
  `provider.changeAmount`; fresh read. While `APPLYING`, the expected amount is the new amount,
  so the reconciliation retry never reverts it (it re-sends only over the old amount, rule (2)
  of "After `FAILED`"). Then tx: AV5 (old
  -> `SUPERSEDED`) first, then AV4 (new -> `ACTIVE`), then payer
  `agreement_version_id = new`; enqueue `billing.agreement-price-decreased` (M5); answer 201
  `{ applied: true, status: 'ACTIVE' }`. Three other outcomes, each with exactly one answer:
  - **Unknown** (any error that is not a definitive refusal: timeout, network error, 5xx, 429,
    401, 403, 404, or a fresh read that does not show the new amount yet): the version stays `APPLYING`, MOT:27 (`VERSION_DE_ACUERDO_SIN_APLICAR`,
    subject = the payer) is opened, and the answer is 202 `{ versionId, changeKind:
    'DECREASE', applied: false, status: 'APPLYING' }` (never 503, AC-8.14). It is resolved by
    `POST .../apply` (payer not `ACTIVE` -> 409 `AGREEMENT_PAYER_NOT_ACTIVE`; read first, then
    promote, or re-send `changeAmount` when the read shows the old amount; a definitive refusal
    of that re-send -> AV7 and 422 `AGREEMENT_PROVIDER_REJECTED_AMOUNT`; a third amount -> 409
    `AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED` with `details.providerAmountMinor` and nothing sent,
    until staff confirms the re-send with `confirmResendOverAmountMinor`; AC-8.17), by
    `POST .../abandon` (AC-8.12) or by the stale check (AC-8.9).
  - **Definitive refusal** (a `PaymentProviderError` with `code === 'REJECTED'`, the adapter's
    answer to a 400, 409 or 422 (`mercadopago-http.ts:137-143`), and no `transient`): AV7 `FAILED` in a second transaction, nothing else changes, 422
    `AGREEMENT_PROVIDER_REJECTED_AMOUNT` with `details.versionId` (AC-8.13).
  - **Abandon** (`abandonAgreementVersion`, `POST .../versions/:versionId/abandon`, ACC_28):
    fresh read FIRST, outside any transaction; new amount -> promote (AV5, AV4, payer
    `agreement_version_id`, email, MOT:27 lifted) and 409
    `AGREEMENT_VERSION_ALREADY_APPLIED`; the `ACTIVE` version's amount -> AV7 `FAILED` with an
    `agreement_version.failed` event (actor `admin` + id) and MOT:27 lifted through S15, 200; any
    third amount -> the same `FAILED` write and 200, plus MOT:5 `DIVERGENCIA_DE_MONTO` on the
    payer; read failure -> 503 (AC-8.12).
  **Post-provider re-validation (fifth review M1, AC-8.18).** The publish commits `APPLYING` and
  calls the provider outside the lock, so an `abandon` or AG4 can close the version meanwhile.
  Each transaction after the provider call (promote, definitive refusal, unknown outcome with
  MOT:27) re-takes the locks in the global order and acts only if the version is still
  `APPLYING` and the agreement still `ACTIVE`. Otherwise it writes no version row, enqueues
  nothing and opens no MOT:27, and answers 409 `AGREEMENT_VERSION_NOT_APPLYING`; one case adds a
  mark: the agreement is `ACTIVE`, the version was `FAILED` by an abandon, and the fresh read
  shows the NEW amount -> `DIVERGENCIA_DE_MONTO` (MOT:5, subject = the payer, the mark the amount
  comparison already opens for a divergence, `amount-comparison.ts:19,83`; MOT:27 would claim an
  `APPLYING` version that no longer exists). An `ENDED` agreement never gets a mark (its payer is
  terminal and its preapproval cancelled). `apply` and `abandon` check `APPLYING` and an
  `ACTIVE` agreement in their unlocked pre-read before any provider call, and re-validate them
  in the writing transaction, with the same 409 (provider-call rule, "Lock order").
  **After `FAILED`.** `AUTHORIZATION` expected amount = the `ACTIVE` version's amount (no
  `APPLYING` version exists any more); `PERIOD` = the version effective at `chargeCreatedAt`
  (the `ACTIVE` one for charges after the FAILED version's `closed_at`; the closed
  `[created_at, closed_at)` interval of the FAILED version stays `NOT_COMPARABLE`
  `VERSION_APPLYING`, the provider may have charged either amount). The amount retry
  (`amount-comparison.ts:54-78`: inside the window after the latest decision it sends
  `changeAmount` with the expected amount, whatever amount the provider shows) gains two rules
  for `ACUERDO` when the latest decision is `S53` (the single amount-retry rule): (1) the version
  named in its `changes` (`agreement_version_id`) is `FAILED` -> it does not send and returns the
  `AMOUNT_DIVERGENCE` finding instead, so it neither re-sends the abandoned decrease nor pushes the
  old amount over a provider that reports something else; (2) that version is `APPLYING` (seventh
  review M3, AC-8.19) -> it sends only when the provider shows the `ACTIVE` version's (old)
  amount, the one case where re-sending completes the decrease; any third amount -> no send, the
  `AMOUNT_DIVERGENCE` finding (MOT:5 on the payer opened, or accumulated), and MOT:27 keeps its
  own rules (staff resolves through `apply` with the confirmed re-send, AC-8.17, or `abandon`).
  **Re-read before sending (sixth review minor 8).** The expected amount and the
  decision are read at the start of the comparison (`:43-54`), so an `abandon` can commit between
  them and the `changeAmount` at `:62`. For `ACUERDO`, immediately before that call the retry
  re-reads, in a short transaction that takes the agreement and its versions `FOR SHARE` (a prefix
  of "Lock order") and commits before the call, the version status and `findLatest`; if the `S53`
  version is no longer `APPLYING`, or the latest decision changed, it sends nothing and returns no
  finding this run (the next run recomputes). A send that still slips in after that commit leaves
  the provider on the new amount under a `FAILED` version, which the next comparison reports as
  MOT:5 (no retry for a `FAILED` `S53`). The read is defence against a lost or reordered request (M1 is not about
  amounts; EX-39 showed an amount PUT applied).
  **How the retry learns the version (M4).** Today the reader cannot tell: `findLatest`
  (`createRecordedAmountMutationDecisions`, `amount-mutation-decision.ts:73-100`) selects only
  `reason` and `occurredAt`, the port (`amount-mutation-decisions.port.ts:5-10`) types the
  transition `'S30' | 'S37' | 'S10'`, and an unknown `reason` throws `INTERNAL_ERROR`
  (`:89-96`, fail closed), which would break the whole amount comparison for the payer. V1:
  (1) the port's transition becomes `'S30' | 'S37' | 'S10' | 'S53'` and its result gains
  `agreementVersionId: string | null`; (2) `findLatest` also selects `domain_event.changes` and
  returns the `new` value of the `agreement_version_id` change for an `S53` row (`null` for the
  others); (3) the reader keeps reading ONLY `event_type = 'subscription.amount_mutation_decided'`
  on `entity_type = 'subscription'` (`:80-84`), whose writers are `recordAmountMutationDecided`
  for S30, S37, S10 and the new S53. **AV7 is never written there**: every AV7 (publish refusal,
  `apply` refusal, abandon, AG4) records a `domain_event` of the NEW type
  `agreement_version.failed` (entity `agreement_version`, entity id = the version,
  `reason: 'AV7'`, the status change, the actor: staff for the staff acts, the payer writer's
  actor for AG4), added to `DOMAIN_EVENT_TYPES` ("Data Model Changes"), so the amount reader
  never meets an unknown reason. The comparison then reads that version's status and applies the
  rule above.
  **Lifting MOT:27 (minor 2; the single rule).** Every exit of a version from `APPLYING` lifts
  an open MOT:27 on the payer through S15 in the same transaction: promote at publish (none is
  open), promote through `apply` or `abandon` (`liftedBy` = the staff actor), promote through
  the stale check (`liftedBy = SYSTEM_USER_ID`, `packages/db/src/constants/index.ts:27`, the
  fixed id for automated operations, because `reconciliation_mark.lifted_by` is a `users.id`
  FK), and AV7 through abandon, `apply` or AG4 (`liftedBy` = the staff actor when a staff act
  drives it, else `SYSTEM_USER_ID`). MOT:27 never holds payments, so S15's unresolved-payment
  check cannot refuse it.
  **Stuck `APPLYING` (AC-8.9).** The `billing-agreement-consistency-check` job also selects versions in
  `APPLYING` whose `created_at` is older than
  `billing.agreementDefaults.applyingStaleHours` (default 24). For each it does a fresh
  provider read of the payer's preapproval: amount equal to the `APPLYING` version's
  `amount_minor` -> commit AV5 + AV4 + the payer's `agreement_version_id`, enqueue
  `billing.agreement-price-decreased` and lift MOT:27 (rule above), in the same order and transaction
  shape as the normal path, after re-validating that the version is still `APPLYING` and the
  agreement `ACTIVE` (else skip, AC-8.18);
  any other amount, or a read that fails -> open (or keep) the reconciliation mark
  `VERSION_DE_ACUERDO_SIN_APLICAR` (MOT:27) with a Sentry alert and write nothing else (staff decides
  through `POST .../apply`, with the confirmed re-send for a third amount, or `POST .../abandon`,
  which fails the version and opens MOT:5 for a third amount). It never moves a version to
  `FAILED` on its own.
- Agreement `ACTIVE`, anything else -> 409 `AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT`, except
  the no-change case (b) above, which is 422 `AGREEMENT_VERSION_NO_CHANGE`.

`endAgreement({ agreementId, mode: 'SCHEDULED' | 'IMMEDIATE', actor })` (staff, ACC_28).
The existing primitives do not cover every state (S11 leaves only `ACTIVE`,
`cancel-active-subscription.service.ts`; direct cancel leaves only
`SUSPENDED`/`GRACE_PERIOD`, `cancel-direct-subscription.service.ts`), so the matrix, the same for
CARD and MANUAL, is:

| Payer state | SCHEDULED | IMMEDIATE |
|---|---|---|
| `ACTIVE` | S11 (S49), ends at the paid period end | S52 |
| `GRACE_PERIOD` | refused (no paid period to keep; nothing guarantees the next charge) | S52 |
| `SUSPENDED` | refused (same reason) | S52 |
| `CANCEL_SCHEDULED` | idempotent: returns the current `service_ends_at` | S52 (ends now) |
| Agreement `OFFERED`: payer `PENDING_AUTHORIZATION`, or no live payer (never pressed, abandoned or declined) | refused, `allowedModes: []`: use withdraw | refused, `allowedModes: []`: use withdraw |
| agreement `ENDED` or `WITHDRAWN` | `AGREEMENT_NOT_LIVE` | `AGREEMENT_NOT_LIVE` |

Refusals answer 409 `AGREEMENT_END_MODE_NOT_AVAILABLE` with `details.allowedModes` (the admin
copy for `[]` points to "Withdraw offer"). An `OFFERED` agreement is never ended through this
act, payer or not: withdraw is the act that closes an offer (AG3, `end_reason = 'WITHDRAWN'`,
AC-8.5), and silently treating "end" as withdraw would record AG3 under an end request. S52 is
never refused for child drift (M3): under the agreement, version and payer locks ("Lock
order"), in one transaction it writes the
payer `CANCELLED`, propagates `CANCELLED { cause: 'STAFF_CANCELLED' }` with
`onMismatch: 'FORCE'` (S50 for consistent children, drifted live children forced to
`CANCELLED` with their MOT:25 opened and lifted, AC-6.13; coverage loss per child vertical;
the same call runs AG4, rule 8). For a MANUAL payer it also closes the open installment as
`DECLARED_UNPAID`, and that is all: no decision and no provider call (AC-12.34); a transfer that
arrives later is registered as unallocated and opens `COBRO_POSTERIOR_A_LA_BAJA`. For a CARD payer it records
`recordProviderCancellationDecided({ transition: 'S52' })`, and after commit it cancels the
preapproval (`cancelOurAuthorization`, kind `DIRECT_CANCELLATION`, whose template already says
"the service ends today"). A cancel that fails is retried by `our-cancellation-retry`, and a
preapproval that stays live on the closed row is H-7's case (a). Writing first means the
payer can never be left live with a cancelled preapproval. It never reads a refund source or
creates a refund (D14). Then staff offers the new
agreement. A CARD one may be offered while the old payer is `CANCEL_SCHEDULED` and authorized only
once the old agreement is `ENDED` (AC-3.9); a MANUAL one is refused at offer with 409
`AGREEMENT_PREVIOUS_NOT_ENDED` until then (D34), because its children are created by the offer
itself.

Two MANUAL differences around ending. **Scheduled end:** S11 records who cancelled for any
`ACUERDO` payer, not only for a card with a link (`cancel-active-subscription.service.ts:262-272`),
so `end_reason` is derived correctly (AC-12.33), and no installment opens in `CANCEL_SCHEDULED`.
While an installment is unpaid the payer is `GRACE_PERIOD`, so "Cancel agreement" in those days
ends the service at once, and the preview says so. **Revocation (D24, D37):** the act creates the
refund on the manual payment as `REQUESTED` and no money moves; staff returns the money by hand and closes
it with the existing external settlement (`refund/settle-external-refund.service.ts`, AC-12.35).

### Manual payment (D27-D30, D34-D37)

A MANUAL agreement reuses the manual circuit of MP1 to MP6. A `manual_payment` hangs from a
subscription id and stores no amount (`manual-payment.dbschema.ts:11-16`), and `covered_period`
accepts `manual_payment_id` (`covered-period.dbschema.ts:29-32`). The payer owns installments,
covered periods, receipts and refunds; children own none and follow through
`propagatePayerTransition`. There is no new `subscription` transition. DDL: "Data Model Changes".

`SUB/` = `packages/service-core/src/services/billing/subscription/`, `BIL/` =
`packages/service-core/src/services/billing/`, in this section and the next ones.

| Topic | CARD | MANUAL |
|---|---|---|
| Payer and children created | at authorize | in the offer transaction |
| Acceptance | authorization at MercadoPago | the registered payment (D28) |
| First window | `PLAZO:10.cardHours` | `PLAZO:10.manualDays` |
| Term of each later payment | the version's `grace_days` | ten payable days from the opening day, the 1st to the 10th ("Calendar") |
| Signed link | consumed at authorize | read-only, never consumed, revoked at activation |
| Price decrease | `APPLYING` and `changeAmount` | one local transaction (AV9) |
| Provider link, idempotency key, provider cancel | yes | none |
| Freeze (D16) and cap (D10) | apply | do not apply (D36) |

#### Calendar

New file `BIL/agreement/manual-agreement-calendar.ts`, pure, no I/O. It takes instants, and callers
pass `clock.now()` from the injected clock. It reads the Argentina day with `getLocalDateString` and
builds midnights with `getUtcInstantForLocalMidnight`, both with `MARKET_TIMEZONE`
(`packages/utils/src/local-day.ts:28`). Month arithmetic is done on the integers of the
`YYYY-MM-DD` string, never with `setMonth` (`scripts/check-local-date-math.sh`) and never with a
fixed `-3` offset.

- `manualAgreementCalendar.nextInstallmentAt({ entryAt, cycleMonths })` (new): 00:00 of the 1st of
  month `M + cycleMonths + (day >= 15 ? 1 : 0)`, where `M` and `day` are the Argentina month and day
  of `entryAt`.
- `manualAgreementCalendar.installmentTerm({ openedAt })` (new): `{ suspendsAt, lastPayableDay }`.
  `suspendsAt` = the start of `openedAt`'s Argentina day + 10 calendar days, so the term is always ten
  payable days: opened on the 1st, 00:00 of the 11th; opened late, on the 4th, 00:00 of the 14th
  (interpretation of D29 for a job outage, told to the owner).
  `lastPayableDay` is the Argentina day before `suspendsAt`.
- `agreementPeriodEnd({ paymentMethod, cycleMonths, periodStart })` (new, same file): CARD ->
  `billingPeriodEnd` (`SUB/billing-period-end.ts:35`); MANUAL -> `nextInstallmentAt({ entryAt:
  periodStart, cycleMonths })`.

**The end of a MANUAL period is a function of its `period_start` alone.** The three kinds of period
follow from one formula: a first or late period starts at the registration instant, so the entry rule
applies; a recurring one starts on a 1st, so the result is the 1st of the next cycle. Every reader of
a payer's period end must use `agreementPeriodEnd`. `billingPeriodEnd` adds months to the start day,
so from March 20 it would answer April 20. Sites:

| Site of `billingPeriodEnd` | For a payer |
|---|---|
| `SUB/register-manual-payment.service.ts:165` | `next_charge_at` of MP1 |
| `SUB/manual-payment-reimputation.ts:23,31` | not used by the payer, see "Late" |
| `SUB/s11-service-end.ts:49` | `service_ends_at` of a scheduled end |
| `SUB/reactivate-suspended.service.ts:314` | CARD payers only |
| `BIL/payment/card-next-charge-advance.ts:95`, `BIL/notice/mirror-our-cancellation-on-active.ts:72` | CARD payers only |
| `BIL/payment/receipt-snapshot.ts:151` | period shown on the receipt |
| `packages/service-core/src/services/integration/translators/translate-covered-period-fact.ts:137` | `periodEnd` of `payment.credited` |

`complement-s21-charge.ts:55` never sees a payer. A static test lists the callers of
`billingPeriodEnd`, so a new caller must state what it does with an `ACUERDO` row.

**Installment amount.** `agreementAmountAt({ versions, payer, at, purpose: { kind: 'INSTALLMENT' } })`
resolves the version in force. `payer` includes `paymentMethod`, `createdAt` and the compared
payer's `agreementVersionId`; when that version is `INITIAL` it is the single INITIAL candidate,
including a withdrawn one within its interval, and once a `DECREASE` has moved
`agreement_version_id` to it the candidate is the agreement's activated `INITIAL`. This `INITIAL` version covers everything before the first decrease, and a `DECREASE` covers from its
`activated_at`. `at` is the installment's `period_start`. It is the `ACUERDO` branch of
`createCutExpectedAmountPolicy` (`BIL/reconciliation/sweep/comparisons/expected-amount.ts:173-174`),
so the installment mail and the reconciliation get it through the policy they already call.

#### Offer

**A8 amendment:** the following issuance sequence applies only when there are no activation
blockers. AC-21.3 stores a warned MANUAL offer without a family; readiness later runs the
sequence under the same locks. A terms-only offer is not an expired issued installment.

`POST /` and the replacing `POST /:id/versions` with `paymentMethod: 'MANUAL'` call
`issueManualAgreementPayer` (new, `BIL/agreement/issue-manual-agreement-payer.ts`). It follows
`SUB/start-manual-subscription.service.ts:113-150` but cannot call it, because that service needs a
`billingOptionId` (:53) and a plan that accepts MANUAL (:63-70).

1. For an existing customer, outside any transaction, `closeDeclinedAttempts` for the line verticals,
   as the manual start does (:77). It may answer 409 `PREVIOUS_ATTEMPT_CLOSING`, here to staff.
2. One transaction. For a new customer, create the unclaimed account first (D47); for an existing one,
   lock the customer's `users` row `FOR NO KEY UPDATE`, because the children are
   born here and the race with a permanent grant (AC-9.4) moves here. Then lock the agreement and its
   versions when replacing.
3. Run the offer validator plus the checks that CARD runs at authorize: blockers without the
   `CANCEL_SCHEDULED` exclusion, permanent grants, and the re-read of declined attempts. An agreement
   of the customer that is `ACTIVE` answers 409 `AGREEMENT_PREVIOUS_NOT_ENDED` when its payer is
   `CANCEL_SCHEDULED` (D34), else `AGREEMENT_ALREADY_LIVE` (AC-1.4).
4. On a replacement, close the old payer first ("Withdraw and replace" below).
5. Insert AG1 (new agreement only), AV1 with lines and items, the payer (`ACUERDO`, `MANUAL`,
   `PENDING_AUTHORIZATION`, window = now + `deadlines.values['10'].manualDays`), the children, and the
   first installment through `openManualInstallmentInTx` with `period_start = now`.
6. Enqueue `enqueueManualInstallmentUnpaidNotice` (staff) and `enqueueManualInstallmentOpenedNotice`
   (customer), both with their agreement branch.

A 23505 on `uq_subscription_commitment_origin` maps to
`AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION`. There is no idempotency key, no provider call and no
`declared_payer_email`. `assertNewPaidSignupsOpen` keeps its only caller, the card path
(`SUB/start-subscription.service.ts:374`).

#### First window and expiry

The `dueAt` of the first installment is `authorization_window_ends_at`. S3 already skips the
provider for MANUAL (`SUB/expire-authorization-windows.service.ts:274`), and
`abandonPendingAuthorization` closes the `AWAITING` installment
(`packages/db/src/models/subscription/subscription.model.ts:436-446`). Changes:
`findExpiredAuthorizationWindows` admits `ACUERDO`, the S43 propagation runs, and
`enqueueSignupIncompleteNotice` (`SUB/signup-incomplete-notice.ts:63-69`) uses the trade name
instead of a vertical. The agreement stays `OFFERED`; staff replaces the offer to try again.

The link's `linkExpiryDays` is a separate clock. The page shows the installment's
`lastPayableDay`. D52 reuses that setting for a separate commercial response deadline;
the live pending installment window takes precedence, then S3 runs before offer expiry is
evaluated. With a longer response window, S3 leaves the still-valid offer available for staff
reissue and the US-19 adjustment/continuation/contact UI. S3 alone never withdraws the offer.

#### Link page, My account and how to pay

- `POST /resolve` answers `state: 'MANUAL_PAYMENT_DUE'` with `dueAt`, `lastPayableDay` and `howToPay` for a
  MANUAL version whose payer is pending. With no live payer because an issued attempt lapsed,
  it answers 410 `EXPIRED`; a terms-only waiting offer answers generic `BLOCKED`
  (AC-21.3/AC-21.6). Both `authorize` endpoints answer 409 `AGREEMENT_NOT_CARD` before any write.
- `GET .../agreements/mine` carries `paymentMethod`, `howToPay` and `openInstallment:
  { amountMinor, periodStart, dueAt, lastPayableDay, first } | null` for first and recurring installments, and
  `authorize: null` for MANUAL. `howToPay` is filled only while `openInstallment` is not null; with an
  open installment, `null` means the default copy; without one, the card shows no instructions.
- `dueAt` is an exclusive end. For an installment opened on the 1st it is 00:00 of the 11th, so
  formatting it as a date would print the 11th. Both responses and the mail payload also carry
  `lastPayableDay` (`YYYY-MM-DD`): the Argentina day before `dueAt`'s day, for first and recurring
  installments alike. Screens and mails print only `lastPayableDay`, never `dueAt`.
- `readOwnManualInstallments` keeps its inner joins on the plan
  (`apps/api/src/routes/billing-subscription/read-own-manual-installments.ts:59-64`), so the payer
  never appears there as a second card. The Partner page
  (`apps/web/src/pages/[lang]/mi-cuenta/partner/index.astro:265-277`) shows no installment for a
  Partner line of an agreement.
- The generic subscription-attempt cancel still refuses a pending MANUAL offer without a key.
  The owner can instead confirm "Continue without an agreement" through AC-19.7's dedicated
  customer withdrawal, which closes an existing installment with its family.

**Setting (D30).** `billing.manualPaymentInstructions` `{ text }`, at most 2000 characters, trimmed:
a new key in `PlatformSettingsKeySchema`
(`packages/schemas/src/entities/platformSettings/platform-settings.schema.ts:30`), a new case in
`requiredReadPermission` and `requiredWritePermission`
(`packages/service-core/src/services/platformSettings/platform-settings.service.ts:116,141`)
returning `BILLING_MANAGE_AGREEMENTS`, and one card on
`apps/admin/src/routes/_authed/clientes/acuerdos/ajustes.tsx` (new), gated by that same
permission. It is not on `billing/settings.tsx`, because that page requires `BILLING_SETTINGS_VIEW`
and would leave out a holder of `BILLING_MANAGE_AGREEMENTS` alone (AC-10.5). The card says that the
text is public: whoever holds a link reads it. The API resolves it on the server and returns
`howToPay: string | null`; there is no public settings endpoint for it. `null` (unset or blank)
makes the web show the copy of `account.partner.installment.howToPay`
(`packages/i18n/src/locales/es/account.json:2397`) through a new key of the agreement card in the
three locales. The text is rendered as text with `white-space: pre-line`, never as HTML.

#### Activation at registration (MP1)

`register-manual-payment.service.ts` is the fourth activation site, next to the three of "Activation
funnel". It calls `activateAgreementPayer` in its own transaction, so that function accepts a `tx`
and returns its after-commit work.

**Locks.** The order is the one of "Lock order". The installment sits right after the payer because
MP1 locks subscription then installment today (`:102-112`). MP1 reads the class without a lock and, for a
payer, calls `lockAgreementScopeForPayer` before `check()` locks the subscription.

| Line of `register-manual-payment.service.ts` | Change for `ACUERDO` |
|---|---|
| after the ACC_3 step (`:115-127`) | also require `BILLING_MANAGE_AGREEMENTS` (D25); a child id answers `AGREEMENT_CHILD_ACT_ON_PAYER` |
| class gate `subscription.class !== 'PRINCIPAL'` | admit the payer |
| `isLiveSuccessionPredecessor` and `hasOtherLivePrincipal` | skipped: a payer has no succession and no vertical |
| cycle read from `billing_option` | cycle from the version; without this branch every registration ends in `INTERNAL_ERROR` |
| `nextChargeAt` (`:165`) | `agreementPeriodEnd`, from the registration instant for a first installment, from `period_start` otherwise |
| covered period insert, receipt | start = the period's final start |
| `activatePendingAuthorization` and `enqueueSignupConfirmedNotice` (`:269-280`) | `activateAgreementPayer` |
| `reactivateFromGrace` (`:289-295`) | also propagate `GRACE_EXITED` (S46) |
| `afterActivation` and the `RECOVERED` fact (`:302-335`) | dispatch by class: `afterAgreementActivated`; `RECOVERED` with class `ACUERDO` |

**Re-dating the first installment.** In the same transaction, `manual_payment.period_start` becomes
the registration instant. `markRegistered`
(`packages/db/src/models/subscription/manual-payment.model.ts`) gains an optional `periodStart`, as
`markRegisteredFromDeclaredUnpaid` already has, and the existing domain event
`manual_payment.reimputed` records the old and new start. The amount does not depend on it: the
`INITIAL` version covers both instants.

If the version or the agreement is not `OFFERED`, MP1 refuses with 409 and rolls back. The "abandon
and mark" branch of AC-5.5 is for a provider that already authorized, which cannot happen here.

The preview of MP1 answers the period, the next installment and the lines that will activate,
computed with the clock of the preview. The confirmation recomputes them; if midnight of the 15th
passed in between, the result shows the new dates.

After commit: one coverage event per child vertical (first payment only), the payer's
`SUBSCRIPTION_ACTIVATED` fact, and `cancelInheritedTouristVips`. `hasCreditedPayment` already counts
registered manual payments (`BIL/payment/payment-ledger.ts:31-57`), so `charged` is true from this
commit.

#### Recurring installments

`manual-installment-open` runs hourly at minute 13 and `manual-grace-expiry` at minute 43
(`apps/api/src/cron/schedules.manifest.ts:180-191`), in `MARKET_TIMEZONE`
(`apps/api/src/cron/bootstrap.ts:30`). An installment therefore opens at 00:13 of the 1st and an
unpaid agreement is suspended at 00:43 of the 11th, as long as the jobs run on time.

| File | Change for `ACUERDO` |
|---|---|
| `manual-payment.model.ts:27, :88` | both selectors admit the payer |
| `SUB/open-manual-installment.service.ts:53-69` | no `planPolicy` and no plan version: the term comes from `installmentTerm({ openedAt: now })` |
| same, `:80`, `:99` | class gates admit the payer; `applyOverdueScheduledChangeOnReturn` (`:85`) is skipped |
| `SUB/manual-grace-entry.ts:15-22` | accepts an explicit `graceEndsAt` as an alternative to `graceDays` |
| `open-manual-installment.service.ts`, grace write | propagate `GRACE_ENTERED` with the same clock |
| same, `dueAt` and the `GRACE_STARTED` fact | use `suspendsAt`, not `now + graceDays`; class `ACUERDO`, no vertical |
| `SUB/manual-installment-unpaid-notice.ts:52-59` | trade name and lines instead of `vertical` |
| `SUB/manual-installment-opened-notice.ts:118-129` | agreement branch before the plan read: with no plan the mail is silently not sent today |
| `SUB/renewal-notice.ts:131-132, :142, :193`, `SUB/send-renewal-notices.service.ts:95` | admit the payer; plan joins become LEFT joins; the plan and the vertical are required for a `PRINCIPAL` only; the MANUAL payload adds `lastPayableDay` and `howToPay` (AC-16.2) |
| `SUB/grace-reminder-notice.ts:83, :132`, `SUB/send-grace-reminders.service.ts:52` | admit the payer, exclude `payment_method = 'AGREEMENT'`; the date printed is `lastPayableDay` (AC-16.4) |

`grace_started_at` stays the instant of the run, and `grace_ends_at` is the start of that Argentina day
plus 10 days, so `ck_subscription_grace_clock_pair` (`subscription.dbschema.ts:171-173`) holds for any
run. A late run needs no special case: the customer still gets ten payable days, the suspension moves
with them, and `period_start` keeps its calendar start (the 1st), so the period and the next
installment do not move (AC-12.22; interpretation, told to the owner).

Payloads of the two installment mails become a union: the plan shape of today, or
`{ agreement: { tradeName, lines, items }, lastPayableDay, howToPay }`. The strict schema in
`packages/notifications/src/services/outbox/billing-manual-installment-opened-renderers.tsx:30-42`
and the staff one in `billing-manual-payment-renderers.tsx` change with it, in es, en and pt.
`howToPay` is resolved when the mail is enqueued.

#### Unpaid, late and unallocated

**Unpaid (MP2, MP3).** The class gates of `SUB/declare-manual-unpaid.service.ts:105` and
`SUB/expire-manual-grace.service.ts:55` admit the payer, call `lockAgreementScopeForPayer` first ("Lock order") and propagate
`SUSPENDED` (S47). Three branches are needed:

- `SUB/arrears-suspension-write.ts:84-91` records the loss for `vertical ?? ''`: skip it for the
  payer, because the propagation records one per child.
- `SUB/arrears-suspension-notice.ts:138-139` throws on a NULL vertical. MP3 reads the mail content
  before its write (`expire-manual-grace.service.ts:41-44`), so without an agreement branch the payer
  would never be suspended.
- S32 (`declare-manual-unpaid.service.ts:194`) is skipped: children have no add-ons (D20).

**Late (MP4).** `SUB/register-late-manual-payment.service.ts`:

- The gate (`:147`) admits the payer, after `lockAgreementScopeForPayer` ("Lock order"); cycle and amount (`:153-172`) come from the version.
- **The period is always re-dated to the registration instant** and `next_charge_at` is
  `agreementPeriodEnd` from it (interpretation, told to the owner).
  `candidateManualPaymentPeriod` (`SUB/manual-payment-reimputation.ts:17-33`) re-dates only when the
  original period has already ended, so the payer has its own candidate: `{ periodStart: now,
  reimputedFrom: original, nextChargeAt }`. There is no fallback to the original period; a covered
  period with the same start answers `MANUAL_PAYMENT_COVERAGE_CONFLICT`.
- The amount and the receipt price stay those of the original installment (`:311-321`). They cannot
  differ: a decrease needs an `ACTIVE` payer.
- After the status write (`:357-369`), propagate `REACTIVATED { target: 'ACTIVE' }` (S48). Skip the
  overdue scheduled change (`:371`) and the complement ports (`:406-437`); emit one coverage event per
  child (`:400`).
- The preview (`:201-248`, `packages/schemas/src/api/billing/manual-payment.schema.ts:87-107`) answers
  one entry per line instead of one vertical.

**Unallocated (MP6).** `SUB/register-unallocated-manual-payment.service.ts:98` gates on the method
only, so it already accepts a payer. It gains the permission and calls
`lockAgreementScopeForPayer` first ("Lock order"). It changes no state
and qualifies no referral.

#### Price decrease (AV9)

One transaction under the agreement, version and payer locks: re-check that the payer is `ACTIVE` and
`next_charge_at > now` (AC-12.30); AV5 on the old
version; AV9, insert the `DECREASE` version already `ACTIVE` with the same lines and items; move the
payer's `agreement_version_id`; enqueue `billing.agreement-price-decreased`. AV5 and AV9 use one `now`. The
answer is 201 with `applied: true`. S53, MOT:27, the stale-`APPLYING` check, `apply` and `abandon`
are CARD only; the last two answer `AGREEMENT_VERSION_NOT_APPLYING` with no special case. The
AC-8.16 checks run without the provider floor and cap. A different `paymentMethod` in the request
answers `AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT`.

#### Ending

- **Withdraw and replace.** AC-8.6 branches on the `PREAPPROVAL_CREATE` key. A MANUAL payer has none
  and takes branch 0: under the locks, payer and children `ABANDONED` (S43), the
  installment closed with `closeAwaitingForSubscription`, AV6, and AG3 on a withdraw. No provider and
  no cancellation decision. The installment is closed explicitly because
  `abandonReplacedPendingAuthorization` does not do it (`subscription.model.ts:486-504`). On a
  replacement the old rows are closed before the new ones are inserted, or the one-per-vertical index
  refuses the new children.
- **Scheduled end from `ACTIVE` (S11).** `SUB/s11-service-end.ts:98-163` finds the covered period from
  either source and throws without a plan and option (`:113-119`): the payer branch reads the version
  and uses `agreementPeriodEnd`. No installment opens in `CANCEL_SCHEDULED`, because the selector needs
  `ACTIVE`. S11 records who cancelled only for a card with a link
  (`SUB/cancel-active-subscription.service.ts:262-272`), and `end_reason` is derived from that record.
  For `ACUERDO` it is recorded whatever the method, or every MANUAL scheduled end would become
  `PROVIDER_CANCELLED`. S40 on a refused creation is the precedent for a decision with nothing at the
  provider (`SUB/cancel-pending-attempt.service.ts:71-73, 105-113`). The reconciliation inventory joins
  `provider_link` (`reconciliation-inventory.model.ts:167-169`), so it never picks this payer up.
- **From grace or suspension.** Direct cancel, now. Its class gate
  (`SUB/cancel-direct-subscription.service.ts:221`) must admit the payer; it already closes the
  installment (`:172`). From the 1st until the payment is
  registered the payer is in `GRACE_PERIOD`, so "Cancel agreement" on those days ends the service the
  same day. The preview says so.
- **IMMEDIATE (S52).** Closes the open installment and calls no provider. A transfer that arrives later
  goes through MP6 to `COBRO_POSTERIOR_A_LA_BAJA`.
- **Revocation (S36, D37).** The 10 days count from `registered_at`
  (`SUB/revocation-payment.ts:158-197`). The amount helper answers 0 without an option (`:301-309`),
  which rejects as `REVOCATION_AMOUNT_UNAVAILABLE`: it gains the `agreementAmountAt` branch. The refund
  is born `REQUESTED`; staff transfers and closes it with `settleExternalRefund`
  (`BIL/refund/settle-external-refund.service.ts:289`). The revocation dialog says that no money is
  sent automatically.

#### Receipts

MP1 and MP4 issue the receipt on the payer. `buildManualReceiptSnapshot`
(`BIL/payment/receipt-snapshot.ts:287-319`) returns nothing without a plan. `ReceiptSnapshotSchema`
(`packages/schemas/src/api/billing/receipt-snapshot.schema.ts`) gains an optional `agreement:
{ tradeName, lines: [{ vertical, planName, complements: [{ slug, name, quantity }] }] }`, with `plan`
and `vertical` null; `schemaVersion` stays 1 because old snapshots parse unchanged. CARD fills the
same branch. `totalSource` is `INSTALLMENT_PRICE`. The fallback reader has no plan or cycle for a
payer (`apps/api/src/services/payment-receipt/receipt-details-read.ts:208-243`), so it reads the lines
from the version when the snapshot is missing.

#### Pending item (D42)

A new source, `agreement-installment-due.source.ts`, in
`packages/service-core/src/services/pending-items/sources/`, with one line in `createPendingSources`
(`sources/index.ts:47`) and one new value `agreement_installment_due` at the end of
`PendingItemKindSchema` (`packages/schemas/src/api/user/pending-items.schema.ts:9`). It counts the
user's distinct MANUAL payers with an `AWAITING` installment and a live status, `href`
`/mi-cuenta/suscripcion`, severity `warning`: from the 1st to the 10th nothing is overdue, and the
label of `plan_payment_overdue` would say so. Label, icon and copy go to
`PendingItemsBlock.client.tsx` and the three `account.json`.

`countGracePeriodForUser` (`subscription.model.ts:193`) has no class filter today, so it would count
the payer and each child. It excludes `payment_method = 'AGREEMENT'` and MANUAL payers; a CARD payer
in grace still counts once.

#### Admin screen

The register button for an on-time installment exists only in the Partner card, whose hook looks for
a `partner` subscription with method `MANUAL`
(`apps/admin/src/features/partners/hooks/usePartnerManualPayments.ts:44-51`), which an agreement never
has. `LateManualPaymentSection.tsx:72-79` covers only late payments, and no screen calls "unpaid" or
"unallocated". The agreement detail gets one "Payments" block for MANUAL: installments with amount,
period and last day to pay; Register, Declare unpaid, Late payment and Unallocated payment, each with
preview and confirmation. It calls the existing routes with the payer id
(`apps/api/src/routes/billing-subscription/admin/manual-payment.ts:148-286`,
`manual-payment-late.ts`) and reuses `LateManualPaymentSection`.

The extra permission check lives in the services, because the routes do not know the class. The
block shows Register only to an actor who also holds `BILLING_REGISTER_MANUAL_PAYMENT`, Declare unpaid
with `BILLING_DECLARE_MANUAL_UNPAID`, and otherwise names the missing permission (AC-10.6).

#### Edge cases

- **Offer on the 14th, registration on the 15th**: the entry day is 15.
- **First payment registered after the window but before S3 runs**: accepted, as today; S3 then finds
  no pending payer.
- **Two late payments**: the second finds no `DECLARED_UNPAID` installment to apply to and goes
  through MP6.
- **Suspended for months**: no installment opens while `SUSPENDED`, so one late payment returns the
  service and no debt accumulates.
- **Partial transfer**: there are no partial installments. Staff registers when the whole amount has
  arrived.
- **A healthy agreement passes `ACTIVE -> GRACE_PERIOD -> ACTIVE` in every cycle.** Coverage does not
  change, but any screen that shows "in grace" as a problem must read the installment for a MANUAL
  payer and say "payable until <`lastPayableDay`>".

#### Tests

- Unit: `manualAgreementCalendar` with every date of AC-12.43 to AC-12.51, under `TZ=UTC` and
  `TZ=America/Argentina/Buenos_Aires`; `agreementPeriodEnd`; `agreementAmountAt` before, at and after a
  decrease; payload builders without a plan.
- Integration, one `ACUERDO` case in each existing suite of
  `packages/service-core/test/integration/services/` (`manual-installment-open`,
  `manual-installment-opened-notice`, `manual-payment-register`, `manual-payment-register-late`,
  `manual-payment-declare-unpaid`, `manual-payment-unallocated`, `manual-payment-reimputation`,
  `manual-payment-window-elapsed`), asserting payer, children, and that no child has an installment,
  period or receipt. AC-12.9, AC-12.18 and AC-12.19 are real concurrency tests.
- Every existing `PRINCIPAL` manual case stays unchanged: their calendar is HOS-3251.
- API: the D25 gate and the child refusal on both manual payment routes.
- E2E next to `apps/e2e/tests/billing/billing-18-manual-arrears-cycle.spec.ts`: offer, link page,
  register, next installment, suspension, late payment, cancel.

### Referrals (D33)

An agreement customer can be a **referee** (their first payment counts for whoever referred them) and
cannot be a **referrer** while the agreement is their only title. `REF/` =
`packages/service-core/src/services/billing/referral/`.

#### The first charge has two sources

`referral` stores the first charge in `first_charge_payment_id` or in
`first_charge_manual_payment_id`, never both, each with its own unique partial index. The code
carries one value instead of two nullable ids: `ReferralFirstCharge = { source: 'PAYMENT' |
'MANUAL_PAYMENT', id }` (new, in `REF/referral-decisions.ts`), with one mapper to and from the two
columns. `ReferralDecisionRow` (`:10-13`), `decideReferralQualification` (`:44-58`) and
`decideReferralVoid` (`:94-110`) take it in place of `firstChargePaymentId`.
`ReferralSchema` (`packages/schemas/src/api/billing/referral.schema.ts:144`) gains
`firstChargeManualPaymentId`.

A manual payment counts for referrals **only on a payer**. One predicate,
`countsForReferral` (new): the covered period has a `payment_id`, or it has a `manual_payment_id` and
its subscription has class `ACUERDO`. Every read below uses it, so a Partner paying by transfer is
still invisible to the program.

#### Qualification

| File | Change |
|---|---|
| `BIL/payment/credit-payment.service.ts:138-144` | `firstPayment` is computed for `ACUERDO` too; without it the step never runs. The step itself is the existing call (`:447-454`) |
| `REF/referral-qualification.service.ts:120` | the class gate admits `ACUERDO`; the input takes a `ReferralFirstCharge` |
| same, `readHadPriorSubscription` (`:73-91`) | `countsForReferral` instead of `payment_id IS NOT NULL` |
| `SUB/register-manual-payment.service.ts` | for a payer's first installment, call `qualifyReferralIsolated` as the last step of the transaction |

`qualifyReferralIsolated` (`REF/referral-qualification.service.ts:207-218`) runs in a savepoint, so a
failure never rolls the registration back. The referral row is locked last, after every agreement
row, the same relative place it has in `creditPayment`. MP4 and MP6 never qualify: the first payment
of a payer is always MP1.

#### Hold, repair and void

| File | Change |
|---|---|
| `REF/referral-sweep-work.ts:70-88` | raw SQL joins `payment` and filters `s.class = 'PRINCIPAL'`: admit `ACUERDO`, and its manual periods, through `countsForReferral` |
| `REF/referral-reward-store.ts:342-402` (`readRefereeFirstCharge`) | the same; it returns a `ReferralFirstCharge` |
| `REF/referral-reward-engine.service.ts:131-191, 203-247` | write and read the pair of columns |
| `REF/referral-void.service.ts:142-195` (`readHasSecondCharge`) | admit `ACUERDO`; a manual sibling for a manual first charge |
| `REF/referral-void.service.ts:210-267` (`voidReferralForPayment`) | finds the referral by either column |
| `REF/referral-reward-store.ts:311-328` (`readFirstExecutedRefundAt`) | by `refund.manual_payment_id` for a manual source |

**Second manual payment.** Another `REGISTERED` installment of the same payer, with a covered period
credited after `first_charge_at` and not released, with no `EXECUTED` refund and not hung on a
`CONTRACARGO` mark. An unallocated payment has no covered period, so it does not count. For an annual
agreement the hold is met by days, as for an annual card plan.

**Void on a manual refund.** The provider path voids inside `applyExecutedRefund`
(`BIL/payment/apply-executed-refund.service.ts:90-104`). A manual payment never reaches it:
`applyEffects` returns before (`BIL/refund/settle-external-refund.service.ts:236-248`). Its manual
branch therefore runs the same step, `runIsolatedReferralStep` with `VOID_ON_REFUND`, for `TOTAL` and
for a partial scope, because today any executed refund voids. It runs before the early return of the
partial scope. For a manual payment of an ordinary subscription no referral has that id, so it does
nothing. D37's `REQUESTED` refund voids only when it is settled, judged at `executed_at`.

A referral that is already `QUALIFIED` or `REWARDED` is not voided, as today.

#### The agreement customer as referrer

Eligibility is read in one place, `ReferralEligibilityReader.readFacts`
(`packages/db/src/models/referral/referral-eligibility.reads.ts:56-87`). Children are `PRINCIPAL` in
title-emitting statuses, so they would make the customer eligible. `hasPayingSubscription` excludes
`payment_method = 'AGREEMENT'`, and the facts gain `hasAgreement`: a live child exists.
**Agreement-only** (new predicate, `isAgreementOnlyReferrer`) means `hasAgreement`, no other paying
subscription, no running trial and no subscription paused by a courtesy.

| Surface | Behaviour while agreement-only |
|---|---|
| `resolveReferrerViewAccess` (`REF/referrer-view-access.ts:46-64`) | new status `HISTORY_ONLY`, with the program values |
| `getMyReferrals` (`REF/my-referrals.service.ts:165-233`) | the third variant below; `getOrCreateCode` (`:187`) is not called |
| `countReferralUpdates` (`REF/referral-updates.ts:143`) | counts for `HISTORY_ONLY` too: the page that clears the marker is available |
| `findActiveReferralCode` (`REF/referral-attribution.service.ts:105-116`) | reads the owner's facts and answers `ownerUserId: null`, so both the link resolution and the signup read it as an unknown code |
| `listCourtesyCandidates` (`REF/referral-reward-store.ts:181-201`) | excludes `AGREEMENT`, so a banked month never lands on a child |
| reward creation (`REF/referral-reward-engine.service.ts:315`) | `HOLD_INELIGIBLE`: the referral stays `QUALIFIED` and is evaluated again in each run |

`MyReferralsResponseSchema` (`packages/schemas/src/api/billing/my-referrals.schema.ts`) discriminates
on `eligible`. The `eligible: false` side becomes a union on a new `reason`: absent for today's
answer, `'AGREEMENT_ONLY'` with `enabled: true`, `program`, `readAt`, `referrals` and `summary`, and
without `code` or `link`. `ReferralInviteCard.client.tsx:58` shows itself only when `eligible`, so it
needs no change. `ReferralsPanel.client.tsx:115` renders the summary and the list for the new
variant, with one sentence saying that the program is not available with an agreed plan.

The check in `findActiveReferralCode` is only for agreement-only owners. An owner whose subscription
lapsed keeps attributing, as today (the full check happens at reward time). Existing referrals are not
touched: a referee who signed up before the agreement still qualifies, and the reward waits.

**Transitions need no job.** Every surface reads the facts on use. When the agreement ends and the
customer subscribes again, the same code works, because `referral_code` rows are never deleted.

#### Referee discount

No agreement path attaches promotions: neither the authorize path nor the manual offer goes through
`createPendingWithPromos`. `readRefereeEligibility` (`REF/referee-discount.service.ts:119-137`) also
answers `eligible: false` when a covered period satisfies `countsForReferral`, or when a live
agreement child exists. The checkout and `GET` of the referee discount both read it, so they agree.
An agreement that was only offered does not consume the discount.

#### Tests

Unit: the decisions with both sources. Integration: AC-13.1 to AC-13.8 on a real database, with the
repair path exercised by a port that throws. A regression case proves that a Partner manual payment
changes no referral. Reads: agreement only, agreement plus ordinary subscription, agreement plus
trial, agreement ended.

### Complements and free items (D39, D40)

#### How add-ons are stored today

- `addon_version` has a scope and grants two kinds of rows: `addon_version_entitlement` (a key, no
  quota) and `addon_version_limit` (a key and `value >= 0`)
  (`packages/db/src/schemas/vertical/addon-catalog.dbschema.ts:60-140`).
- The price, the verticals and which version is on sale belong to `addon_product`
  (`compatible_verticals`, `version_id`, `retired_at`).
- "Unlimited" is `UNLIMITED_LIMIT_VALUE = 2147483647` for a limit
  (`packages/schemas/src/catalog/unlimited-limit.ts:10`), and an entitlement row with NULL quotas
  resolves to `Infinity` (`packages/verticals/src/effective-set/resolve-effective-set.ts:49-53`).
- How a key accumulates is a property of the key in the catalog, not of the add-on: limits are `SUM`
  except a few `MAX` ones (`packages/schemas/src/catalog/limit-keys.ts:14-98`), and `featured_listing`
  is `MAX` (`entitlement-keys.ts:23`).

An agreement does not create an add-on instance. The complements are folded into the values of the
private plan version, so every reader of the effective set gets them with no change.

#### Folding rule

`foldPrivatePlanComplements` (new, pure, `packages/verticals/src/plan-catalog/fold-private-plan-complements.ts`)
takes the edited entitlements and limits **without complements** and the chosen add-on versions with
their quantities, and returns the rows to store:

1. **Limits.** For each limit key granted by any complement, call the existing `foldListingDelta`
   (`packages/verticals/src/effective-set/fold.ts:138-153`) with `base` = the plan's value
   (`undefined` when it has no row) and one delta per unit (`quantity` copies of the add-on's value).
   So the result is the one the effective set would give today to a customer with that plan and those
   add-ons: `SUM` adds, an unlimited source makes the result unlimited, a missing base counts as 0,
   and `MAX` keeps the highest.
2. **Overflow.** If the result is at or above `UNLIMITED_LIMIT_VALUE` and no source was unlimited,
   refuse with 422 `VALIDATION_ERROR`. Otherwise a large sum would silently read as unlimited.
3. **Entitlements.** For each entitlement key granted by a complement, the stored row is the key with
   `plan_quota` and `trial_quota` NULL. If the plan had the key with a quota, the quota is dropped:
   an add-on entitlement carries none and resolves to `Infinity`, which wins under `MAX`.
4. **Quantity.** An add-on that grants any entitlement, or any limit whose strategy is not `SUM`,
   admits only quantity 1, because a second unit would grant nothing. This includes the departures
   add-on, which grants a permission and 5 departures: more departures are added with the "+5
   departures" one.
5. **Validity is ignored.** `FIXED_DAYS` and `WHILE_SUBSCRIPTION_ALIVE` both last as long as the
   private version is granted.

**Scope widening.** A `LISTING` add-on applies to one listing when it is sold. Folded, it applies to
every listing of the vertical. This is what D39 says for "featured", and the same holds for the other
keys a `LISTING` add-on may grant, the photo limits and the video upload
(`packages/schemas/src/catalog/addon-scope-keys.ts:10-25`). The form says "all listings of <vertical>"
next to such an add-on.

#### Which add-ons can be chosen

Checked on the server, inside the transaction that writes the version. Each refusal is 422
`PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE` with `details: { addonVersionId, why }`:

| `why` | Rule |
|---|---|
| `USER_SCOPE` | only `LISTING` and `VERTICAL_SUBSCRIPTION` |
| `VERTICAL_NOT_COMPATIBLE` | the plan's vertical is in `addon_product.compatible_verticals` |
| `NOT_ON_SALE` | the product is not retired and its `version_id` is the version chosen |
| `QUANTITY_NOT_ALLOWED` | rule 4 above |
| `MISSING_CAPABILITY` | the capability of each granted key (`getLimitKeyCapability`, `getEntitlementKeyCapability`) is in the folded entitlements, as a purchase requires today |
| `NEEDS_EVENT` | the add-on grants `featured_event`: it acts on one event chosen at purchase, and a plan names none |

An add-on that adds nothing (a photo pack over an unlimited plan, or "featured" over a plan that
already has it) is accepted, and the form warns.

`private_plan_complement` stores the add-on version, so a later rename, retirement or new version
changes nothing that was granted. Reading `addon_product` from the plan catalog service is a read;
`check-verticals-no-addon-product-write` forbids only writes. It lives in
`private-plan.service.ts`, in `@repo/service-core`, which belongs to neither half of the boundary guard
(G14, `scripts/check-billing-verticals-boundary.ts`: `packages/payments` and `packages/verticals`).

#### Editing without counting twice

The stored values already include the complements. If a form took them as its starting point and added
the complements again, 50 photos would become 90. So:

- Both write requests (`POST /private-plans` and `POST /private-plans/:planId/versions`) gain
  `complements: [{ addonVersionId, quantity }]` (required, may be empty; no repeated version), and
  their `entitlements` and `limits` are always the values **without** complements. The server folds
  once and stores both.
- `GET /private-plans/options` lists the add-ons that fit the vertical, and `GET /private-plans`
  returns, for the current version, the stored values, `complements:
  [{ addonVersionId, addonId, slug, name, quantity }]`, and `ownEntitlements` and `ownLimits`: the
  values without complements, which fill the form. US-17 derives the same own values before it
  applies an addition and folds the complements again.
- `ownLimits` for a `SUM` key is the stored value minus each complement's value times its quantity.
  An unlimited stored value stays unlimited. A `SUM` result of 0 is returned as 0.
- An entitlement, or a `MAX` limit, granted by a complement cannot be separated from the plan's own
  value. It is returned in the own values with `alsoFromComplement: true`. The form keeps it and shows
  a note. Every other own value carries `false`. The form drops `alsoFromComplement` before sending;
  the write bodies stay closed without it.
- **Dropping a complement** from a new version subtracts its additive (`SUM`) limits. The entitlements,
  the unlimited limits and the `MAX` limits it granted stay in the plan unless staff removes them by
  hand, and the editor warns about it and lists them before saving.
- The same applies when the base is a private version that has complements: the form starts from its
  own values and its complements.

In the wizard, "Add complement" on a line opens this form for the line's private plan and saves a
version before the offer; the line then names the new version. Adding a complement to a private plan
that other agreements use changes nothing for them (AC-2.8).

#### Featured

`syncListingFeatured` (`packages/verticals/src/featured/sync-listing-featured.ts:60-62`) reads
`featured_listing` from the owner's effective set and applies it to every listing of the vertical, so
the folded entitlement needs no code there. A child is a `SUBSCRIPTION` source with a plan version,
not a `TRIAL`, so the trial filter (`:43-48`) does not drop it. What must hold is that every
transition that starts or stops the coverage emits its per-child coverage event: the listener runs
the sync, and the `listing-coverage-reconciler` cron repairs a lost one. `GRACE_PERIOD` and
`CANCEL_SCHEDULED` keep coverage, so listings stay featured. Tourist and Partner have no listings to
feature.

#### Free items

`agreement_version_item` holds the lines. Both write schemas of the agreement gain `items:
string[]`, each trimmed and 1 to 300 characters, at most 20; the position is the array index. The
rows are inserted with their version and never change; AV2 and AV9 copy them. To correct a text while
the agreement is `OFFERED`, staff replaces the offer. On a live agreement it needs a new agreement.

They are plain text written by staff in one language, shown escaped and as written in every locale.
Nothing reads them besides the link page, My account, the confirmation mail, the admin detail and the
CRM feed.

#### What the customer sees

`/resolve`, `/agreements/mine` and the admin detail return `complements: [{ slug, name, quantity }]`
in each line and `items: string[]` in the version. The customer-facing name comes from the add-on
entries that `packages/i18n/src/locales/{es,en,pt}/billing.json` already keeps by slug (`es`:
`:1004`), and `name` (`addon.name`) is the fallback. The quantity is shown only above 1 ("+20 photos
x 2").

#### Tests

Unit, against `foldPlegableSet`: for each add-on of the catalog, folding it into a plan gives the same
effective value as holding the plan and the add-on. This proves the equivalence instead of repeating
the arithmetic. Also overflow, unlimited, missing base, and a round trip: `GET`, then `POST` with what
it returned, stores identical rows. Integration: AC-14.4 through activation, suspension and return,
and the extras 074 refusals.

### Public launches reach private plans (D45)

#### How public plans gain features today

1. **Seed data-migration, additive lane.** It INSERTs the new key into the versions already published,
   with the transaction-local signal `hospeda.catalog_additive_grant` (extras 041). It matches plans by
   slug, so on its own it never reaches a private plan.
2. **Seed data-migration, new version**, plus `reanchorSubscriptionsToVersion`.
3. **Admin (ACC_18)**, `publishPlanVersion` (`plan-publication.service.ts:110`). Existing public
   subscribers stay on their old version until a plan migration (ACC_17).

Extras 041 allows adding an ABSENT key to a published version and refuses every UPDATE, so raising an
existing limit in place is impossible today.

#### One function, in place

`propagateAdditionsToPrivatePlans` (new,
`packages/service-core/src/services/plan-catalog/propagate-additions-to-private-plans.ts`). The three
paths call it inside their own transaction:

```ts
propagateAdditionsToPrivatePlans({
    tx,
    launchKey: string,          // data-migration name, or `plan-version:<id>` from the admin
    now: Date,
    changes: readonly {
        originPlanId: string;   // the PUBLIC plan
        entitlements: readonly { key: string; planQuota: number | null; previousQuota?: number }[];
        limits: readonly { key: string; value: number; previousValue?: number }[];
    }[]
}): Promise<{ affectedPlanIds: readonly string[]; affectedAgreementIds: readonly string[] }>
```

1. Lock the public `plan` rows of `changes`, then the PRIVATE ones with those `origin_plan_id`, all
   `FOR UPDATE` and each set in id order. Publishing a private version takes the same lock on its plan
   (AC-2.10), so the two never cross. Creating a private plan locks its plan of origin `FOR SHARE`
   before it reads the base, so a plan created during a launch either has the addition already or is
   reached by the launch.
2. For **every** version of those plans, current or not, apply the additions to the plan's OWN values
   (`ownEntitlements`, `ownLimits`, "Editing without counting twice") and fold the complements again
   with `foldPrivatePlanComplements`. Every version, because live children, offers and reused plans each
   point at their own one, and all must gain the feature without moving any anchor.
3. Write only the differences: INSERT for an absent key, UPDATE for a raise.
4. Enqueue one email per agreement (below).

| Case in the private plan | Result |
|---|---|
| Entitlement absent | added, with the public plan's `plan_quota`; `trial_quota` is 0 when metered |
| Entitlement present | unchanged, except a quota raise (below) |
| Limit absent | added with the public value, plus its complements if the strategy is `SUM`, or the greater one if it is `MAX` |
| Limit or quota raised in the public plan, own value equal to or above the old public value and below the new one, both at 0 included | raised to the new value |
| Limit or quota raised, own value below the old public value, an own 0 under a public value above 0 included | unchanged: staff lowered it on purpose (D49) |
| Key new in the public plan, which the private plan already had | unchanged: staff set it |
| Own value already equal or higher, or unlimited | unchanged |
| Key removed or lowered in the public plan | unchanged, always |
| `inherits_tourist_vip`, rank, grace, payment methods | never propagated (Tourist VIP would break D18) |

A change that leaves the stored value as it was is not an addition and is not mailed.

**Why in place and not a new private version.** A new version would require moving each child to it.
Agreement lines are immutable and name their plan version, so the agreement and its child would
disagree. In place, no anchor, line or preapproval changes. This is the only way ACC_18 touches a
private plan: as a publication target it still refuses one.

#### Immutability (extras 041, edited)

`trg_plan_version_limit_immutable` and `trg_plan_version_entitlement_immutable` stop using
`reject_catalog_version_change`, which the add-on tables keep, and call
`reject_plan_version_grant_change` (new). An UPDATE passes only when ALL of these hold:
`hospeda.catalog_additive_grant` is not empty; the parent `plan_version.visibility = 'PRIVATE'`; only
`value` (or `plan_quota`) changes; the new value is greater than the old one. Everything else still
raises P0001, and so does every DELETE. One shape needs care: a metered entitlement that becomes
unlimited sets `plan_quota` and `trial_quota` to NULL together, because
`ck_plan_version_entitlement_quotas_together` requires it; the function admits exactly that pair as a
raise. PUBLIC versions keep the rule they have, and adding an absent key needs no change.

`propagateAdditionsToPrivatePlans` sets the signal to `private-plans:<launchKey>` and resets it to empty
before returning. The function reads `plan_version.visibility`, so the edited file ships with migration
0349 or later.

#### Each path, and how a launch opts out

- **Seed.** `grantToPlansBasedOn` (new, `packages/seed/src/data-migrations/helpers/`) is a thin wrapper
  that resolves the public plan by vertical and slug. A migration that adds or raises something on a
  public plan declares it in its `meta` (`SeedMigrationMeta`,
  `packages/seed/src/data-migrations/types.ts:57`, gains the optional field):
  `privatePlans: { mode: 'INCLUDE' } | { mode: 'EXCLUDE', reason: string }`. With `INCLUDE` it must call
  the helper. `check:catalog-additive-grant` fails when a migration numbered after this feature's own
  writes `plan_version_entitlement` or `plan_version_limit` and declares nothing, or declares `INCLUDE`
  without the call. So the default is YES, and forgetting is a red CI, not a silent omission. Older
  migrations are exempt by number.
- **Admin.** `publishPlanVersion` compares the previous current version with the new one, inside its
  transaction, and calls the function with the keys added and the values raised.
  `PublishPlanVersionRequestSchema` gains `includePrivatePlans: boolean` (default `true`) and
  `excludePrivatePlansReason: string` (required when it is `false`, 10 to 300 characters; stored in the
  audit entry). `PlanPublicationConfirmationSchema` gains `privatePlans: { affectedPlans: [{ planId,
  name }], additions: [{ kind: 'FEATURE' | 'LIMIT', key, value }], agreementsToNotify: number }`
  (both in `packages/schemas/src/catalog/plan-publication.schema.ts:76,102`), and the confirmation
  screen shows it with the switch on.
- **Difference to know.** After an admin publication, a private-plan customer has the feature at once,
  while a public subscriber waits for a plan migration, as today. This is what D45 asks for.
- **Cache.** The admin route already calls `invalidateAllEffectiveSets()` after publishing
  (`apps/api/src/routes/plan-catalog/admin/index.ts:155`). The seed has no cache client: entries expire
  on their own within 30 minutes, as for public plans.
- **Not covered:** a feature added to an ADD-ON. AC-14.10 stands.

Accepted limit of AC-17.12: if staff had the private plan editor open before the launch and saves after
it, the new version carries the list from the screen, without the new feature. The editor shows
"changed since you opened it" when a key of the current version is missing from what it sends.

#### The email

`billing.agreement-features-added` (new), es, en and pt.

- **Recipients:** agreements with a line on any version of an affected private plan whose payer is
  `ACTIVE`, `GRACE_PERIOD` or `CANCEL_SCHEDULED`. Not `OFFERED` (its confirmation will show the final
  content), `SUSPENDED` or ended ones: the plan gains the feature anyway.
- **One per agreement and launch**, whatever the number of lines. Dedupe:
  `buildEventOccurrence({ eventId: 'agreement-additions:<launchKey>:<agreementId>' })`.
- **Payload:** `{ locale, tradeName, accountUnclaimed, lines: [{ vertical, additions: [{ kind:
  'FEATURE' | 'LIMIT', label, value }] }] }`. The labels are resolved when it is enqueued, with
  `@repo/i18n` (already a dependency of service-core): `billing.entitlementByAudience.<vertical>.<key>`,
  then `billing.entitlement.<key>`, then `billing.comparison.limitLabel.<key>`. A data-migration runs
  before the new API is deployed, so an old sender could not name a key it does not know. A key with no
  label stops the launch; a test over the whole catalog prevents that.
- **`sendAfter`:** 10:00 Argentina time of the next day, so the feature is deployed by the time the mail
  arrives.
- **Category:** transactional, like the rest of `billing.*`: it reports a change to a paid service and
  cannot be turned off. It sells nothing, states that the price does not change, and has one button to
  "My plan" (none for an unclaimed account, AC-18.10).

#### Tests

Unit: the rule table. Integration: AC-17.1, AC-17.2, AC-17.5 to AC-17.12 and the trigger. Guard
self-tests with a good, a silent and an excluded migration.

### CRM feed (D41)

The outbound integration (HOS-2780) captures row changes with a trigger, and a cron translates them
into contract events. Without changes here it would drop the payer (no vertical), emit status changes
of children it never announced, and fail on a payer refund. `INT/` =
`packages/service-core/src/services/integration/`, `SCH/` = `packages/schemas/src/integration/`.

#### Capture

`INTEGRATION_CAPTURED_TABLES` (`SCH/integration-captured-tables.ts`) and the list of extras
`061-hos2780-integration-capture.trigger.sql:322-335` change together; the existing AC-4 test of
HOS-2780 compares them:

- `subscription`: `agreement_version_id` joins the **watched** columns, so the decrease that moves it
  produces a fact with both versions. `class` and `payment_method` are already keys.
- `plan_version`: `visibility` joins the keys.

No new table is captured. The new columns exist before the trigger names them, because extras run
after `db:migrate`; a missing column raises. The owner check for internal accounts reads
`subscription.user_id`, which the payer has.

#### Schemas and event type

| File | Change |
|---|---|
| `SCH/integration-event-types.ts:16` | add `agreement.version_changed` (19 types), also in `INTEGRATION_EVENT_TYPES_WITHOUT_VERTICAL` (`:65`) |
| `SCH/agreement-version-changed.data.schema.ts` (new) | `{ agreementId, subscriptionId, fromVersionId, toVersionId, previousAmountMinor, amountMinor, currency, effectiveAt }`, strict; registered in `integration-event-data-schemas.ts` |
| `SCH/integration-common.schema.ts:54` | `IntegrationSubscriptionClassSchema` gains `ACUERDO` |
| `SCH/subscription-created.data.schema.ts:25` | optional `agreement` (strict). Refinement: class `ACUERDO` if and only if `agreement` is present, and then `plan` and `addon` are null |
| `SCH/payment-credited.data.schema.ts` | through the class; class `ACUERDO` requires `plan` and `addonInstanceId` null |
| `SCH/integration-event-envelope.schema.ts:212` | the null vertical, below |

**Null vertical.** `checkIntegrationEventSubject` refuses it for `subscription.*` and `payment.*`.
For `subscription.created` and `payment.credited` it is allowed if and only if the class in `data` is
`ACUERDO`. `subscription.status_changed`, `payment.released`, `payment.refunded` and
`payment.chargeback_reversed` carry no class, so the envelope alone cannot tell a payer from a
mistake: the schema accepts null there, and the translators keep the rule with an assertion that a
row of another class always has a vertical (AC-15.8). `trial.*` and `subscription.plan_changed` keep
refusing null.

The type list feeds two database CHECKs, `integration_event_type_check`
(`packages/db/src/schemas/integration/integration-event.dbschema.ts:81-83`) and the one on
`integration_client.event_types` (`integration-client.dbschema.ts:91`). Both are recreated in the
structural migration, or the relay cannot insert the event. The frozen count in
`packages/schemas/test/integration-events/integration-event.schema.test.ts:187` goes from 18 to 19.
The stored `crm` client must be subscribed to the new type, with an admin edit after the deploy.

#### Translators

Two helpers first. `billingSubject` (`INT/translators/billing-values.ts:145-151`) takes the class: for
`ACUERDO` it returns `{ userId, vertical: null }`; for the others it still returns null without a
vertical. A new read port method, `readAgreementTerms({ agreementVersionId })`, returns the agreement
id, trade name, amount, cycle months, method, lines with complements, and items, and
`readAgreementTermsAt({ payerSubscriptionId, at })` resolves the version in force with the rule of
`agreementAmountAt`.

- **`translate-subscription-fact.ts:231-341`.** First line: `payment_method = 'AGREEMENT'` returns
  `[]`, before the class check, for INSERT and UPDATE. That covers status, plan change and succession
  events of children, so no orphan is possible. The class check (`:236`) admits `ACUERDO`.
  `createdDraft` (`:42`) gets the agreement branch from the fact's `agreement_version_id`. A change of
  `agreement_version_id` on an UPDATE emits `agreement.version_changed`, with `effectiveAt` and
  `occurredAt` = the new version's `activated_at`, and natural key
  `agreement.version_changed:<toVersionId>`. A new version that is not a `DECREASE` is refused as
  undecided, because nothing else moves that column.
- **`translate-covered-period-fact.ts:24-70`.** `readCreditTerms` gets an `ACUERDO` branch: `plan` and
  `addonInstanceId` null, cycle months and amount from the version in force at `period_start`. Without
  it, it throws `CREDIT_WITHOUT_PLAN_OPTION`. `periodEnd` (`:137`) uses `agreementPeriodEnd`. For CARD
  the charged amount is still the payment's.
- **`billing-credit.ts`.** `readCreditContext` (`:31-51`) and `readRefundedPayment` (`:147-226`) work
  once `billingSubject` accepts the payer. `readPaymentAmount` (`:69-93`) prices a manual payment by a
  billing option, so it needs the `ACUERDO` branch; it feeds `partial` in `payment.refunded`. The
  refund and chargeback translators need no other change.
- **`translate-catalog-facts.ts:50-58`.** `translatePlanVersionFact` returns `[]` when `visibility` is
  `PRIVATE`. A private version has no `billing_option` (AC-2.5), so the price event cannot fire. The
  integration catalog filters private plans (AC-2.2).

`resolveSubscriptionChain` (`billing-values.ts:44-67`) makes any class other than `PRINCIPAL` its own
chain, so the payer's `chainId` is its own id and `sequence` counts its periods with no change. A new
agreement after an ended one is a new chain.

A MANUAL payer is inserted at the offer, so the CRM sees `subscription.created` in
`PENDING_AUTHORIZATION` before any payment, and `ABANDONED` if it lapses. A replaced offer is another
payer and another `subscription.created`.

#### Backfill and closed accounts

`INTEGRATION_BACKFILL_SOURCES` (`INT/backfill-integration-sources.ts:47`) reads current rows. The
payer's INSERT fact must carry the version the payer was created with, not the current one: the
source rebuilds it as the agreement's `INITIAL` version of that payer. One more UPDATE source yields a
fact per activated `DECREASE` version, windowed at `activated_at`, which gives the same natural key as
the live path. Children go through the translator and produce nothing.

`pseudonymiseIntegrationDataOfUser` (`INT/pseudonymise-integration-data.ts:83`) rewrites only `user.*`
and `listing.*` events today. A trade name can be a person's name and the items are free text, so it
also rewrites `data.agreement` of the account's `subscription.created` events: `tradeName` becomes
`CLOSED_ACCOUNT_DISPLAY_NAME` and `items` an empty list. The translator does the same for an account
that is already closed.

#### Contract text

The owner's document changes first. This block is added at the end of
`.specs/HOS-2780-integraciones-salientes/docs/contract-v1.md`:

```markdown
### Cambio aditivo: acuerdos comerciales (HOS-2211, propuesto)

Un acuerdo comercial es un solo contrato que cubre varias verticales con un único importe. Hospeda lo
informa como **una** suscripción de clase `ACUERDO`. Aditivo, `version` 1. Las suscripciones internas
de cada vertical no emiten ningún evento.

6. **`subscription.created`**: `class` pasa a `'PRINCIPAL'|'COMPLEMENTO'|'ACUERDO'`. Con `ACUERDO`,
   `plan` y `addon` son `null` y viene un campo nuevo, `agreement`, que no aparece en las otras clases:
   `agreement: { agreementId; agreementVersionId; tradeName; amountMinor; currency: 'ARS'; cycleMonths; lines: Array<{ vertical; planId; planName; planVersionId; complements: Array<{ slug; name; quantity }> }>; items: string[] }`
    - `tradeName`: nombre comercial del cliente. `amountMinor`: importe total por ciclo, sin desglose
      por vertical, porque no existe.
    - `lines`: una por vertical. Los planes son privados y no figuran en el catálogo. `complements` son
      los complementos incluidos en el plan; no se cobran aparte ni tienen eventos propios.
    - `items`: beneficios sin cargo en texto libre.
    - Con `paymentMethod: 'MANUAL'` el evento sale cuando Hospeda ofrece el acuerdo, antes del primer
      pago. Con `'CARD'` sale cuando el cliente inicia la autorización.
7. **`subscription.status_changed`**: sin cambio de forma.
9. **`payment.credited`**: `subscriptionClass` acepta `'ACUERDO'`; en ese caso `plan` y
   `addonInstanceId` son `null`. `chargedAmountMinor` es lo cobrado (tarjeta) o el importe del acuerdo
   vigente para el período (pago manual). En un acuerdo de pago manual, `periodEnd` es siempre el
   día 1 de un mes a las 00:00 de Argentina, así que el primer período puede durar más o menos que
   `cycleMonths`.
10, 11 y 13. **`payment.released`**, **`payment.refunded`** y **`payment.chargeback_reversed`**: sin
   cambio de forma.
14. **`agreement.version_changed`** (nuevo): bajó el importe de un acuerdo vigente.
   `{ agreementId; subscriptionId; fromVersionId; toVersionId; previousAmountMinor; amountMinor; currency: 'ARS'; effectiveAt }`
    - `subscriptionId` es la misma suscripción `ACUERDO`; no cambia. Las verticales, los complementos y
      los beneficios tampoco cambian. Un aumento o un cambio de composición es un acuerdo nuevo, con su
      propio `subscription.created`.

- **`subject.vertical` es `null` en todos los eventos de un acuerdo.** Es la segunda excepción a la
  regla «`subscription.*` y `payment.*` siempre traen `subject.vertical` no nulo»; `subject.userId`
  viene siempre. Las verticales están en `agreement.lines`. Los eventos 7, 10, 11 y 13 no llevan la
  clase: el consumidor la conoce por el `subscription.created` del mismo `subscriptionId`.
- La `naturalKey` del evento 14 es `agreement.version_changed:<toVersionId>`.
- Los planes privados no emiten `catalog.changed` ni aparecen en `GET /integrations/catalog`.
- Después de `account.closed`, `tradeName` e `items` de ese cliente no traen datos reales.
- El cliente `crm` tiene que estar suscripto a `agreement.version_changed`. El CRM tiene que aceptar la
  clase `ACUERDO`, `subject.vertical: null` y el evento 14 antes de que se cree el primer acuerdo en
  producción.
```

#### Release gate

The CRM work is a separate issue in the CRM's own repository. It blocks the first agreement in
production, not the merge. The production section of the billing smoke checklist gets one item:
an agreement offered in staging arrives in the staging CRM as one file with its lines, its first
payment and one decrease, and no delivery is left `failed`. An event sent before the CRM is ready is
retried for 7 days and then marked `dead`, so waiting for the retries does not replace the gate.

#### Tests

Unit tests per translator, with fixtures for payer and child in each operation. The relay test
(`packages/service-core/test/integration/services/integration-relay-translate.test.ts`) runs a full
MANUAL and a full CARD agreement and asserts the exact list of events: a missing event and an extra
child event both fail. Backfill after the live run adds zero events.

### Customer account (D47)

An agreement hangs from a `users` row: `agreement.customer_user_id`, `subscription.user_id`, listings,
coverage, receipts and the CRM feed. So a customer without an account gets an unclaimed one (HOS-354)
when the agreement is offered, never before. What HOS-354 already gives:

- `createClientAccount` (`apps/api/src/services/account-claim/client-account.service.ts:61`) creates a
  user with role USER, no password, an unverified email and **no mail**, and gives its creator access.
- `apps/api/src/lib/auth-unclaimed-guard.ts`: signing up, resetting the password or using Google with
  that email later sends the claim link instead, so there is no duplicate account.
- The claim proves the email, sets the password, accepts the terms and publishes the chosen listings.

The signed link authorizes a CARD agreement and staff activates a MANUAL one. Neither needs a login.

#### Lookup and creation

- **Request.** `customer` in `AgreementCreateRequestSchema` is `EXISTING` with a `userId`, or `NEW` with
  `email`, `name` and `customerAsked: true`, the same declaration as HOS-354
  (`AccountCreateInputSchema`). `POST /` and `POST /preview` take it. The preview never creates
  anything; for `NEW` there are no blockers to look for.
- **Lookup.** `POST /customers/lookup`, body `{ email }`. It is a POST so that the email never reaches a
  URL or a log. `available` is `isAccountUsable`
  (`packages/service-core/src/services/accountAccess/account-access.policy.ts:47`): false for a banned
  or system account.
- **Creation.** `createClientAccount` splits into the public function and `createClientAccountInTx({ tx,
  operatorId, data, now })` (new). `agreement-offer.service.ts` receives it as the port
  `createCustomerAccount`, because service-core cannot import `apps/api`. Inside the offer transaction:
  create the account, then validate and write the agreement. If anything fails, no account remains.
- **The email already has an account:** 409 `ALREADY_EXISTS`, `reason: 'AGREEMENT_CUSTOMER_EXISTS'`,
  `details.userId` (`createAccount` inserts with `ON CONFLICT DO NOTHING`, so a race ends here too).
  The wizard switches to that account and shows its blockers. The server never picks an existing
  account on its own, because its subscriptions could change the offer.
- **`EXISTING` with an unavailable account:** 422 `VALIDATION_ERROR`,
  `reason: 'AGREEMENT_CUSTOMER_UNAVAILABLE'`, checked after the `users` lock ("Lock order").
- **Permission.** `BILLING_MANAGE_AGREEMENTS` is enough; `ACCOUNT_ACT_AS_CREATE` is not required (D46).
  The access given to the creator works only if they also hold `ACCOUNT_ACT_AS`: the policy checks that
  permission first (`account-access.policy.ts:109`). An existing account is never modified and gives no
  access to staff, who ask for it as today.

#### Mails to an unclaimed customer

- At the offer, no mail about the account. A MANUAL offer still sends "installment opened", with the
  terms and how to pay.
- While the account is unclaimed, the agreement mails replace the "My account" button with the sentence
  "To manage it online, activate your account with the link we sent you" (no sentence before
  activation, when no link was sent). The payload carries `accountUnclaimed: boolean`, read when
  the mail is enqueued.
- When the agreement is activated, the claim link leaves once, after the commit, through
  `resendClaimLink`. If the process dies in between, the daily `unclaimed-account-sweep` sends it to any
  unclaimed account with an `ACTIVE` agreement and no invite. That needs its own read: `listUnclaimed`
  starts at day 30 (`unclaimed-account-sweep.ts:39`).
- `account.claim-invite` with no listings already has its own copy; it gains an agreement variant: "Your
  agreement is active. Create your password to see it. You do not need it to keep paying."
- The agreement detail offers "Send activation link" (`POST /:id/customer/claim-link`). It goes through
  `resendClaimLink`, which repeats nothing sent in the last 10 minutes.

#### The two rules that would delete a paying customer

- `apps/api/src/services/account-claim/unclaimed-account-sweep.ts` removes an unclaimed account after 60
  days.
- `rejectClaim` ("I did not ask for this", `account-claim.service.ts:177`) removes it at once, from a
  link in a mail.

Both end in `removeUnclaimedAccount` (`:147`), which never asks about billing. Change: inside its
transaction, after `lockAccount`, it returns without removing when the account has an agreement in
`OFFERED`, `ACTIVE` or `ENDED`. Only a `WITHDRAWN` one does not count. The offer locks the same `users`
row, so the two cannot cross.

- **Sweep:** `accountClaimModel.listUnclaimed` excludes those accounts from the removal branch, so
  they do not fill the batch of 200 either. They still get the 30-day reminder once. The operator
  mail of kind `EXPIRING` is not sent for them, because nothing expires.
- **`rejectClaim`:** it answers 404 for any `false` today; `removeUnclaimedAccount` therefore
  returns why it did not remove, and an agreement answers 409 `reason: 'ACCOUNT_HAS_AGREEMENT'`.
  The link stays usable, and the person who created the account is notified with
  `account.claim-operator`, kind `REJECTED_WITH_AGREEMENT` (new kind, no new template).

#### Limits

- **Listings.** Publishing on an unclaimed account is refused, because nobody has accepted the terms
  (`ACCOUNT_UNCLAIMED`, `apps/api/src/middlewares/act-as-guard.ts`, HOS-354 §6.7). Staff can prepare the
  listings and choose which ones go live, and they go live when the customer claims. So an agreement
  can be active and paid with nothing published, and the detail says so. This rule is NOT relaxed.
- **Claim page.** `viewClaim` (`account-claim.service.ts:44`) announces a free trial for each
  vertical of the chosen listings. Verticals covered by the customer's agreement are skipped.
- **Cancelling.** The button lives in My account. An unclaimed customer asks staff, or activates the
  account first. The link page and the mails give the contact.

#### Tests

Integration: AC-18.1 to AC-18.7, including the race of two offers for one new email and a rollback after
the account insert; AC-18.6 with the test clock at day 61.

### Agreement link

One table, `agreement_link`, for agreements only (D43). For a CARD version the link lets the
customer authorize and is consumed by that act. For a MANUAL version it is read-only: `resolve`
shows the terms and how to pay (AC-12.13), `authorize` answers 409 `AGREEMENT_NOT_CARD`, no visit
changes the row, and activation revokes it with `VERSION_CLOSED`, so `billing.agreement-link-used`
is never sent for it.

`agreement-link.service.ts`: `issue` (revokes with `REGENERATED` every link of the subject
whose `revoked_at IS NULL`, open or consumed, M1; returns the token once, never logged; runs in
one transaction that locks the agreement then the version ("Lock order"), re-checks the version
`OFFERED` (else 409 `AGREEMENT_VERSION_NOT_OFFERED`), and maps a 23505 on
`uq_agreement_link_open_agreement_version` to 409 `AGREEMENT_LINK_CONCURRENT_ISSUE` with no
retry, AC-4.19),
`resolve` (by `token_hash`, in the order of the `agreement_link` notes: revoked before
expired before consumed, AC-4.14), `consume` (writes `consumed_subscription_id` per the "Which
payer a link records" rule), `revoke` (revokes EVERY link of the subject
whose `revoked_at IS NULL`, open and consumed, with the given reason: `STAFF_REVOKED` for
`DELETE /:id/payment-link`, AC-4.16; `VERSION_CLOSED` / `ACTIVATED` at activation, AC-4.15;
`VERSION_CLOSED` on withdraw, replace and AG4; the staff `DELETE` takes the same agreement ->
version locks as `issue`, the others run inside their caller's locked transaction). URL
`${HOSPEDA_SITE_URL}/{lang}/acuerdo/#t=<token>` with `{lang}` = the link's `locale`. Public
endpoints take the token only in a POST body, answer `no-store`, are rate limited (below). The
page is session-blind, has no token-specific content, `noindex`, `no-referrer`. Both pages follow
`apps/web/src/pages/[lang]/estadisticas/index.astro`, because `StandaloneLayout` sets neither:
`SEOHead` with `noindex` and nofollow in the head slot, `Referrer-Policy: no-referrer` on the response,
and `'/acuerdo/'` and `'/acuerdo/resultado/'` as `'noindex'` in `NON_SITEMAP_STATIC_PAGES`
(`apps/web/src/lib/seo/static-sitemap-pages.ts:171`), not in `robots.txt`. `issue`
refuses `DECREASE` versions.

**Rate limits (minor 7)**, with the existing middleware in `apps/api/src/middlewares/rate-limit.ts`
(precedent: `apps/api/src/routes/conversations/public/initiate.ts:75,87`, IP plus keyed):

| Endpoint | Limit | Middleware |
|---|---|---|
| `POST /resolve` | 10 per minute per client IP | `createPerRouteRateLimitMiddleware({ requests: 10, windowMs: 60_000 })` (`rate-limit.ts:504`) |
| `POST /authorize` | 10 per minute per client IP AND 5 per minute per token | the same per-IP middleware plus `createKeyedRateLimitMiddleware({ requests: 5, windowMs: 60_000, keyPrefix: 'agreement-link:authorize', keyExtractor: token from the body })` (`rate-limit.ts:1153`), which stores only the SHA-256 of the key, so the token never reaches the store |

**Middleware order for `POST /authorize` (minor 7).** `createKeyedRateLimitMiddleware` calls
`keyExtractor(c)` synchronously (`rate-limit.ts:1166`), so it cannot read the JSON body itself;
the body must be parsed and validated before it runs. The order follows the precedent
(`initiate.ts:75-124` defines the limiters, `:248-249` wires `.use('*', ipRateLimiter)` then
`.post('/', validateBody, emailRateLimiter, …, handler)`): (1) per-IP limiter; (2) inline body
validation against the closed `{ token, payerEmail? }` schema, storing the parsed body under
`_validatedBody` (invalid body -> 400 `VALIDATION_ERROR`, not counted by the token limiter);
(3) the per-token keyed limiter, whose `keyExtractor` reads the token from `_validatedBody`
(no token -> `null`, which skips it); (4) the handler. `POST /resolve` has only (1), (2) and
(4). With `createPublicRoute`, `options.middlewares` run before the factory's own body validation
(`route-factory.ts:305-322`), so (2) is an inline middleware placed there before (3).

Over the limit: 429 `RATE_LIMIT_EXCEEDED` with `Retry-After` (both middlewares). Both skip
under `NODE_ENV=test` unless `HOSPEDA_TESTING_RATE_LIMIT` is set, so the AC-4.13 test sets it.

### Permanent grant exclusion (D8)

Offer, preview and replacement warn about a live permanent grant in a proposed vertical
(`permanent-grant-live-anchors.ts`), according to D52. Authorization and first MANUAL
registration still refuse it; S13 and its preview refuse a vertical with a live child.

### Pricing situation and My account

`PricingSituationResponseSchema` (`pricing-situation.schema.ts:72`) gains
`{ situation: 'AGREEMENT', agreementId, agreementState: 'PENDING_AUTHORIZATION' | 'INCLUDED',
paymentMethod: 'CARD' | 'MANUAL' }` (the agreement version's method; the one shape, also in AC-7.5). `apps/api/src/services/pricing-situation/read-pricing-situation.ts`
returns it right after the `TOURIST_VIP_INHERITED` check (`:43-49`) and before
`findLiveCommitment` (`:51`), whose `SUBSCRIBED` branch throws on a row with no billing option,
when a child in `LIVE_SUBSCRIPTION_STATUSES` exists (the same live set as the S1 refusal, AC-7.6);
it therefore also wins over `GRANTED`. `agreementState` is `PENDING_AUTHORIZATION` exactly when the
child is; for a MANUAL agreement that means its first payment is not registered yet, and the copy
says so (`pendingManual`). Besides `PlanCardCta.client.tsx`, every consumer of the situation gets a branch that
renders no checkout, trial or plan change: `PlanCardTrialGate.client.tsx`,
`TouristPlanAction.client.tsx`, `PlanChangeOffer.client.tsx`, `tourist-menu-plan.ts` and
`use-listing-chat-plan.ts`.

`GET .../agreements/mine` feeds `AgreedPlanCard.client.tsx` (new), which alone renders the payer
and the children. `readOwnSubscriptions` (`subscription/read-own-plan-state.ts:98`) excludes both
with an explicit `ne(payment_method, 'AGREEMENT')` next to its `class = 'PRINCIPAL'` filters
(`:140`, `:208`; AC-3.14). The exclusion lives in the shared reader, so its four consumers
(`read-mine.ts`, `read-signup-notice.ts`, the host dashboard and the MCP `get_my_plan`) never see a
child as an ordinary subscription, and each that must answer something reads the agreement as its
own thing (AC-3.20): `hasBillingPresence` (`apps/web/src/lib/account-billing-presence.ts`) is true
with a live agreement or a pending offer, `MySubscriptions.astro` hides its empty state, and the
dashboard and `get_my_plan` answer "Agreed plan". `countGracePeriodForUser`
(`subscription.model.ts:193`) and the declined-signup notices count a CARD payer once and never a
child (AC-3.21). An open MANUAL installment is one pending item per agreement (D42), from its own source,
and a MANUAL payer in grace is not counted again as overdue (AC-12.53).

### API Design

Admin tier (`/api/v1/admin/billing/agreements`), `createAdminRoute` / `createAdminListRoute`,
permission `BILLING_MANAGE_AGREEMENTS`, action `ACC_28`, error order per
`apps/api/docs/error-contract.md`.

**Where the reason lives (minor 6; the single form).** Every refusal of every tier carries its
reason as the top-level `error.reason` of the error body, which `createErrorResponse` emits
unconditionally (`apps/api/src/utils/response-helpers.ts:309`; the service sets it as the
`ServiceError` reason, as `commitmentTaken()` does with `'COMMITMENT_TAKEN'`,
`resolve-live-commitment.ts:348`). `reason: 'X'` anywhere in this spec means `error.reason`,
never `error.details.reason`; `details.*` (for example `details.cause`, `details.blocking`)
means `error.details`. `handleRouteError` publishes `error.details` outside debug mode only for
the codes in `PUBLIC_DETAILS_ERROR_CODES` and for a closed list of named reasons
(`response-helpers.ts:483-490,725-737`), so
every agreement reason whose details this spec promises (`details.cause` of the 410s,
`details.blocking`, `details.payerSubscriptionId`, `existingAgreementId`, `allowedModes`,
`versionId`, `offeredVersionId`, `previousAgreementId`, `inheritingSubscriptionId`,
`providerAmountMinor`, `addonVersionId`, `why`, and the `userId` of `AGREEMENT_CUSTOMER_EXISTS`) is
added to that list by reason, and to the "R4" table of `apps/api/docs/error-contract.md` in the same PR;
the public LINK path still never attaches `blocking` or ids (D21).

Every `/:id` route answers 404 `NOT_FOUND` for an unknown agreement, and
`/:id/versions/:versionId/*` also for a version that is not of that agreement, before any 409 or 422.

| Method and path | Request | Response | Errors |
|---|---|---|---|
| GET `/` | `page`, `pageSize`, `q`, `status` | `AdminAgreementListResponseSchema` (below) | 400 unknown param |
| GET `/:id` | | `AdminAgreementDetailResponseSchema` (below; never the token) | 404 |
| POST `/customers/lookup` | `{ email }` (closed) | `{ found: false } \| { found: true, userId, displayName, claimed, available }` (D47) | 400 body |
| GET `/customers/:userId/eligibility` | | `AdminAgreementEligibilityResponseSchema`: D52 classifies raw `findAgreementBlockers({ at: 'OFFER' })` into `warnings` and hard `blocking`; ordinary titles do not disable selection. Before method selection use CARD's CANCEL_SCHEDULED rule; MANUAL D34 appears at step 3; line-dependent VIP checks run in preview | 400 malformed id; 404 customer |
| POST `/preview` | `AgreementCreateRequestSchema` (below) | `AdminAgreementPreviewResponseSchema` `{ valid, problems, blocking, warnings }`; same D52 classifier as create/replace; warnings do not make valid false; no writes | 400 body; 404 customer (`EXISTING`) |
| POST `/` | `AgreementCreateRequestSchema` (below) | 201 `{ agreementId, versionId }`; ordinary in-line titles are warnings in eligibility/preview, never refusal | 400 body (incl. duplicate verticals); 422 `AGREEMENT_AMOUNT_OUT_OF_RANGE`, `_GRACE_NOT_BELOW_CYCLE` (CARD), `_TOURIST_VIP_REDUNDANT`, `_LINE_NOT_PRIVATE`, `_LINE_NOT_CURRENT`, `_NO_LINES`; 409 `AGREEMENT_ALREADY_OFFERED`, `_ALREADY_LIVE`, `_VERTICAL_HAS_LIVE_SUBSCRIPTION` ONLY for D52 hard cross-vertical VIP conflict. Ordinary in-line subscriptions/complements and `_VERTICAL_HAS_PERMANENT_GRANT` move to warnings. MANUAL also 409 `AGREEMENT_PREVIOUS_NOT_ENDED` and `PREVIOUS_ATTEMPT_CLOSING`; either method 409 `AGREEMENT_CUSTOMER_EXISTS` and 422 `AGREEMENT_CUSTOMER_UNAVAILABLE`; 404 customer. Never NEW_PAID_SIGNUPS_FROZEN at offer |
| POST `/:id/versions` | `AgreementVersionTermsSchema` (below: `{ paymentMethod, cycle, amountMinor, graceDays, lines, items }`, with lines; no `tradeName`/`internalNotes`) | 201 `{ versionId, changeKind, applied: true, status }` (`INITIAL` replace -> `OFFERED`; confirmed or MANUAL `DECREASE` -> `ACTIVE`); 202 `{ versionId, changeKind: 'DECREASE', applied: false, status: 'APPLYING' }` (CARD, outcome unknown, AC-8.14) | replacing an `OFFERED` offer: exactly the 422/409 of `POST /` except `_ALREADY_OFFERED`/`_ALREADY_LIVE` (AC-8.15), plus 409 `AGREEMENT_PAYER_AUTHORIZING`, `PREVIOUS_ATTEMPT_IN_PROGRESS` (AC-8.6); on an `ACTIVE` agreement: 422 `AGREEMENT_VERSION_NO_CHANGE` (AC-8.10), `AGREEMENT_GRACE_NOT_BELOW_CYCLE`, `AGREEMENT_AMOUNT_OUT_OF_RANGE`, `AGREEMENT_PROVIDER_REJECTED_AMOUNT` (`details.versionId`, version `FAILED`, AC-8.13); 409 `AGREEMENT_PAYER_NOT_ACTIVE`, `_VERSION_CHANGE_IN_PROGRESS`, `_CHANGE_REQUIRES_NEW_AGREEMENT`, `_VERSION_NOT_APPLYING` (closed by a concurrent abandon or AG4 during the provider call, AC-8.18); any state: 409 `AGREEMENT_NOT_LIVE`; never 503 |
| POST `/:id/versions/preview` | `AgreementVersionTermsSchema` (below) | `AdminAgreementPreviewResponseSchema` including D52 warnings, hard blocking and problems; no writes; same validator as replacement with replacingVersionId, AC-8.15 | 400 body; 404; 409 `AGREEMENT_VERSION_NOT_OFFERED` |
| POST `/:id/versions/:versionId/apply` | `{ confirmResendOverAmountMinor?: int }` (closed; empty body allowed) | 200 `{ versionId, status }` (`ACTIVE` when the read shows the new amount; `APPLYING` after a re-send whose outcome is still unknown) | 409 `AGREEMENT_VERSION_NOT_APPLYING`, `AGREEMENT_PAYER_NOT_ACTIVE`, `AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED` (third amount without a matching confirmation, `details.providerAmountMinor`, AC-8.17); 422 `AGREEMENT_PROVIDER_REJECTED_AMOUNT` (`details.versionId`, version `FAILED`, AC-8.17); 503 read failed |
| POST `/:id/versions/:versionId/abandon` | | 200 `{ versionId, status: 'FAILED' }` (old or third amount; a third amount also opens MOT:5, AC-8.12) | 409 `AGREEMENT_VERSION_NOT_APPLYING`, `AGREEMENT_VERSION_ALREADY_APPLIED` (the read showed the new amount: promoted instead); 503 read failed |
| POST `/:id/withdraw` | | 200 (a live pending payer is abandoned in the same act, CARD in S40 order, MANUAL with its installment closed, AC-12.32; drifted children forced, AC-6.13) | 409 `AGREEMENT_VERSION_NOT_OFFERED`; CARD also `AGREEMENT_PAYER_AUTHORIZING`, `PREVIOUS_ATTEMPT_IN_PROGRESS` (AC-8.6) |
| POST `/:id/end` | `{ mode: 'SCHEDULED' \| 'IMMEDIATE' }` | 200 `{ serviceEndsAt }` (IMMEDIATE: the end instant) | 409 `AGREEMENT_NOT_LIVE`, `AGREEMENT_END_MODE_NOT_AVAILABLE` (`details.allowedModes`), S11 rejections; never refused for child drift (AC-6.13) |
| POST `/:id/realign-children` | | 200 `{ realigned: [{ childId, from, to }] }` (AC-6.12) | 404; 409 `AGREEMENT_NO_PAYER`, `AGREEMENT_PAYER_STATE_UNSUPPORTED` |
| POST `/:id/payment-link` | `{ locale?: 'es' \| 'en' \| 'pt' }` (default: the customer's account locale) | 201 `{ url, expiresAt, locale }` | 409 `AGREEMENT_VERSION_NOT_OFFERED`, `AGREEMENT_LINK_CONCURRENT_ISSUE` (AC-4.19) |
| DELETE `/:id/payment-link` | | 204 (revokes every non-revoked link of the offered version, open and consumed, with `STAFF_REVOKED`, AC-4.16) | |
| POST `/:id/customer/claim-link` | | 202 (sends the HOS-354 claim link, "Customer account (D47)") | 404; 409 `ACCOUNT_ALREADY_CLAIMED` |
| GET `/private-plans/options` | `vertical` | `{ basePlans: [{ planId, planVersionId, slug, name, visibility, entitlements, limits, inheritsTouristVip }], complements: [{ addonVersionId, slug, name, maxQuantity, grants }] }`: the plans that can be a base and the add-ons that fit the vertical. The wizard uses only this, because `GET` of the public plan catalog requires `MAINTENANCE_MODE_WRITE`, which only SUPER_ADMIN can hold (`plan-catalog/admin/index.ts:102`, D46) | 400 |
| GET `/private-plans` | `vertical?` | `{ plans: [...] }` ("Private plan fields"; each with `originPlan: { planId, name }`, the stored values, its `complements`, and `ownEntitlements` and `ownLimits`, the values without them) | |
| POST `/private-plans` | `{ vertical, name, slug, description?, basePlanVersionId, entitlements: [{ key, planQuota? }], limits: [{ key, value }], inheritsTouristVip, complements: [{ addonVersionId, quantity }] }` (closed) | 201 `{ planId, planVersionId }` | 400; 404 base; 409 `PRIVATE_PLAN_SLUG_TAKEN`; 422 `PRIVATE_PLAN_BASE_VERTICAL_MISMATCH`, `PRIVATE_PLAN_BASE_HAS_ROLE`, `PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE` (`details.addonVersionId`, `details.why`), `VALIDATION_ERROR` (unknown key, G3; overflow, AC-14.3) |
| POST `/private-plans/:planId/versions` | `{ basePlanVersionId?, entitlements, limits, inheritsTouristVip, complements }` (closed) | 201 `{ planId, planVersionId }` (previous version `current = false`) | 400; 404 plan (unknown or PUBLIC) or base; 409 `PRIVATE_PLAN_CONCURRENT_PUBLISH` (AC-2.10); 422 as above |

**Entitlements and complements in the private-plan bodies (D39).** `entitlements` and `limits` are
the plan's own values, without the complements; the server folds the complements once
(`foldPrivatePlanComplements`) and stores the result ("Complements and free items (D39, D40)").

**MANUAL payment acts reuse the existing admin routes** with the payer's id; no agreement route
duplicates them (`apps/api/src/routes/billing-subscription/admin/`): list installments, register
with its preview and declare unpaid with its preview (`manual-payment.ts:101,148,184,248,280`),
late and unallocated with their previews (`manual-payment-late.ts:121,164,233,264`). They keep their
own permission and add the agreement staff gate (D25, AC-12.37); a child id answers 409
`AGREEMENT_CHILD_ACT_ON_PAYER` (AC-12.21); registering on a closed version or agreement answers 409
`AGREEMENT_VERSION_NOT_OFFERED` or `AGREEMENT_NOT_LIVE`, nothing written. The late preview describes
one vertical today (`packages/schemas/src/api/billing/manual-payment.schema.ts:87-107`); for a payer
it returns one entry per line (AC-12.27).

**Settings.** `billing.agreementDefaults` and `billing.manualPaymentInstructions` (`{ text }`, at
most 2000 characters, D30) use the existing `platform-settings` admin routes (`GET` and `PATCH`
`/{key}`); the per-key gate of the service (`platform-settings.service.ts`) requires
`BILLING_MANAGE_AGREEMENTS` to read or write either. The customer never reads the setting itself:
its text travels as `howToPay` in the two responses below, `null` when empty, and with an open
installment the client then shows the default copy ("the team sends you the details").

Protected tier: `GET /api/v1/protected/billing/agreements/mine` (response below;
`emailUnverifiedOperation: 'READ_OWN'`, like `read-mine.ts`) and
`POST /api/v1/protected/billing/agreements/:agreementId/authorize` (`{ versionId, payerEmail? }`,
closed, "Payer email"; `actAs: 'DENY'`, like S1)
-> `{ payerSubscriptionId, checkoutUrl, reused, declaredPayerEmailMasked }`; errors 400 (malformed
`payerEmail`), 404, 409
`AGREEMENT_VERSION_NOT_OFFERED`, `_NOT_LIVE`, `_NOT_CARD`, `_VERTICAL_HAS_LIVE_SUBSCRIPTION`,
`_VERTICAL_HAS_PERMANENT_GRANT`, `AGREEMENT_PREVIOUS_NOT_ENDED`, `PREVIOUS_ATTEMPT_IN_PROGRESS`,
`COMMITMENT_TAKEN` (step 2c or step 4), `PREVIOUS_ATTEMPT_CLOSING` (step 2b,
AC-5.6), `NEW_PAID_SIGNUPS_FROZEN`; 422 `VALIDATION_ERROR`
with `reason` `PAYER_EMAIL_REQUIRED` (no email and no pending checkout),
`AGREEMENT_AMOUNT_OUT_OF_RANGE` or `AGREEMENT_TOURIST_VIP_REDUNDANT` (step 3, AC-3.12); and the provider answers below. Cancellation uses the existing
protected cancellation and pending-attempt-cancellation endpoints with the payer id; a child
id answers per the refusal table ("Writers that must refuse an AGREEMENT child or the payer"). A
pending MANUAL offer has no creation key, so the generic pending-attempt endpoint does not
cancel it; A8 adds the dedicated customer continuation endpoint (AC-19.7).

**Provider answers of authorize, both tiers (AC-3.19).** The same mapping S1 has
(`apps/api/src/routes/billing-subscription/index.ts:127-172`), extracted to a shared helper: 422
`VALIDATION_ERROR` `PROVIDER_REJECTED` with `details.cause` = `PAYER_EMAIL_NOT_ACCEPTED`,
`PAYER_SITE_MISMATCH` or `CREATION_FAILED`; 503 `PROVIDER_RATE_LIMITED` `PROVIDER_BUSY` and 503
`SERVICE_UNAVAILABLE` `PROVIDER_UNAVAILABLE`, with `Retry-After` when known; 502 `PROVIDER_ERROR`
`CREATION_NOT_APPLIED`. The cause is not agreement data, so the public path carries it too.

Public tier (`/api/v1/public/billing/agreement-links`, no auth, rate limited, `no-store`,
`actAs: 'DENY'`):
`POST /resolve` (`{ token }` -> `AgreementLinkResolveResponseSchema`, below; D21) and
`POST /authorize` (`{ token, payerEmail? }` -> `{ checkoutUrl, reused }`, closed; the response has no
email field of any kind, D21, AC-4.5; `declaredPayerEmailMasked` exists only in the protected
response). Both follow the precedence of AC-4.14. Errors of both: 404 unknown token; 410 `GONE`
with `details.cause` and no agreement data in the body (AC-4.10); 429 `RATE_LIMIT_EXCEEDED`;
and for `/authorize` also 400 (body), 409 `AGREEMENT_NOT_CARD`, `AGREEMENT_NOT_AVAILABLE`, `PREVIOUS_ATTEMPT_IN_PROGRESS`,
`COMMITMENT_TAKEN`, `PREVIOUS_ATTEMPT_CLOSING`, `NEW_PAID_SIGNUPS_FROZEN`, 422
`PAYER_EMAIL_REQUIRED` (no email and no pending checkout), and the provider answers above. The public
tier maps every other `AgreementAuthorizeBlockReasonSchema` value to 409 `AGREEMENT_NOT_AVAILABLE`
(AC-4.12): wherever this spec names one of them for "either path", the link path answers the generic
one. `AGREEMENT_VERSION_NOT_OFFERED` and
`AGREEMENT_NOT_LIVE` are NOT public answers: a version or agreement that is not `OFFERED`
answers 410 `VERSION_CLOSED` at AC-4.14 row 5, evaluated in the unlocked LINK pre-pass and
again under step 1's locks (transaction boundaries, "Authorization flow"), so step 1's own
status refusals and steps 2b and 2c cannot be reached for a dead token (AC-4.17). The public 409/422 bodies carry `code` and `reason`
only, never `details.blocking` or any id (D21); the protected ones carry the details.

**Response schemas (closed, `z.strictObject` at every level; in
`packages/schemas/src/api/billing/agreement-customer.schema.ts`).**

The examples below describe the pre-A8 base. Apply the additive response-state/warnings/welcome
delta in "API and permissions additions" before implementing A8 consumers; public responses
remain closed and never reuse the protected additions. In particular WAITING_FOR_TITLES MANUAL
offers use generic BLOCKED on the public link, not MANUAL_PAYMENT_DUE or expired.

```ts
const AgreementLineSummarySchema = z.strictObject({
    vertical: VerticalEnumSchema,
    planName: z.string(),
    /** Add-ons folded into the line's private plan, by name (D39). */
    complements: z.array(
        z.strictObject({ slug: z.string(), name: z.string(), quantity: z.number().int().positive() })
    )
});

/** Free items of the version, in order (D40). */
const AgreementItemsSchema = z.array(z.string().min(1).max(300)).max(20);

/** CARD only, protected tier only: why the customer cannot authorize right now (the authorize dry run, "Authorization flow"; never PREVIOUS_ATTEMPT_CLOSING). */
const AgreementAuthorizeBlockReasonSchema = z.enum([
    'AGREEMENT_PREVIOUS_NOT_ENDED',
    'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
    'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
    'AGREEMENT_AMOUNT_OUT_OF_RANGE',
    'AGREEMENT_TOURIST_VIP_REDUNDANT',
    'NEW_PAID_SIGNUPS_FROZEN'
]);

export const AgreementsMineResponseSchema = z.strictObject({
    /** At most two: one ACTIVE (its payer may be CANCEL_SCHEDULED) and one OFFERED (D14). ACTIVE first. */
    agreements: z
        .array(
            z.strictObject({
                agreementId: z.string().uuid(),
                status: z.enum(['OFFERED', 'ACTIVE']),
                tradeName: z.string(),
                /** The ACTIVE version of an ACTIVE agreement (never an APPLYING one), the OFFERED one of an OFFERED agreement. */
                version: z.strictObject({
                    versionId: z.string().uuid(),
                    paymentMethod: z.enum(['CARD', 'MANUAL']),
                    amountMinor: z.number().int().positive(),
                    currency: z.literal('ARS'),
                    cycle: z.enum(['monthly', 'annual']),
                    lines: z.array(AgreementLineSummarySchema).min(1),
                    items: AgreementItemsSchema
                }),
                /** CARD and ACTIVE only: the DECREASE being applied (AC-3.16); `version` stays the ACTIVE one. null otherwise. */
                pendingVersion: z
                    .strictObject({
                        amountMinor: z.number().int().positive(),
                        status: z.literal('APPLYING')
                    })
                    .nullable(),
                /** The live payer of that version, or null when none (OFFERED: never pressed, or abandoned). */
                payer: z
                    .strictObject({
                        subscriptionId: z.string().uuid(),
                        status: z.enum([
                            'PENDING_AUTHORIZATION',
                            'ACTIVE',
                            'GRACE_PERIOD',
                            'SUSPENDED',
                            'CANCEL_SCHEDULED'
                        ]),
                        nextChargeAt: z.string().datetime().nullable(),
                        graceEndsAt: z.string().datetime().nullable(),
                        serviceEndsAt: z.string().datetime().nullable(),
                        /** Masked declared payer email (e.g. j***@g***.com), null for MANUAL; protected only (AC-4.5). */
                        declaredPayerEmailMasked: z.string().nullable(),
                        /**
                         * CARD: true while its checkout can be continued (PENDING_AUTHORIZATION, creation
                         * applied, window open), so the card shows no email field (AC-3.18); false otherwise.
                         */
                        checkoutPending: z.boolean(),
                        /**
                         * CARD, PENDING_AUTHORIZATION only: why the provider refused the last creation
                         * (`readCreationRejectionCause`), so a reload keeps the notice; null otherwise.
                         */
                        rejectionCause: SignupRejectionCauseSchema.nullable()
                    })
                    .nullable(),
                /** MANUAL only: the open installment, the first one included (AC-12.14); null otherwise. */
                openInstallment: z
                    .strictObject({
                        amountMinor: z.number().int().positive(),
                        periodStart: z.string().datetime(),
                        /** Exclusive end, never printed: the offer window for the first, `suspendsAt` for the rest. */
                        dueAt: z.string().datetime(),
                        /** YYYY-MM-DD, the day before `dueAt`; the only date the screens print (the 10th when opened on the 1st). */
                        lastPayableDay: z.string().date(),
                        first: z.boolean()
                    })
                    .nullable(),
                /**
                 * MANUAL with an open installment only: billing.manualPaymentInstructions, null when
                 * empty (default copy). Always null without an open installment: the client tells the
                 * two apart by `openInstallment` and then shows no payment instructions.
                 */
                howToPay: z.string().nullable(),
                /** null for ACTIVE and for MANUAL; for a CARD OFFERED, whether "Authorize" is enabled. */
                authorize: z
                    .discriminatedUnion('allowed', [
                        z.strictObject({ allowed: z.literal(true) }),
                        z.strictObject({
                            allowed: z.literal(false),
                            reason: AgreementAuthorizeBlockReasonSchema,
                            /** Only with AGREEMENT_PREVIOUS_NOT_ENDED. */
                            previousAgreementId: z.string().uuid().optional(),
                            /** Only with AGREEMENT_PREVIOUS_NOT_ENDED: the old payer's service_ends_at. */
                            availableAfter: z.string().datetime().optional(),
                            /** Only with the two VERTICAL_HAS_* reasons (the customer's own rows). */
                            blockingVerticals: z.array(VerticalEnumSchema).optional()
                        })
                    ])
                    .nullable()
            })
        )
        .max(2)
});

export const AgreementLinkResolveResponseSchema = z.discriminatedUnion('state', [
    z.strictObject({ state: z.literal('AUTHORIZABLE'), ...summary }),
    z.strictObject({ state: z.literal('CHECKOUT_PENDING'), ...summary }),
    z.strictObject({
        state: z.literal('BLOCKED'),
        ...summary // no reason: it would describe the customer's other billing (AC-4.12)
    }),
    z.strictObject({
        state: z.literal('MANUAL_PAYMENT_DUE'),
        ...summary,
        dueAt: z.string().datetime(), // exclusive end, never printed, as in openInstallment
        lastPayableDay: z.string().date(),
        howToPay: z.string().nullable()
    })
]);
// summary = { customerTradeName: z.string(), lines: z.array(AgreementLineSummarySchema).min(1),
//   items: AgreementItemsSchema,
//   amountMinor: z.number().int().positive(), currency: z.literal('ARS'),
//   cycle: z.enum(['monthly', 'annual']), linkExpiresAt: z.string().datetime() }
```

- `state` is the closed set `AUTHORIZABLE | CHECKOUT_PENDING | BLOCKED | MANUAL_PAYMENT_DUE`. The
  first three are CARD; a MANUAL version answers only the fourth, while its payer is pending, and
  410 `EXPIRED` when it has no live payer (its window passed, AC-4.14). Expired, replaced,
  revoked, used and closed links are NOT states: they are 410 errors whose body carries no
  agreement data (AC-4.10), and an unknown token is 404. `POST /resolve` is the endpoint that
  yields the page's "blocked" state (`state: 'BLOCKED'`, from the same dry run as
  `/agreements/mine`); `POST /authorize` re-runs the real checks and answers 409
  `AGREEMENT_NOT_AVAILABLE` (or the freeze) when a refusal appeared after the resolve (AC-4.12).
- For a CARD version, a missing or refused email is a form state, not a `state`: the page shows the
  email field in `AUTHORIZABLE`; in `CHECKOUT_PENDING` it shows "Continue to MercadoPago" and reveals
  the empty field on "Use another MercadoPago email", or on a 422 `PAYER_EMAIL_REQUIRED` (AC-4.18).
- `/agreements/mine` lists agreements `OFFERED`, or `ACTIVE` with a live payer; an `ENDED` or
  `WITHDRAWN` one is never listed. The simultaneous pair of D14 (old `ACTIVE` with payer
  `CANCEL_SCHEDULED`, new `OFFERED` with `authorize.allowed = false` and
  `AGREEMENT_PREVIOUS_NOT_ENDED`) is the AC-3.11 case.
- Both responses carry no email (except the protected `/agreements/mine` payer's masked
  `declaredPayerEmailMasked`), tax id, `internal_notes`, entitlement or limit detail; a test
  asserts `strictObject` rejects an extra key. `rejectionCause` and `checkoutPending` exist only in the
  protected `/agreements/mine`, never in a public response.
- The public `AgreementLinkAuthorizeResponseSchema` is `z.strictObject({ checkoutUrl:
  z.string().url(), reused: z.boolean() })`; the protected one adds `payerSubscriptionId` and
  `declaredPayerEmailMasked: z.string().nullable()`.

**Admin request schemas (M1; closed, `z.strictObject`; same file as the admin responses).**

```ts
const AgreementLineInputSchema = z.strictObject({
    vertical: VerticalEnumSchema,
    planVersionId: z.string().uuid()
});

const agreementTermsShape = {
    paymentMethod: z.enum(['CARD', 'MANUAL']),
    cycle: z.enum(['monthly', 'annual']),
    amountMinor: z.number().int(),
    /** CARD: required. MANUAL: null, its term is the calendar (D29). */
    graceDays: z.number().int().nonnegative().nullable(),
    lines: z
        .array(AgreementLineInputSchema)
        .refine((lines) => new Set(lines.map((l) => l.vertical)).size === lines.length, {
            message: 'one line per vertical'
        }),
    /** Free items, in display order (D40). */
    items: z.array(z.string().trim().min(1).max(300)).max(20)
};

/** (paymentMethod === 'CARD') === (graceDays !== null), as ck_agreement_version_grace_method. */
const graceMatchesMethod = (t: { paymentMethod: 'CARD' | 'MANUAL'; graceDays: number | null }) =>
    (t.paymentMethod === 'CARD') === (t.graceDays !== null);

/** The terms of one version: POST /:id/versions takes exactly this (lines and items included). */
export const AgreementVersionTermsSchema = z
    .strictObject(agreementTermsShape)
    .refine(graceMatchesMethod, { path: ['graceDays'] });

/** An existing account, or the data of the unclaimed one the offer creates (D47). */
const AgreementCustomerSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('EXISTING'), userId: z.string().uuid() }),
    z.strictObject({
        kind: z.literal('NEW'),
        email: AccountAccessEmailSchema, // existing: trims and lowercases
        name: z.string().trim().min(2).max(100),
        customerAsked: z.literal(true) // same declaration as HOS-354
    })
]);

/** POST / and POST /preview. tradeName and internalNotes are agreement-level, set once at offer. */
export const AgreementCreateRequestSchema = z
    .strictObject({
        ...agreementTermsShape,
        customer: AgreementCustomerSchema,
        tradeName: z.string().trim().min(1).max(120), // agreement.trade_name varchar(120) NOT NULL
        internalNotes: z.string().max(2000).optional() // agreement.internal_notes
    })
    .refine(graceMatchesMethod, { path: ['graceDays'] });
```

A duplicate vertical is a body-shape error (400 `VALIDATION_ERROR`; it would also violate
`uq_agreement_version_line_vertical`). An EMPTY `lines` array passes the body schema on purpose:
`validateAgreementTerms` answers it as 422 `AGREEMENT_NO_LINES`, so the preview can list it
among its `problems` and the existing reason stays reachable; the amount range and the grace
rule are likewise 422 business checks (AC-1.3, AC-1.8), not schema bounds. A version carries no
`tradeName` or `internalNotes` (V1 exposes no edit of either); an `INITIAL` replace and a
`DECREASE` both send the full line and item sets (the classification compares them, AC-8.16).

**Admin response schemas (minor 12; closed, `z.strictObject`; in
`packages/schemas/src/api/billing/agreement-admin.schema.ts`).** Staff-only, so they may carry
ids, the customer email and `internalNotes`; never a token or token hash. The payer and child
statuses use the existing `AdminSubscriptionStatusSchema` (`subscription-admin.schema.ts:5`):
`@repo/schemas` cannot import `SUBSCRIPTION_STATUSES`, which lives in `@repo/db`.

```ts
const AdminAgreementLinkStateSchema = z.strictObject({
    /** NONE: no link was ever issued for the current offered version. */
    state: z.enum(['NONE', 'OPEN', 'CONSUMED', 'REVOKED', 'EXPIRED']),
    locale: z.enum(['es', 'en', 'pt']).nullable(),
    expiresAt: z.string().datetime().nullable(),
    consumedAt: z.string().datetime().nullable(),
    revokeReason: z.enum(['REGENERATED', 'VERSION_CLOSED', 'STAFF_REVOKED', 'ACTIVATED']).nullable()
});

const AdminAgreementLineSchema = z.strictObject({
    vertical: VerticalEnumSchema,
    planId: z.string().uuid(),
    planVersionId: z.string().uuid(),
    planName: z.string(),
    complements: z.array(
        z.strictObject({
            addonVersionId: z.string().uuid(),
            slug: z.string(),
            name: z.string(),
            quantity: z.number().int().positive()
        })
    )
});

const AdminAgreementVersionSchema = z.strictObject({
    versionId: z.string().uuid(),
    versionNumber: z.number().int().positive(),
    changeKind: z.enum(['INITIAL', 'DECREASE']),
    status: z.enum(['OFFERED', 'APPLYING', 'ACTIVE', 'SUPERSEDED', 'WITHDRAWN', 'FAILED', 'ENDED']),
    paymentMethod: z.enum(['CARD', 'MANUAL']),
    amountMinor: z.number().int().positive(),
    currency: z.literal('ARS'),
    cycle: z.enum(['monthly', 'annual']),
    /** null for MANUAL. */
    graceDays: z.number().int().nonnegative().nullable(),
    lines: z.array(AdminAgreementLineSchema).min(1),
    items: z.array(z.string()),
    activatedAt: z.string().datetime().nullable(),
    closedAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime()
});

export const AdminAgreementListResponseSchema = z.strictObject({
    items: z.array(
        z.strictObject({
            agreementId: z.string().uuid(),
            tradeName: z.string(),
            customer: z.strictObject({ userId: z.string().uuid(), email: z.string(), displayName: z.string().nullable() }),
            status: z.enum(['OFFERED', 'ACTIVE', 'ENDED', 'WITHDRAWN']),
            /** The ACTIVE version, else the OFFERED one, else the last closed one. */
            currentVersion: z.strictObject({
                versionId: z.string().uuid(),
                status: AdminAgreementVersionSchema.shape.status,
                paymentMethod: z.enum(['CARD', 'MANUAL']),
                amountMinor: z.number().int().positive(),
                cycle: z.enum(['monthly', 'annual']),
                verticals: z.array(VerticalEnumSchema).min(1)
            }),
            /** The payer the realign rule resolves (AC-10.2). */
            payerStatus: AdminSubscriptionStatusSchema.nullable(),
            createdAt: z.string().datetime()
        })
    ),
    // shared metadata (api/response/base-response.schema.ts:23); createAdminListRoute's envelope wins if it differs
    pagination: PaginationMetadataSchema
});

export const AdminAgreementDetailResponseSchema = z.strictObject({
    agreementId: z.string().uuid(),
    tradeName: z.string(),
    customer: z.strictObject({
        userId: z.string().uuid(),
        email: z.string(),
        displayName: z.string().nullable(),
        /** false: unclaimed account; the detail shows "Account not activated yet" (D47). */
        claimed: z.boolean(),
        /** A `partners` row has this owner; with a Partner line and false, the detail shows a notice (AC-1.13). */
        hasPartnerProfile: z.boolean(),
        /** Default of the link's language select. */
        accountLocale: z.enum(['es', 'en', 'pt'])
    }),
    status: z.enum(['OFFERED', 'ACTIVE', 'ENDED', 'WITHDRAWN']),
    endReason: z.enum([/* the agreement end_reason list */]).nullable(),
    endedAt: z.string().datetime().nullable(),
    internalNotes: z.string().nullable(),
    versions: z.array(AdminAgreementVersionSchema).min(1), // newest first
    /** The payer the realign rule resolves; `children` are only its children (AC-10.2). */
    payer: z
        .strictObject({
            subscriptionId: z.string().uuid(),
            status: AdminSubscriptionStatusSchema,
            nextChargeAt: z.string().datetime().nullable(),
            graceEndsAt: z.string().datetime().nullable(),
            serviceEndsAt: z.string().datetime().nullable()
        })
        .nullable(),
    /** MANUAL only: the installment the "Payments" block registers or declares unpaid (AC-12.39). */
    openInstallment: z
        .strictObject({
            manualPaymentId: z.string().uuid(),
            amountMinor: z.number().int().positive(),
            periodStart: z.string().datetime(),
            dueAt: z.string().datetime(),
            lastPayableDay: z.string().date(),
            first: z.boolean()
        })
        .nullable(),
    children: z.array(
        z.strictObject({
            subscriptionId: z.string().uuid(),
            vertical: VerticalEnumSchema,
            status: AdminSubscriptionStatusSchema,
            /** mapPayerStatus(payer) disagrees with this row (drives "Realign children"). */
            misaligned: z.boolean(),
            openMarkId: z.string().uuid().nullable()
        })
    ),
    link: AdminAgreementLinkStateSchema,
    /** Open MOT:25-28 marks on the payer or the children (MOT:29's subject is a non-agreement PRINCIPAL). */
    openMarks: z.array(z.strictObject({ markId: z.string().uuid(), reason: z.string(), subscriptionId: z.string().uuid() }))
});

const AgreementProblemCodeSchema = z.enum([
    'AGREEMENT_NO_LINES',
    'AGREEMENT_LINE_NOT_PRIVATE',
    'AGREEMENT_LINE_NOT_CURRENT',
    'AGREEMENT_AMOUNT_OUT_OF_RANGE',
    'AGREEMENT_GRACE_NOT_BELOW_CYCLE',
    'AGREEMENT_TOURIST_VIP_REDUNDANT',
    'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
    'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
    'AGREEMENT_ALREADY_OFFERED',
    'AGREEMENT_ALREADY_LIVE',
    /** MANUAL only (D34). */
    'AGREEMENT_PREVIOUS_NOT_ENDED',
    /** The customer (D47); the first one carries `userId` in `params`. */
    'AGREEMENT_CUSTOMER_EXISTS',
    'AGREEMENT_CUSTOMER_UNAVAILABLE'
]);

/**
 * The ONE blocking-row shape (minor 11): preview `blocking` AND `details.blocking` of every
 * protected/admin 409 AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION / _HAS_PERMANENT_GRANT
 * (AC-1.5, AC-1.7, AC-3.7, AC-8.15). Never in a public body (D21).
 */
export const AgreementBlockingRowSchema = z.strictObject({
    kind: z.enum(['SUBSCRIPTION', 'PERMANENT_GRANT']),
    id: z.string().uuid(),
    vertical: VerticalEnumSchema,
    status: z.string(),
    /** null for a PERMANENT_GRANT. */
    paymentMethod: z.string().nullable()
});

/** GET /customers/:userId/eligibility: what wizard steps 1 and 2 show before any terms exist. */
export const AdminAgreementEligibilityResponseSchema = z.strictObject({
    accountLocale: z.enum(['es', 'en', 'pt']),
    claimed: z.boolean(),
    /** Drives the notice of the Partner line (AC-1.13); a new customer has none. */
    hasPartnerProfile: z.boolean(),
    /** D52 hard subset of findAgreementBlockers({ at: 'OFFER' }); ordinary titles are warnings. */
    blocking: z.array(AgreementBlockingRowSchema),
    /** The customer's OFFERED or ACTIVE agreement; with both (D14), the OFFERED one. */
    currentAgreement: z
        .strictObject({
            agreementId: z.string().uuid(),
            status: z.enum(['OFFERED', 'ACTIVE']),
            payerStatus: AdminSubscriptionStatusSchema.nullable(),
            serviceEndsAt: z.string().datetime().nullable()
        })
        .nullable()
});

export const AdminAgreementPreviewResponseSchema = z.strictObject({
    /** true iff problems is empty. */
    valid: z.boolean(),
    /**
     * Every failing check, not only the first (the submit answers the first in error order).
     * PREVIOUS_ATTEMPT_CLOSING is never listed: only the submit closes declined attempts.
     */
    problems: z.array(
        z.strictObject({
            code: AgreementProblemCodeSchema,
            /** The line the problem is about, when it is about one. */
            vertical: VerticalEnumSchema.nullable(),
            /** Interpolation values for the i18n message (floor, cap, cycle days, existing id). */
            params: z.record(z.string(), z.union([z.string(), z.number()])).optional()
        })
    ),
    /** D52 hard blockers only; warnings do not enter problems or make valid false. */
    blocking: z.array(AgreementBlockingRowSchema)
});
```

**A8 schema amendment:** both eligibility and preview also require the `warnings` array
defined in "API and permissions additions"; the examples above show the common base fields.
Do not copy the raw reader into `blocking`: use D52 classification in create and replacement
as well. `AgreementBlockingRowSchema` is shared by warning rows and actual refusal details;
having that shape does not itself make a row a hard blocker.

**i18n keys (minor 12, current namespace policy).** Customer es/en/pt values are written at
implementation; the closed key set has parity for every customer enum value in the three
locales. Admin-only keys live in `packages/i18n/src/locales/es/admin-billing.json`
(namespace `admin-billing`, Spanish only), web
keys in `.../billing.json` (namespace `billing`).

| Key | Covers |
|---|---|
| `admin-billing.agreements.reasons.<REASON>` | every agreement error reason the admin can receive: the `AgreementProblemCodeSchema` values plus `AGREEMENT_NOT_LIVE`, `AGREEMENT_VERSION_NOT_OFFERED`, `AGREEMENT_VERSION_NOT_APPLYING`, `AGREEMENT_VERSION_ALREADY_APPLIED`, `AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED`, `AGREEMENT_PROVIDER_REJECTED_AMOUNT`, `AGREEMENT_LINK_CONCURRENT_ISSUE`, `AGREEMENT_PAYER_NOT_ACTIVE`, `AGREEMENT_VERSION_CHANGE_IN_PROGRESS`, `AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT`, `AGREEMENT_VERSION_NO_CHANGE`, `AGREEMENT_END_MODE_NOT_AVAILABLE`, `AGREEMENT_PAYER_AUTHORIZING`, `AGREEMENT_NO_PAYER`, `AGREEMENT_PAYER_STATE_UNSUPPORTED`, `AGREEMENT_CHILD_ACT_ON_PAYER`, `AGREEMENT_COURTESY_NOT_AVAILABLE`, `AGREEMENT_PAUSE_NOT_AVAILABLE`, `AGREEMENT_MANAGED` (staff plan change, refusal table), `PREVIOUS_ATTEMPT_IN_PROGRESS`, `PREVIOUS_ATTEMPT_CLOSING`, `PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE`, `PRIVATE_PLAN_SLUG_TAKEN`, `PRIVATE_PLAN_CONCURRENT_PUBLISH`, `PRIVATE_PLAN_BASE_VERTICAL_MISMATCH`, `PRIVATE_PLAN_BASE_HAS_ROLE`, `PRIVATE_PLAN_VERSION_NOT_ALLOWED` (AC-2.12), `PERMANENT_GRANT_VERTICAL_IN_AGREEMENT`, `VERTICAL_IN_AGREEMENT` (staff manual signup and Partner setup, AC-7.6) |
| `admin-billing.agreements.wizard.amountOutOfRange` | AC-1.3 field message |
| `admin-billing.agreements.wizard.partner.<suggested\|noProfile>` | the mark of the suggested Partner line and its notice, also used by the detail (AC-1.12, AC-1.13) |
| `admin-billing.agreements.customer.<willBeCreated\|name\|customerAsked\|useExisting\|notActivated\|listingsWait\|sendClaimLink\|claimLinkSent>` | the customer step and the unclaimed block of the detail (US-18) |
| `admin-billing.agreements.missingPermission` | the act the actor cannot do, with the permission interpolated (AC-10.6) |
| `admin-billing.agreements.privatePlan.changedSinceOpened` | the editor notice of US-17 |
| `admin-billing.planCatalogEditor.privatePlans.<title\|include\|excludeReason\|affected\|additions\|agreementsToNotify\|keepWhatTheyHave>` | the confirmation block of a public publication (US-17) |
| `admin-billing.agreements.decrease.<manualDueRule\|manualDueBlocked>` | the "Lower the price" dialog of a MANUAL agreement (AC-12.30) |
| `admin-billing.agreements.paymentMethod.<CARD\|MANUAL>` | wizard charging step, list and detail |
| `admin-billing.agreements.status.<OFFERED\|ACTIVE\|ENDED\|WITHDRAWN>` | agreement status |
| `admin-billing.agreements.versionStatus.<status>` | the seven version statuses |
| `admin-billing.agreements.endReason.<end_reason>` | the eight end reasons |
| `admin-billing.agreements.linkState.<NONE\|OPEN\|CONSUMED\|REVOKED\|EXPIRED>` | detail link state |
| `admin-billing.agreements.revokeReason.<REGENERATED\|VERSION_CLOSED\|STAFF_REVOKED\|ACTIVATED>` | detail link state |
| `billing.agreements.card.<OFFERED\|OFFERED_BLOCKED\|CHECKOUT_PENDING\|MANUAL_PAYMENT_DUE\|MANUAL_OFFER_EXPIRED\|ACTIVE\|GRACE_PERIOD\|SUSPENDED\|CANCEL_SCHEDULED\|PENDING_PRICE>` | My account card states (UX; `PENDING_PRICE` is the note for `pendingVersion`, AC-3.16) |
| `billing.agreements.blocked.<reason>` | one per `AgreementAuthorizeBlockReasonSchema` value (card disabled reason), plus `AGREEMENT_NOT_AVAILABLE`, the only "blocked" copy of the link page (AC-4.12) ( `AGREEMENT_TOURIST_VIP_REDUNDANT` is reused for the S1, manual-start and plan-change refusal and the S37 exclusion of D26, AC-7.10) |
| `billing.agreements.link.<loading\|valid\|manualPaymentDue\|noLongerValid\|blocked>` | link page states (AC-4.10, AC-4.12, AC-12.13; "processing" uses `billing.agreements.processing.*`) |
| `billing.checkout.signup.payerEmail.<label\|hint\|invalid\|plusWarning>` and `billing.checkout.signup.rejection.*` | existing keys, reused as they are by the card and the link page for the MercadoPago email field and the provider's refusals (`PayerEmailInput.tsx`; AC-3.18, AC-3.19, AC-4.18) |
| `billing.agreements.checkout.<continue\|useAnotherEmail>` | "Continue to MercadoPago" and "Use another MercadoPago email" on the card and the link page while a checkout is pending (AC-3.18, AC-4.18) |
| `billing.agreements.manual.<howToPayTitle\|howToPayDefault\|lastDay\|firstPayment\|nextPayment>` | the MANUAL card and link page; `howToPayDefault` is the copy for an empty setting (D30) |
| `billing.agreements.terms.<complements\|items>` | headings of the complements and the free items (D39, D40) |
| `billing.agreements.result.confirming` | `/{lang}/acuerdo/resultado/` |
| `billing.agreements.pricingSituation.<included\|pending\|pendingManual>` | "Included in your agreed plan", "Pending authorization of your agreement" and "Pending payment of your agreement" (`agreementState` and `paymentMethod`, AC-7.5) |
| `billing.agreements.errors.<reason>` | the protected and public authorize 409/422 reasons not already in `billing.agreements.blocked.*` (`AGREEMENT_VERSION_NOT_OFFERED`, `AGREEMENT_NOT_LIVE`, `AGREEMENT_NOT_CARD`, `PREVIOUS_ATTEMPT_IN_PROGRESS`, `PREVIOUS_ATTEMPT_CLOSING`, `COMMITMENT_TAKEN`, `PAYER_EMAIL_REQUIRED`) and the customer-facing reasons of the refusal table (`AGREEMENT_CHILD_ACT_ON_PAYER`, `AGREEMENT_MANAGED`, `AGREEMENT_ADDONS_NOT_AVAILABLE`, `VERTICAL_IN_AGREEMENT`, `AGREEMENT_PAUSE_NOT_AVAILABLE`) |
| `account.claim.reject.hasAgreement` (namespace `account`) | "This account has an agreement with Hospeda. Write to us" on the claim page (AC-18.6) |
| `notifications.agreementFeaturesAdded.*` (namespace `notifications`) | the mail of US-17 |
| the `agreement` variants of the existing notice keys (namespace `notifications`) | every notice of "Automatic notices of an agreement (D44)", the claim invite of an active agreement, `REJECTED_WITH_AGREEMENT`, and the sentence that replaces the My account button (AC-18.10) |
| `billing.agreements.processing.<title\|retry>` | the "processing" state of the card and the link page (AC-3.3: title and retry button; its body line is `billing.agreements.errors.PREVIOUS_ATTEMPT_IN_PROGRESS` or `..._CLOSING`) |

All new codes go to `apps/api/docs/error-contract.md`; a 4xx is never `INTERNAL_ERROR`.

### Permissions and administrative action

- `PermissionEnum.BILLING_MANAGE_AGREEMENTS = 'billing.manageAgreements'` (camelCase family;
  naming guard green); migration 0351 adds the enum value. `rolePermissions.seed.ts` and seed 0266
  grant it to SUPER_ADMIN only, as `0253-hos-3216-tracking-mode-permission.ts` does for another
  permission.
- **Permission, never role (D46).** It is in NO SUPER_ADMIN-exclusive list, and neither is `ACC_28`
  (`packages/schemas/src/entities/permission/permission.super-admin-exclusive.schema.ts`). A permission
  in one of them cannot be assigned to another role or user, and `apps/api/src/middlewares/actor.ts:201`
  removes it at runtime from every actor that is not SUPER_ADMIN. One assertion in that schema's test
  keeps it out. Granting it to somebody else is a data change (AC-10.5).
- **What another holder needs.** Panel access (`ACCESS_PANEL_ADMIN` and `ACCESS_API_ADMIN`) plus this
  permission is enough to build and offer, private plans and settings included. The money and
  cancellation acts on the payer also ask for their own permission (D25):
  `BILLING_REGISTER_MANUAL_PAYMENT`, `BILLING_DECLARE_MANUAL_UNPAID`,
  `BILLING_CANCEL_SUBSCRIPTION`, `BILLING_REFUND` and `BILLING_SETTLE_EXTERNAL`. Only SUPER_ADMIN
  is seeded with them and none is in an exclusive list. So to run MANUAL agreements end to end a
  person needs `BILLING_REGISTER_MANUAL_PAYMENT` too: without it they can offer one, but not start
  it. The customer search uses `GET /admin/users/options`, which asks for panel access only.
- `ACC_28` in `packages/verticals/src/authorization/administrative-actions.ts`
  (`permissions: [BILLING_MANAGE_AGREEMENTS]`); catalog count 26 -> 27. ACC_18 refuses PRIVATE. Every
  route of the action is bound in
  `apps/api/test/routes/administrative-action-route-permissions.guard.fixtures.ts` in the PR that
  adds it, from the first private-plan endpoints on; the private-plan options, the customer lookup and
  the claim link included.
- **Never on their own agreement.** An administrative action never has its actor as its subject
  (rule 5 of `.specs/HOS-1353-verticales-capacidades-y-autorizacion/docs/17-autorizacion.md`), so a
  staff member cannot offer, change or end an agreement of their own account: another holder of the
  permission does it. One service-core helper, `assertNotOwnAgreement({ actor, customerUserId })` in
  `agreement/assert-agreement-staff-access.ts`, throws the same 403
  `ADMINISTRATIVE_ACTION_FORBIDDEN`, through `resolveAdministrativeActionStep`. Every `ACC_28` act
  calls it as soon as it knows the customer, before any write and before answering anything about
  that account; an offer to a new customer calls it when the email resolves to an account.
- **Agreement staff gate (D25, AC-10.3).** One service-core helper,
  `assertAgreementStaffAccess({ actor, subject })` in `agreement/agreement-errors.ts` (subject: a
  subscription, payment or reconciliation mark id already loaded by the act), throws 403
  `ADMINISTRATIVE_ACTION_FORBIDDEN` when the subject is a payer or a child (or hangs from one) and
  the actor lacks `BILLING_MANAGE_AGREEMENTS`. Every admin write service and preview keyed by such
  an id passes through it: the gate runs right after the FIRST lookup of the row (the 404) and before
  any other business rule, wherever that lookup is: in the service, or in the handler when the handler
  refuses before calling it (`courtesy.ts`, `courtesy-revoke-preview.ts`, `pause.ts` for its preview,
  pause and resume, `plan-change.ts` for options and change, `cancellation.ts`, `revocation.ts`, all
  under `apps/api/src/routes/billing-subscription/admin/`). The rule `agreement-staff-gate-declared`
  ("Guards and frozen counts") detects a missing one. The existing route permission is unchanged. Why after the 404: the class is known only by
  reading the row, and the contract forbids touching the database before shape validation; an
  unknown id still answers 404, and a 403 tells an actor who already passed the act's staff
  permission only that the row is an agreement row, which the admin subscription list shows
  (AC-10.1). Agreement admin routes need no call (route-gated, AC-1.2); customer acts never call
  it. The admin reads the actor's permissions to hide the write actions on those rows.
  The gate covers the manual payment acts and their previews too (register, late, unallocated,
  declare unpaid; ACC_3 and ACC_4): there the check lives in the services, which do the first lookup
  (AC-12.37).
- **Acting as another account (HOS-354).** Protected and public agreement writes declare
  `actAs: 'DENY'` (`act-as-declaration.guard.test.ts`), like every billing write: an operator
  acting as the customer cannot authorize for them. The unclaimed account of a new customer is
  "Customer account (D47)". The new admin pages call
  `requireAdminPermission` in `beforeLoad` (`check:admin-route-permissions`).

### Notifications (outbox)

Recipient and locale of every new customer template (minor 12): the customer's ACCOUNT email
(`agreement.customer_user_id` -> `users.email`; never `declared_payer_email`, never a provider
email), in the customer's account locale read as in authorization step 7 (by-user-id sibling of
`readAccountLocaleByEmail`, `es` when absent or unsupported); never the link's `locale`, because
the account owner is the recipient whoever opened the link. Dedupe keys: `billing.agreement-confirmed`
and `billing.agreement-link-used` = the activated version id; `billing.agreement-price-decreased` = the
`DECREASE` version id (so AV4 from publish, `apply`, `abandon` or the stale check enqueues it
once).

New emails (es/en/pt). They are `billing.*` outbox entries, like every billing email: template in
`packages/notifications/src/templates/billing/`, renderer in
`packages/notifications/src/services/outbox/`, catalog entry in
`packages/notifications/src/catalog/entries/`, registration in
`apps/api/src/services/email-outbox/outbox-renderer-registry.ts`:

- `billing.agreement-confirmed` (enqueued in the activation transaction, AC-5.1: trade name,
  verticals with plan names and complements, free items, price, cycle, and the payment method; for
  MANUAL also the next installment's dates);
- `billing.agreement-price-decreased` (old and new amount, and "from which charge": for CARD,
  `fromChargeAt` = the next charge date carried by the SAME fresh provider read that confirmed the
  new amount at AV4, falling back to the payer's `subscription.next_charge_at` when the read carries
  none; for MANUAL, `next_charge_at`; when absent the template says "from your next charge" without a
  date). Status: the template and its enqueue function (`enqueueAgreementPriceDecreasedNotice`)
  exist, but nobody calls it yet, so no customer gets this mail; leaves A4.5 and A4b.21 connect it;
- `billing.agreement-link-used` (D22, CARD only: sent at activation when the activated payer is the
  one a consumed link records in `consumed_subscription_id`, "Which payer a link records"), to the
  ACCOUNT email; authorization date, agreement name = `agreement.trade_name`, "if you don't
  recognize this, contact us"; never the token, any payer email or a claim about who paid, because
  MP returns `payer_email` empty on preapproval reads and `declared_payer_email` is never identity;
- `billing.agreement-features-added` (D45, "Public launches reach private plans (D45)").

Adapted, because the subject may be a payer with no plan and a NULL vertical. Each lists the trade
name and the verticals:

- grace started (CARD), grace reminder, arrears suspension, chargeback suspension (CARD), renewal
  notice, access ending (`subscription/access-ending-notice.ts:181`: one email for the payer, none per
  child), cancellation confirmed, first charge declined;
- `billing.paid-after-cancellation` (S7 toward `CANCEL_SCHEDULED`;
  `subscription/paid-after-cancellation-notice.ts:60-65`, renderer
  `billing-signup-renderers.tsx:327-355`, which throws on a NULL vertical): the payer payload carries
  the trade name and the verticals;
- `billing.signup-incomplete` (S3) and the before-cancel kinds `AUTHORIZATION_EXPIRED` (S3),
  `ATTEMPT_CANCELLED` (S40, withdraw, AC-5.5) and `ATTEMPT_REPLACED` (S39);
- `billing.manual-installment-opened`, to the customer, and `billing.manual-installment-unpaid`, to
  staff: despite its name, it tells every SUPER_ADMIN that an installment waits to be registered
  (`subscription/manual-installment-unpaid-notice.ts`). The first one's
  payload requires `planSlug` and `planName`, and with no plan the email is silently not sent
  (`subscription/manual-installment-opened-notice.ts:118-129`); the payload gains an agreement
  variant (trade name, lines, amount, `lastPayableDay`, how to pay, link to My account). It is the email a
  customer gets when a MANUAL agreement is offered and at each later installment (AC-12.4,
  AC-12.22);
- the receipt: `payment/receipt-snapshot.ts:100` answers no plan for a row that is not `PRINCIPAL`;
  an `ACUERDO` branch prints the trade name, the lines, the version's amount and the method
  (AC-12.36).

#### Automatic notices of an agreement (D44)

"Sent" always means: on the payer, one per agreement, in the account locale, to the account email,
naming the trade name and the verticals. A child never triggers any of them. `SUB/` is
`packages/service-core/src/services/billing/subscription/`.

| Notice | Trigger | CARD agreement | MANUAL agreement |
|---|---|---|---|
| `billing.renewal-upcoming` (`SUB/renewal-notice.ts`, cron `subscription-renewal-notice`) | PLAZO:13 offsets (5 and 1 days) before `next_charge_at`, monthly and annual | Sent (AC-16.1) | Sent: "your next installment opens on the 1st, payable until the 10th" (AC-16.2) |
| `billing.manual-installment-opened` | installment opens | Not applicable | Sent at the offer and on each 1st (AC-12.4, AC-12.22) |
| `billing.grace-started` (`SUB/grace-started-notice.ts`) | card charge failed | Sent (AC-16.3) | Not sent: `GRACE_PERIOD` is the normal month, and "installment opened" takes its place, as for manual subscriptions |
| `billing.grace-reminder` (`SUB/grace-reminder-notice.ts`, cron `subscription-grace-reminder`) | PLAZO:20 days before `grace_ends_at` | Sent (AC-16.3) | Sent, naming the 10th (AC-16.4) |
| `billing.arrears-suspension` | grace ended unpaid, or staff declares the installment unpaid | Sent | Sent; it is the mail of AC-12.26 |
| `billing.manual-installment-unpaid` | installment opens | Not applicable | Sent to staff, not to the customer. One per agreement and staff recipient |
| `billing.chargeback-suspension` | chargeback | Sent | Not applicable |
| `billing.access-ending` (`SUB/access-ending-notice.ts`) | largest PLAZO:13 offset before a scheduled end | Sent | Sent |
| `billing.signup-incomplete`, `billing.signup-declined`, before-cancel family, `billing.paid-after-cancellation` | as for a subscription | Sent | Only the ones the MANUAL flow can reach (US-12) |
| `billing.direct-cancellation`, `billing.scheduled-cancellation` | end | Sent | Sent |
| `billing.payment-credited` and the receipt | payment credited or registered | Sent by the payer's own payment, with the receipt | Receipt with its `ACUERDO` branch (AC-12.36) |
| `billing.signup-confirmed` | activation | Replaced by `billing.agreement-confirmed` | Same |
| Pending items and in-app warnings | grace, open installment | One per agreement (AC-3.21) | One per agreement (AC-12.53) |
| `billing.promo-ending`, `billing.plan-migration-*`, `billing.redundant-addons-notice`, `billing.courtesy-revoked`, trial notices | promo, plan migration, add-on, courtesy, trial | Not applicable: an agreement has none of them | Same |

- `SUB/renewal-notice.ts` and `SUB/send-renewal-notices.service.ts` admit `class = 'ACUERDO'`. The plan
  and plan version joins become LEFT joins, or an agreement payer would silently disappear; the
  "recipient is incomplete" check requires a plan and a vertical for a `PRINCIPAL` only.
- `SUB/grace-reminder-notice.ts` and `SUB/send-grace-reminders.service.ts` admit the payer and exclude
  `payment_method = 'AGREEMENT'`, or every child would get its own reminder.
- The payloads of `billing.renewal-upcoming`, `billing.grace-reminder`, `billing.grace-started`,
  `billing.arrears-suspension`, `billing.chargeback-suspension` and `billing.access-ending` become a
  union of their shape and one with `agreement: { tradeName, lines: [{ vertical, planName }] }`, the
  variant that `billing.manual-installment-opened` also uses. One shared Zod schema,
  `AgreementNoticeSubjectSchema` (new), in `packages/notifications/src/services/outbox/`.
- For MANUAL, `billing.renewal-upcoming` adds `lastPayableDay` and `howToPay`.
- Every agreement variant, and the three customer templates above that link to My account, carry
  `accountUnclaimed` ("Customer account (D47)", AC-18.10).
- No new template and no new cron for these notices. Dedupe keeps `subjectKind: 'sub'` with the payer's
  id. A grace reminder needs a PLAZO:20 value in the deadline version in force; migration
  `0178_dry_starhawk.sql` publishes `[3, 1]` when it is missing, and with none nobody is reminded
  (AC-16.8).

Account mails (HOS-354): `account.claim-invite` gains the agreement variant and
`account.claim-operator` the kind `REJECTED_WITH_AGREEMENT`; neither is a new template (D47).

### Guards and frozen counts

Existing (recount, never add one): administrative-action catalog guard (26 -> 27),
`apps/api/test/routes/administrative-action-route-permissions.catalog.guard.test.ts` (26 -> 27 actions
and bound rows; its 83 bindings are recounted in each PR that binds a route),
`packages/schemas/test/entities/permission/permission.super-admin-exclusive.schema.test.ts` (its lists
do not change; one new assertion that `BILLING_MANAGE_AGREEMENTS` is not in
`SUPER_ADMIN_EXCLUSIVE_PERMISSIONS`, D46),
`packages/schemas/src/api/billing/subscription-start.schema.test.ts:76-90` (the two new S1 reasons),
`packages/schemas/test/api/user/pending-items.schema.test.ts:14-22` and
`packages/service-core/test/services/pending-items/pending-items.service.test.ts:199-228`
(`agreement_installment_due` appended),
`apps/web/test/lib/seo/static-sitemap-pages.guard.test.ts` (the two link pages classified),
`SALVEDAD_4_TRANSITIONS` count in
`packages/service-core/test/integration/services/reconciliation-exit-game.test.ts:195`
(`toHaveLength(15)` -> 16, `S52` added to the sorted list and to the comment), the
`BEFORE_CANCEL_KIND_BY_TRANSITION` map (`S52: 'DIRECT_CANCELLATION'`, enforced by
`packages/service-core/test/services/billing/reconciliation/before-cancel-notice-kinds.guard.test.ts`), `catalog-parity.test.ts` (vertical becomes
optional: `.unwrap()`), `packages/analytics/test/billing-catalog.test.ts` (`ACUERDO` cases),
`packages/analytics/test/umami-limits.test.ts` (numeric properties bounded),
`apps/api/route-manifest.json` (`check:api-calls-registered`; the admin routes include the plan
options, the customer lookup and the claim link, all bound to `ACC_28`),
`check-clock-transitions-never-grant` (S42-S51 classified like their payer counterparts; S52 and
S53 are staff acts, never clock), `source-off-writers.json` (propagation),
`live-term-inventories.json`, `transition-tables.json` + `04-catalogos.md`, `check-catalog-sql`
(G18), `check-catalog-key-usage` (G3), billing-fact-sink / analytics emitters
(`check:analytics-catalog-emitters` and `docs/analytics/event-catalog.md`), the schema tests of
`packages/db/test/integration/` (`b5-schema-from-empty.test.ts`, `b3-schema-over-data.test.ts`,
`reconciliation-mark-from-empty.test.ts`), `subscription-admin.schema.test.ts`,
`b9a-sources-composition.guard.test.ts` (`charged` via payer), the rule `activation-after-commit`
of `check:package-scanners` (`scripts/package-scanners/rules-billing.ts:103`; it learns the funnel
and the fourth activation site, `register-manual-payment.service.ts`),
the email catalog counts (`packages/notifications/test/catalog/catalog-completeness.test.ts:68`,
80 -> 84 outbox entries; the 63 `notification` entries and the 15 staff keys do not change), the
email preview tests in `apps/api/test/services/email-preview/`,
subject-coverage and pricing-card guards (`AGREEMENT`), effective-set invalidation,
permission naming and role counts (the SUPER_ADMIN-exclusive cross-check,
`packages/verticals/test/authorization/super-admin-exclusive.test.ts`, stays at nine rows),
`act-as-declaration.guard.test.ts`, the rule `cacheable-pages-are-session-blind` of
`check:web-cache-contract` (`scripts/web-source-contracts/rules-cache-session.ts:217`; the
`/{lang}/acuerdo/` pages join no session-parsing family of
`apps/web/test/lib/cacheable-routes-parse-no-session.guard.test.ts`), `check-no-provider-trial` (G11),
`check:commercial-values` (G7), the integration event types (18 -> 19, "CRM feed (D41)"), the reconciliation mark catalog (24 -> 29, every file listed
under "Reconciliation mark reasons (MOT:25-29)"), the cron manifest sync test
(`apps/api/test/cron/schedules-manifest.test.ts`) and the MP stagger guard
(`apps/api/test/cron/mp-cron-stagger.guard.test.ts`: a pending placeholder for minute 38 in
Phase 2, the job exclusive on minute 38 from Phase 4).

Also touched, with no count to freeze: `check:admin-route-permissions`, `check:api-static-guards`,
the admin sidebar test (`comercial-sidebar.config.test.ts`), `check:help-coverage`,
`check:help-lock` and `help-anchor-literals.test.ts` (the "Agreed plan" section needs a valid
`helpId` and its article), `check:web-css`, `check:web-i18n-usage`, `check:account-breakpoints`,
`check:account-css-literals`, `check:additive-migrations`, `check:migration-when-order`,
`check:local-date-math` (the MANUAL calendar), the static test that lists the callers of
`billingPeriodEnd` (new, "Calendar"), `check-verticals-no-addon-product-write` (complements only read), `check:integration-outbox-writers` (D41) and
`check:catalog-additive-grant` (D45): a new data-migration that writes `plan_version_entitlement` or
`plan_version_limit` must declare `meta.privatePlans`, with `INCLUDE` it must call
`grantToPlansBasedOn`, and an UPDATE of either table is accepted only in
`propagate-additions-to-private-plans.ts`, which joins the files it scans (AC-17.4). It reads SQL-like
text, so a dynamic statement escapes it; extras 041 is the runtime proof.

New (own step in ONE of the two CI Guards jobs, `guards-1` or `guards-2`, AND `pnpm check:guards`;
`check:ci-guard-wiring` fails otherwise):

| Guard | Proves | Blind spots |
|---|---|---|
| `check-private-plans-never-public` (+ integration test) | sellable listing reads filter PRIVATE; by-id reads return it; the readers that do not go through the model filter do too: `plan-catalog.admin-reader.ts`, `plan-publication.reader.ts`, `plan-migration-options.service.ts`; and the acts that take a version by id refuse it: `permanent-grant-floor.ts`, `cycle-price.service.ts`, plan migration (AC-2.2, AC-2.12) | raw SQL strings |
| `check-agreement-children-never-call-provider` | provider calls only after a `provider_link` read; extras 075 is the runtime proof | a provider call keyed otherwise |
| `check-agreement-propagation-coverage` | (a) every status / `service_ends_at` write calls the propagation, refuses agreements, or is inventoried; (b) every class selector has a decision (rule 5) | writes through model methods (inventoried); dynamic class filters |
| `check-payment-method-branches` (new: no such script exists under `scripts/` today) | no unreviewed `paymentMethod` comparison; its inventory starts at 75 comparison sites plus the V1 additions ("`paymentMethod` branch audit"), not the audited lines | dynamic comparisons |

The hourly `billing-agreement-consistency-check` is NOT a guard and has no CI step: it is a
runtime cron registered in `schedules.manifest.ts` and `registry.ts` ("Agreement consistency
check job"; checks (a) to (e)), the safety net behind the guards above; its blind spot is drift
that appears and heals between two runs.

The agreement-scope lock before AG4 needs no guard either: `propagatePayerTransition` takes a
branded `AgreementScopeLock` on the two transitions that may run AG4 (rule 8), so a payer writer
that forgot `lockAgreementScopeForPayer` fails `tsc` (seventh review minor 2). Blind spot: a
writer that obtains the brand and then locks the payer through another path first; the `40P01`
concurrency test of "Lock order" covers the known writers.

New rule `agreement-staff-gate-declared` in `scripts/api-static-guards/rules-billing.ts`
(`check:api-static-guards`, already a CI step): every non-GET route and every preview or options read
under `billing-subscription/admin`, `billing-refund/admin` and `billing-reconciliation/admin` of
`apps/api/src/routes/` reaches `assertAgreementStaffAccess`, or is inventoried with a reason (D25,
AC-10.3). Blind spots: it proves the call exists, not that it runs before the other refusals (the
AC-10.3 test does), and a new route folder outside those three.

New rule `agreement-child-emits-no-fact` in `scripts/package-scanners/rules-billing.ts`
(`check:package-scanners`, already a CI step; static scanners no longer live in vitest files). It
proves every `emitBillingFact(` / `buildSuspendedFact(` site under `services/billing` calls
`isAgreementChild` or is allowlisted with a reason (D23, "Analytics (D23)"); blind spot: a fact
emitted through a differently named helper. The allowlist holds only the five
sites that cannot see a child:

- `credit-payment.service.ts` and `record-charge-fact.service.ts` (payments hang from the payer);
- `addon/addon-fact-emit.ts` (add-on rows only);
- the two new payer-only emitters under `services/billing/agreement/` (`afterAgreementActivated` in
  `activate-agreement-payer.ts`, reason "reads the ACUERDO payer row only"; the S52
  `SUBSCRIPTION_CANCELLED` fact in `agreement-end.service.ts`, same reason).

`notice/mirror-our-cancellation-on-active.ts:212` (`CANCEL_SCHEDULED`) and
`grant/permanent-grant-s13.ts:383` (`SUBSCRIPTION_CANCELLED`) are NOT allowlisted: both read a
subscription row and need the child skip, and the first one the payer branch too. The realign act
and the propagation emit no fact and are not in it.

### Spec-consolidada amendments (same PR as the code)

- **DEC-ARCH-013**: `ACC_28` is a second door for PRIVATE plans and agreements only.
- **DEC-ARCH-001**: children anchor immutable private versions, except the additions of US-17, which
  only add or raise; agreement versions are immutable.
- **04-catalogos.md**: `ACC_28` in the action catalog; S42-S51 (children), S52-S53 (payer), AG1-AG4,
  AV1-AV9, the manual triggers of the activation, grace, suspension and reactivation of an `ACUERDO`
  payer, and the mark
  reasons MOT:25 `HIJA_DE_ACUERDO_DESALINEADA`, MOT:26 `ACTIVACION_SOBRE_VERSION_CERRADA`,
  MOT:27 `VERSION_DE_ACUERDO_SIN_APLICAR`, MOT:28 `ADDON_SOBRE_HIJA_DE_ACUERDO` and MOT:29
  `VIP_TURISTA_DUPLICADO_POR_ACUERDO` (also added
  to `RECONCILIATION_MARK_REASONS` / `RECONCILIATION_MARK_REASON_CATALOG` in `@repo/db`, see
  "Reconciliation mark reasons (MOT:25-29)").
- `.specs/HOS-2780-integraciones-salientes/docs/contract-v1.md` (the owner's contract text):
  `ACUERDO`, the null vertical, the `agreement` block and `agreement.version_changed`. It changes
  before the code that emits them (D41).
- INV:8 unchanged (it backs V1-a against origin rows only; `findAgreementBlockers` enforces it,
  "`subscription`").

### Dependencies

No external packages. Internal: `@repo/db`, `@repo/schemas` (billing schemas and the integration
contract), `@repo/service-core`,
`@repo/verticals` (`ACC_28`), `@repo/payments` (no change: `authorize`, `changeAmount`,
`cancel`, reads; the fake reproduces M3, M5, M8, M9, M11, M15, RP3, RP6 and the payer email refusals
RP21 to RP23), `@repo/notifications` (templates, renderers, catalog), `@repo/analytics`,
`@repo/i18n`, `@repo/seed`, `packages/help`, `apps/api`, `apps/admin`, `apps/web`.

Other issues:

| Issue | Relation |
|---|---|
| HOS-3258 (epic) | parent of this spec and HOS-3250; both merge into its umbrella |
| HOS-354 (client accounts) | shipped; D47 builds on its unclaimed account, claim link and sweep, and changes `removeUnclaimedAccount` |
| HOS-2196 (Partner paid by card), HOS-2119 (Umami) | shipped; this spec builds on them |
| HOS-2780 (outgoing integrations) | shipped; D41 extends its contract v1. The CRM side is a release gate, not a merge gate |
| HOS-3250 (commercial proposals) | opens the wizard with prefilled data (AC-1.11); its tables, PDF and conversion are not here |
| HOS-3251 (1-to-10 calendar for Partner and other manual payments) | reuses `manualAgreementCalendar`; independent |

### Risks & Mitigations

| Risk | P | I | Mitigation |
|---|---|---|---|
| A lifecycle writer misses propagation and a child drifts | M | H | single service, propagation-coverage guard, hourly consistency job (MOT:25), a guarded UPDATE that matches no row is MARKED (never aborts, rule 1) |
| A PRINCIPAL-only gate skips the payer (no grace, no S12; for MANUAL no installment, no suspension) | M | H | gate lists above, S11/S12 payer branches, integration test per payer transition |
| A PRINCIPAL-only cron acts on a child alone | M | H | selector inventory, CHECK (no window on children), no-op rule |
| Activation through a site that bypasses the payer branch | M | H | single funnel + extended after-commit guard |
| Staff forgets to register a MANUAL payment and the 11th suspends every vertical | M | H | the grace reminder and the open installment on the agreement detail; a late registration restores everything (AC-12.27) |
| The CRM receives `ACUERDO` events it cannot read | M | M | additive contract, and the release gate of D41: no agreement is created in production before the CRM accepts them |
| A replaced attempt was already being paid (D32) | L | H | provider read first; an authorized attempt is never replaced (AC-3.17); a later charge on the closed payer opens MOT:2 (AC-5.8) |
| A referral qualifies twice, by card and by manual payment | L | M | at most one of the two first-charge columns is set (CHECK) |
| Private plan leaks to a public surface | L | H | filtering in `packages/db` and in the readers that bypass it, guard + test, rank index excludes PRIVATE |
| Customer buys a subscription between offer and authorize | M | M | re-check at authorize + INV:8 23505 mapping |
| Coverage gap when changing package (scheduled end) | H | M | D14 offers the immediate mode; staff compensates by hand |
| Link token leakage | L | H | fragment + POST + no-store + no-referrer + hash-only + log test |
| The 60-day sweep or "I did not ask for this" deletes a paying unclaimed customer | M | H | `removeUnclaimedAccount` stops at an agreement, under the `users` row lock that the offer also takes (AC-18.6) |
| A public launch lowers or removes something in a private plan | L | H | the function only adds or raises; extras 041 refuses anything else (AC-17.7, AC-17.8) |
| A public launch forgets the private plans | M | M | the default includes them, and the guard fails a migration that declares nothing (AC-17.4) |
| New enum values trip frozen guards | H | L | run all guards before the PR |
| Decrease lost in flight or not announced (M5) | L | M | `APPLYING`, fresh read, mark, own email, expected-amount check (CARD) |
| Double press refused by the version's own pending children (B1) | M | H | `findAgreementBlockers({ at: 'AUTHORIZE' })` skips them (AC-3.10), double-click test with an outside blocker |
| A regenerated link keeps paying through an old consumed token (M1) | L | M | `issue` revokes every non-revoked link of the version; revocation checked first |
| Double charge: a declined payer's deferred cancel leaves its preapproval live while a new payer is authorized | L | H | authorize step 2b and the widened `findDeclinedWithProviderLinks` (AC-5.6, AC-6.15) |
| Double charge: an S52 provider cancel fails and the old preapproval charges after a new agreement is authorized | L | H | `our-cancellation-retry` and H-7 retry the cancel; the crossing classifier, which marks every terminal `ACUERDO` payer, hangs the charge on MOT:2 for a staff refund (AC-5.9) |
| Deadlock between payer-first writers and agreement-first acts | M | M | one global lock order, `lockAgreementScopeForPayer` ("Lock order"), concurrency test |
| Double Tourist VIP: S1 of a VIP-inheriting plan and authorize of an agreement with a tourist line run at once (D26 and the D18 check share no lock) | L | M | the consistency job's check (e) opens MOT:29 for staff (AC-6.18) |

### Performance Considerations

Tens of agreements, at most 5 children per payer. Propagation locks payer then children in
id order. Indexes: `idx_subscription_payer`, the partial uniques, `token_hash`. Sentry on the
marks MOT:25-29 (`HIJA_DE_ACUERDO_DESALINEADA` first) and agreement authorization provider
errors. The hourly consistency job reads tens of payers and at most a handful of provider reads
(only stale `APPLYING` versions).

### Edge cases

| Case | Behaviour |
|---|---|
| Customer buys a plan in a line's vertical after the offer | authorize 409 with private blocking list, generic AGREEMENT_NOT_AVAILABLE on link; pause response clock immediately on reevaluation, restart a full window after blockers clear; mail still once/version; existing coverage works, staff may withdraw or schedule plan end |
| Two presses / link and session at once | one payer and one preapproval per version; 409 `PREVIOUS_ATTEMPT_IN_PROGRESS` while the first creation is in flight (the island retries, then "processing"), the same checkout URL afterwards with the same email or none (AC-3.3), a replaced attempt with another one (AC-3.17) |
| Link expired / regenerated / used | 410 `EXPIRED` / `REPLACED` / `USED` |
| Authorizes after a newer offer exists | 409 `AGREEMENT_VERSION_NOT_OFFERED` with the offered id; old link 410 `VERSION_CLOSED` |
| Window expires (CARD) | payer and children `ABANDONED`; agreement stays `OFFERED`; staff issues a new link |
| Staff withdraws or replaces while the customer is on the checkout | read `pending`: payer and children `ABANDONED` with the version close in one tx, then the preapproval cancel (sweep retries); read `active`: 409 and the activation wins (AC-8.6) |
| Customer pays a closed version anyway (race or defect) | no activation; preapproval cancelled, payer `ABANDONED`, mark + alert, manual refund (AC-5.5) |
| New CARD agreement authorized while the old one is still `CANCEL_SCHEDULED` | 409 `AGREEMENT_PREVIOUS_NOT_ENDED`, even with disjoint verticals (AC-3.9) |
| Reconciliation sweep during a CARD decrease | expected amount = the `APPLYING` amount; the retry re-sends the decrease only over the old amount, a third amount gets MOT:5 (AC-8.1, AC-8.19) |
| Agreement declined, customer later buys the vertical alone | S1 ignores the AGREEMENT `CHARGE_DECLINED` child (AC-6.10) |
| First charge declined after activation | payer and children `CHARGE_DECLINED`, coverage loss, agreement `ENDED`; staff offers again |
| Credit lands while pending | credited-pending sweep activates through the funnel; coverage events per child |
| S7 reactivates to `CANCEL_SCHEDULED` | children follow with the same `service_ends_at` |
| Agreement ends with a decrease pending | decrease `FAILED` (an `ACTIVE` agreement never holds an `OFFERED` version, AC-6.9) |
| Decrease outcome unknown, or stuck `APPLYING` | 202 `APPLYING` + MOT:27; staff `apply` or `abandon` (fresh read first), or the stale check promotes on a matching read (AC-8.12, AC-8.14, AC-8.9) |
| A child drifted and nothing ends the agreement | MOT:25 stays open; staff runs "Realign children" (AC-6.12); terminal staff acts force the child instead (AC-6.13) |
| A child left live after the agreement ended | the hourly job forces it to the payer's terminal status (AC-6.14); the realign act resolves the terminal payer too |
| First charge declined while pending, cancel deferred, customer authorizes again | step 2b cancels the old preapproval first and answers 409 `PREVIOUS_ATTEMPT_CLOSING` until it is cancelled (AC-5.6); a standalone S1 does the same (AC-6.15) |
| Link opened after its payer activated | 410 `USED` (consumed link revoked `ACTIVATED`, AC-4.15) |
| MercadoPago refuses the typed email | the form stays open with the checkout's notice; the next press re-mints on the same payer (AC-3.19) |
| MANUAL: the link is opened many times, before and after the payment | read-only: same terms and last day to pay while pending; 410 `VERSION_CLOSED` once activated (AC-12.13, AC-12.15) |
| MANUAL: the opening job was down on the 1st | the installment opens on the first run, with ten payable days from that day and the period start of the calendar (AC-12.22; interpretation, told to the owner); a decrease in that gap is refused (AC-12.30) |
| MANUAL: payment registered on the 14th or on the 15th | next installment on the 1st of the following cycle month, or one month later; the first one is never prorated (D29) |
| MANUAL: transfer sent on the 10th, registered on the 11th or later | the agreement is already `SUSPENDED`; the late registration restores payer and children (AC-12.27, AC-12.48); its day is a new entry day for the next installment (AC-12.51) |
| MANUAL: offer refused because the previous agreement is `CANCEL_SCHEDULED` | 409 `AGREEMENT_PREVIOUS_NOT_ENDED`; staff waits for its end or ends it IMMEDIATE (D34) |
| MANUAL: the first payment never arrives | S3 abandons payer and children after 7 days; the agreement stays `OFFERED`; the customer sees that the payment window ended and to contact Hospeda, with no amount due or how to pay (AC-12.14); staff replaces the offer with the same terms (AC-12.10, AC-12.11) |
| MANUAL: the transfer arrives after the offer lapsed | registered as unallocated, `COBRO_POSTERIOR_A_LA_BAJA`; nothing activates (AC-12.12) |
| A public plan gains a feature | private plans based on it gain it too, and their customers are told, unless the launch excludes them (D45, `plan.origin_plan_id`) |
| Staff had lowered a limit in a private plan, and the public plan raises it | the private plan keeps the lower value (AC-17.5) |
| The customer has no account | the offer creates an unclaimed one; they can pay without claiming it (AC-18.1, AC-18.4) |
| The email typed as new already has an account | 409 `AGREEMENT_CUSTOMER_EXISTS`; the wizard continues with that account (AC-18.3) |
| Agreement `ACTIVE` with an unclaimed account | paid and covered, but its listings stay unpublished until the customer claims (AC-18.8) |
| Unclaimed customer, 60 days or "I did not ask for this" | the account stays while it has an agreement that is not `WITHDRAWN` (AC-18.6) |
| Partner line and no Partner profile | the agreement covers Partner, but nothing shows until the profile exists; the wizard and the detail say so (AC-1.13) |
| Private plan version retired while anchored | children keep their anchor; an offered version stays authorizable; new offers need current versions |
| Customer asks to close the account | action 24 is refused while the account can still be charged (`ACCOUNT_CAN_STILL_BE_CHARGED`, `apps/api/src/services/account-closure/account-closure-rejection.ts:30`); the customer cancels the agreement first (or staff ends it IMMEDIATE), then closes the account. A MANUAL agreement already cancelled (`CANCEL_SCHEDULED`) keeps blocking the closure until its service ends, like any subscription without a provider link (rule I-4, `can-charge.ts`) |
| Trial in a line's vertical | converts on the payer's first credit, or on its first registered manual payment (`charged` via payer) |

## Implementation Approach

Every phase is one or more PRs into the umbrella `epic/HOS-3258-acuerdos-comerciales` (cut from
`staging`), never into `staging`. `staging` is merged into the umbrella periodically. Only when the
MVP is complete (Phases 1 to 7 and A8 here, plus the MVP of HOS-3250) does the umbrella go to `staging`, in
one PR of its own. No agreement can be created until Phase 6 exposes the admin endpoint, so the
earlier phases are dormant code with full tests. Everything listed in "Deferred to V2" stays out of
the umbrella.

**Release gate (D41).** Phase 6 can merge into the umbrella without the CRM, but no agreement is
created in production until the CRM accepts contract v1 with class `ACUERDO`, the null vertical
and `agreement.version_changed`. The production smoke of Phase 7 is the first agreement created
there. It is an operational gate the owner checks, not a CI check.

### Phase 1: Schema and private plans

1. [ ] Migrations 0349 and 0350 (incl. `agreement_version.payment_method`, `agreement_version_item`,
   `private_plan_complement`, `plan.origin_plan_id`, `referral.first_charge_manual_payment_id` and
   `agreement_version.failed` in `DOMAIN_EVENT_TYPES`, and `agreement.version_changed` in the
   integration event types, whose two CHECKs move with it), 0351,
   extras 072-075, seed 0266 + `rolePermissions.seed.ts`.
2. [ ] `@repo/schemas`: enums, admin subscription schema (incl. `agreementId`, AC-10.1),
   the two settings keys with their per-key read and write gate, and the permission, with the
   assertion that keeps it out of the SUPER_ADMIN-exclusive lists (D46, AC-10.5).
3. [ ] PRIVATE filtering on sellable listings only (`plan-catalog.model.ts`
   `findSellableCurrentVersions` and siblings) + `findAgreementSelectableVersions`; the readers
   that bypass the model (admin plan catalog, publication validation, plan migration options) and
   the acts by version id (permanent grant floor, cycle price, plan migration; AC-2.12); ACC_18
   refuses PRIVATE.
4. [ ] `check-private-plans-never-public` + integration test; recount schema tests.
4b. [ ] `private-plan.service.ts` and its four admin endpoints (`GET /private-plans/options`,
   `GET /private-plans`, `POST /private-plans`, `POST /private-plans/:planId/versions` with the
   `plan` row lock, AC-2.1 to AC-2.12, with the plan of origin and the complements folded into its
   keys and limits, US-14), gated by
   `BILLING_MANAGE_AGREEMENTS` (0351 lands in this phase) and bound to `ACC_28`; a private plan
   alone sells nothing, so this does not break the "no agreement before Phase 6" rule.

### Phase 2: Payer and children core

5. [ ] `propagatePayerTransition`, `recordCoverageLossForRow`, terms resolver,
   `resolveGraceDays`, coverage `charged` via payer; `lockAgreementScopeForPayer` and the
   global lock order ("Lock order") in every payer writer that can run AG4, with the
   `AgreementScopeLock` brand on `CANCELLED`/`CHARGE_DECLINED` (rule 8); AG4 core inside the
   propagation (rule 8: agreement `ENDED`, `end_reason`, AV8), which S12, S16, S36 and the
   mirrors of this phase need.
6. [ ] Activation funnel (the three provider-driven sites; the fourth, the registered manual payment,
   is Phase 4b; with the pending check before the closed-version guard,
   AC-5.7) + extended after-commit rule; S16, S4/S5, S6, S7
   (target state), S11 facts branch, S12 payer branch, crossing charge + `SERVICE_END_MOVED`,
   direct cancel, revocation with its refund (D24, AC-6.16), provider mirrors; first-credit `ACUERDO` branch;
   the crossing MARK for a charge on an `ABANDONED` payer (MOT:2, AC-5.8), extended to every
   terminal `ACUERDO` status; the
   `billing.agreement-confirmed` template (es/en/pt, catalog), which `activateAgreementPayer` enqueues;
   the CARD notices and their shared agreement subject (AC-16.1, AC-16.3, AC-16.5, AC-16.6, AC-16.8).
7. [ ] Refusals (child acts, courtesy, S35, pauses, add-ons, promos, S1, S13; S13 under the
   customer `users` row lock, AC-9.4); the D26 S1/manual-start/succession refusal and S37 cohort exclusion (AC-7.10); the D25 staff
   gate `assertAgreementStaffAccess` in every admin write service or handler keyed by a payer, child,
   payer payment or agreement mark, with its rule `agreement-staff-gate-declared` (AC-10.3); the widened
   `findDeclinedWithProviderLinks` (`verticals`, payers in, children out; AC-6.10, AC-6.15);
   selector decisions; S42-S51 in the catalogs; propagation-coverage, payment-method and
   children-never-call-provider guards; `mapPayerStatus` (full table) and the propagation's
   `MARK`/`FORCE` modes; the `billing-agreement-consistency-check` cron job with checks (a)
   child drift, (b) vertical add-ons (AC-6.17), (d) live children of a terminal payer
   (AC-6.14) and (e) a duplicate Tourist VIP (AC-6.18) only (manifest entry at minute 38, NOT exclusive, minute reserved by the pending
   placeholder of "Agreement consistency check job"; AC-6.4, AC-6.11); mark reasons MOT:25-29 with every recount of
   "Reconciliation mark reasons";
   the payer `ACUERDO` branch (with `agreementVerticals`/`lineCount`) in every payer fact
   emitter (AC-11.1); the `isAgreementChild` skip in every listed emitter plus the
   `agreement-child-emits-no-fact` rule (AC-11.2, AC-11.6);
   USER-scope add-on placement skip (`addon-sources.ts`, D20); D23 facts + analytics catalog
   (`catalog-billing.ts`: `ACUERDO`, `agreement_verticals`, `line_count`, the per-event
   `.superRefine`, no walker-unsupported Zod types; parity test), the `AGREEMENT_ENDED`
   cancellation path in both enums, and the API sink
   (`apps/api/src/utils/analytics/analytics-facts.ts`: admit `ACUERDO`, omit `vertical` when
   absent, sort and join `agreement_verticals`).
   **Exit criterion:** integration tests run the REAL services for every payer transition
   (activation through each of the three provider-driven sites, S16, S4, S5, S6 arrears, chargeback
   suspension, S7 both targets, S11 (customer and staff via ACC_8), S12, S12 chargeback,
   direct cancel, provider cancel mirror, S36 including a forced drifted child, crossing
   charge) on the fake with lies ON, including the notice content built for the payer; stubs
   do not count. S52 is NOT in this criterion: `endAgreement` ships in Phase 4.

### Phase 3: Authorization and agreement link

8. [ ] `agreement-offer.service.ts` (`validateAgreementTerms`, the create and preview services
   behind `POST /` and `POST /preview`, no route yet: Phase 3 tests create offers through the
   service; until Phase 4b the create service throws on `paymentMethod: 'MANUAL'`, an internal error no
   route reaches), `findAgreementBlockers`, `agreement-link.service.ts`, `authorizeAgreement`
   (with the LINK pre-pass, AC-4.17), `resolveAgreementPayerReuse` (in-flight and expired-window
   checks, AC-3.3; replacement on a changed email with step 2c, AC-3.17), the creations sweep for
   `ACUERDO` payers with the payer id as reference (AC-5.10); `buildAgreementReturnUrl` +
   `returnUrlBuilder` and the account-locale read (AC-3.13); `agreement_link.locale`;
   regenerate revoking consumed links (AC-4.11); the nine-row resolve precedence (AC-4.14);
   `ACTIVATED` revocation wired into `activateAgreementPayer` (AC-4.15); staff revoke covering
   consumed links (AC-4.16); AG4's link-revocation step (`VERSION_CLOSED`); the required payer email
   (AC-3.18, AC-4.18) and the provider answers (AC-3.19); `authorizeAgreement` without a `returnUrl` input, with step 2b
   (AC-5.6), the step 3 declined re-read and its transaction boundaries; the "Which payer a link
   records" rule (AC-4.8); link `issue`/`revoke` under the agreement -> version locks (AC-4.19);
   the `users` row lock first in authorize (AC-9.4), the step 5 23505 mapping and the authorize
   dry run without the declined re-read (AC-3.15); the customer account (D47): `createClientAccountInTx`
   behind the port, the removal block and `ACCOUNT_HAS_AGREEMENT`, the claim link after activation, the
   sweep changes and the `accountUnclaimed` mail variants (AC-18.1 to AC-18.7, AC-18.9, AC-18.10).
9. [ ] Protected and public endpoints (dormant, `POST /resolve` shape per D21, closed
   `AgreementLinkResolveResponseSchema` and `AgreementsMineResponseSchema`, both complete although
   `MANUAL_PAYMENT_DUE` is first produced in Phase 4b, public authorize
   without any email field, rate limits per AC-4.13 in the order IP -> body validation ->
   token), error-contract entries, `billing.agreement-link-used` (enqueued at activation, D22); the
   own-subscriptions exclusion (AC-3.14).

### Phase 4: Version changes and ending

10. [ ] `publishAgreementVersion` (INITIAL replace through the shared `validateAgreementTerms`,
    AC-8.15; DECREASE via `APPLYING` with the 201/202/422 outcomes, AC-8.13, AC-8.14; refusal
    of other changes), `withdrawAgreement` (the AC-8.6 sequence plus AG3), `apply`, `abandon`
    (AC-8.12) and the amount-retry rule for a `FAILED`
    `S53` version (`findLatest` returning `agreementVersionId`, port widened to `S53`, every AV7
    recorded as `agreement_version.failed`), `S53` in both `TRANSITIONS` and the input type;
    the DECREASE validations (AC-8.16), `apply` refusals (AC-8.17) and the MOT:27 lift rule;
    the consistency job's check
    (c) stale `APPLYING` (AC-8.9), with the job turned `exclusive: true` and the pending
    placeholder removed in the same PR (AC-6.11); `endAgreement` with S52 (`FORCE`, AC-6.13); the realign act
    (AC-6.12); AG4's AV7 step and its MOT:27 lift (rule 8); the provider-call and zero-row rules
    of "Lock order" for the decrease, `apply` (with the confirmed re-send), `abandon` (third
    amount -> MOT:5), withdraw/replace and check (c) (AC-8.6, AC-8.18); the amount retry's
    pre-send re-read and its `APPLYING` rule (AC-8.19); the withdraw/replace exception for a payer
    S3 abandoned (AC-8.6); `S52` in the crossing classifier (AC-5.9); the `billing.agreement-price-decreased` template
    (the other two agreement templates ship where they are enqueued: `billing.agreement-confirmed` in
    Phase 2, `billing.agreement-link-used` in Phase 3).
    **Exit criterion:** integration tests run the real services for S52 from each of the four
    payer states (with a forced drifted child), a decrease confirmed, uncertain, refused and
    abandoned (both read outcomes), the stale check, and the realign act, on the fake with
    lies ON.

### Phase 4b: MANUAL payment (US-12)

10b. [ ] `manual-agreement-calendar.ts` (pure, written first with its tests), `issueManualAgreementPayer`: payer,
    children and first installment inside the offer and the replace; the `MANUAL_PAYMENT_DUE` state
    and `openInstallment` in the Phase 3 endpoints, and the fourth activation site
    (`register-manual-payment.service.ts` -> `activateAgreementPayer`, with the period re-dated to
    the registration instant).
10c. [ ] Recurring cycle: every B row of the audit under "Manual" (selectors, opening, expiry,
    declare unpaid, late, unallocated), their propagation, the staff gate, the agreement variants of
    the installment emails, the MANUAL notices (AC-16.2, AC-16.4, AC-16.7), the receipt, the late
    preview per line, the pending item (D42); MANUAL decrease (AV9, refused while an installment is
    due, AC-12.30), withdraw, replace, S52, S11 decision and revocation with its `REQUESTED`
    refund. **Exit criterion:** integration tests run one full MANUAL life on the real services
    with the test clock: offer, first payment on the 14th and on the 15th, opening on the 1st,
    payment on the 10th, suspension on the 11th, late payment, decrease, scheduled end, and the
    mail sequence of AC-16.4; zero provider calls.

### Phase 4c: Referrals and CRM feed (US-13, US-15)

10d. [ ] Referrals (D33): qualification by the payer's first card charge or registered manual
    payment, no referee discount, no referring while the agreement is the only title, sweep and void
    admitting `ACUERDO`. It needs Phase 4b for the manual half.
10e. [ ] CRM feed (D41): the contract text first, then `@repo/schemas` integration schemas, the
    translators, and `agreement.version_changed`. The CRM side runs in parallel in its own project
    and is the release gate above.

### Phase 5: Customer web

11. [ ] `AGREEMENT` pricing situation with `agreementState` + `PlanCardCta.client.tsx` and the other
    consumers (AC-7.5); `AgreedPlanCard.client.tsx`
    (with `pendingVersion`, AC-3.16, "Cancel agreement" in grace and suspension, AC-7.1, the email
    field, AC-3.18, the MANUAL installment and how to pay, AC-12.14, complements and free items);
    the agreement-only customer across the site (AC-3.20) and the pending items (AC-3.21);
    `/{lang}/acuerdo/` and `/{lang}/acuerdo/resultado/` (noindex, no-referrer and
    `NON_SITEMAP_STATIC_PAGES`); the claim page (no trial announced in any vertical while an
    unanswered offer exists; pending-proposal reason and protected navigation, A8.24, AC-18.8;
    the `ACCOUNT_HAS_AGREEMENT` answer, AC-18.6); the help article and i18n es/en/pt.

### Phase 6: Admin (enables creation)

12. [ ] The admin agreement endpoints of "API Design" over the Phase 3-4 services (`POST /`
    and `/preview` on `agreement-offer.service.ts`, `GET /customers/:userId/eligibility`,
    `POST /customers/lookup`, `POST /:id/customer/claim-link`, `POST /:id/versions/preview`, list,
    detail, withdraw, versions, apply, abandon, end, realign, payment link; the private-plan
    endpoints shipped in Phase 1); wizard (existing or new customer, US-18; the suggested Partner
    line, AC-1.12, AC-1.13; payment method, private plans with complements, free items, prefill of
    AC-1.11), list, detail (admin response schemas) with "Replace offer" (AC-8.15) and the MANUAL
    "Payments" block (AC-12.39), link copy and revoke, decrease with retry/abandon, realign
    children, end, private-plan editor reuse, the two settings; the `admin-billing.agreements.*`
    keys of "i18n keys"; the subscription detail hides payer and child write actions without
    `BILLING_MANAGE_AGREEMENTS` (D25, AC-10.3); `SubscriptionActionLinks` receives `class`,
    `paymentMethod` and `agreementId` from the detail and applies AC-10.4 (a declared exception to
    its Q4 rule that the state never hides a link); `PartnerBillingSetupCard` gets the agreement
    state of AC-10.4; the money acts hidden, and named, without their permission (AC-10.6).

### Phase 6b: Public launches reach private plans (US-17)

12b. [ ] `propagateAdditionsToPrivatePlans` with the rule table, extras 041 edited, and its use in
    `publishPlanVersion` with the preview, the switch and the reason (AC-17.2, AC-17.3).
12c. [ ] `grantToPlansBasedOn`, `meta.privatePlans` and the guard (AC-17.1, AC-17.4);
    `billing.agreement-features-added` and the label test over the whole catalog (AC-17.9 to AC-17.11);
    the "changed since you opened it" notice of the private plan editor.

It depends on Phase 1 (plan of origin and folding) and on `agreement` existing. It is MVP: until it
ships, a public launch does not reach any private plan.

### Phase 7: Docs, guards, smoke

**A8 dependency amendments (coordinator updates existing issues, no new A7 duplicates):**
A7.1 and A7.2 must incorporate the A8 state, endpoint/error and permission deltas before close;
add A8.4, A8.5, A8.8, A8.11, A8.22 and A8.24 to their prerequisites.
A7.3 (checklist) and A7.4 (CARD E2E) add A8.5, A8.7, A8.15, A8.16, A8.21,
A8.23, A8.24 and A8.25; A7.5 (MANUAL E2E) additionally adds A8.3, A8.4, A8.12.
A7.6 adds A8.1–A8.25 to its release dependencies, resolving A8.17–A8.20 to their reused
panel issues. A8.26 has no downstream task dependency: it is a separately verifiable,
non-blocking price-comparison enhancement; absent it, no price claim may appear.

A7.3's checklist must add M1–M6: all-vertical publication and tourist trial gating; three
choices retained after adjustment and MANUAL installment expiry; claim preview, replacement,
covered-only resumption and explicit publication after closure; welcome CARD/MANUAL; readiness
with/without interest, late blockers and repeated full windows; live-attempt expiry protection;
referral copy; payer-only reporting/filter conservation; S41 family closure and notice.
A7.4's CARD E2E must exercise offer over an existing plan, warnings, interest as optional,
readiness email without interest, adjustment/replacement, all three Publish buttons, safe
continuation, claim and welcome, expiry and S41 retry. A7.5 covers MANUAL waiting/issuance,
short offer duration versus installment, lapsed installment/contact/reissue and all three exits.
Use controlled clocks/fake for temporal and race cases; the smoke checklist distinguishes these
from provider staging checks. These are planned checks, not evidence of execution in this task.

13. [ ] Spec-consolidada amendments, `apps/api/docs/route-architecture.md`, error contract,
    `docs/billing/smoke-checklist.md` agreement section, `packages/seed/CLAUDE.md` (a republished
    plan version copies `visibility` and `payment_methods`; additive grants and private plans,
    D45), `docs/guides/migrations.md` and `docs/guides/managing-billing-plans.md` (the default of
    US-17 and how to exclude), CLAUDE.md billing block (including
    `billing-agreement-consistency-check` under "Crons", "Payments and reconciliation").
14. [ ] `pnpm check:guards`; the umbrella's PR to `staging`; then the staging smoke, the CRM
    release gate (D41), PLAZO:20 read in production and set if it is missing (AC-16.8), and the
    production smoke (the real 1st and 11th are a production follow-up that does not block closing).

### Phase A8: Owner's MVP improvements (2026-12-30)

This phase extends already-landed A1–A6 pieces and the still-pending UI/manual leaves named
as dependencies. A8.1–A8.25 must finish before A7.6's release gate, even though their label sorts after
A7; A8 does not depend on A7.6–A7.9, so there is no release cycle. The coordinator adds required A8
completion to A7.6's dependencies as specified above (A8.26 is independent). Each row is one independently checkable delivery;
complexity is at most 3. Implementation task bodies and concrete file/test lists are in the
handoff `.hoja/hojas-nuevas.json` (local-only, not a versioned spec dependency).

| Key | Delivery | Complexity | Dependencies |
|---|---|---|---|
| A8.1 | Durable version responses, deadlines, adjustment history and welcome marker | 3 | A1.4, A3.1 |
| A8.2 | Offer/replacement warnings separated from activation blockers | 3 | A3.9, A3.10, A6.4, A4.13 |
| A8.3 | MANUAL warned offers defer family issuance | 3 | A8.1, A8.2, A4b.5, A4b.9, A4b.22 |
| A8.4 | Initialize response clocks and safely expire offers; rename setting | 3 | A8.1, A8.2, A8.6, A4.12, A4b.22, A6.11 |
| A8.5 | Readiness notice once per version, with or without interest | 3 | A8.2, A8.3, A8.4, A2.64 |
| A8.6 | All publication paths enforce the unanswered-offer gate | 3 | A8.1, A3.32 |
| A8.7 | Trial starts outside publication use the same gate | 2 | A8.6 |
| A8.8 | Claim drafts distinguish activation from withdrawal | 3 | A8.4, A8.6, A8.10, A3.32 |
| A8.9 | Customer adjustment request persists and notifies staff | 2 | A8.1, A3.26 |
| A8.10 | Confirmed customer continuation safely withdraws | 3 | A8.1, A4.12, A4b.22 |
| A8.11 | Protected response projection and truthful continuation preview | 3 | A8.2, A8.3, A8.9, A8.10, A8.14, A3.24, A3.27 |
| A8.12 | Card response panel and safe link navigation; all MANUAL exits | 3 | A8.11, A5.9, A5.13, A5.14 |
| A8.13 | Wizard warnings and response history in agreement detail | 2 | A8.2, A8.9, A8.14, A6.18, A6.20 |
| A8.14 | Interest is recorded without payment or cancellation | 2 | A8.1, A3.26 |
| A8.15 | Once-highlighted active-package welcome in My account | 3 | A8.1, A8.8, A5.9, A4b.9 |
| A8.16 | Agreement-only banked-month closing in three locales | 1 | A4c.6 |
| A8.17 | Agreement price and subscriber identity — reuse F7.39a / HOS-3765 | 3 | A2.58, A4b.3 |
| A8.18 | Collected/expected money and charge filters — reuse F7.39b / HOS-3770 | 3 | A8.17 |
| A8.19 | Agreement MRR and projection — reuse F7.39c / HOS-3767 | 3 | A8.17 |
| A8.20 | Paid trial conversion — reuse F7.39d / HOS-3768 | 2 | A8.17, A2.24, A4b.9 |
| A8.21 | Payer-only movement and unpaid rows | 2 | A8.17, A8.18, A8.19, A4c.13 |
| A8.22 | S41 agreement-family closure without a payment fact | 3 | A2.4, A2.23 |
| A8.23 | S41 sweep/check wiring and localized agreement notice | 2 | A8.22, A2.15 |
| A8.24 | Claim preview and page explain pending offer without trial promises | 2 | A8.6, A3.32 |
| A8.25 | Publication buttons in every vertical and staff reason display | 3 | A8.6, A8.12 |
| A8.26 | Optional, complete public-price comparison; no downstream dependency | 2 | A8.11, A8.12 |

A8.17–A8.20 are aliases for existing panel deliveries, not instructions to create duplicate
Linear issues. Their original F7.31/panel prerequisites still apply (already represented in
the existing panel issue graph); `blockedExternally` records the cross-epic coordination.
A8.21 is the uncovered movement/unpaid integration, not another implementation of F7.39a.
Expiry and panel reuse are resolved owner decisions. There are 26 execution rows: 22 new
deliveries and four reused issues. Round 2 explicitly adds A8.24–A8.26 without renumbering;
the earlier 25-row limit does not remove any of these required deliveries.

## Testing Strategy

**A8 evidence plan (not executed by the documentation task).** `SCIT/` below is
`packages/service-core/test/integration/services/`, `APIIT/` is `apps/api/test/integration/`,
and `WEB/` is `apps/web/test/components/account/agreements/`. New files are explicitly marked.
Every leaf extends the existing assertion that changes, rather than leaving an old contradictory
test green beside a new one. Use isolated fixture rows, nonzero test totals and the fake provider;
if a compiled dependency is changed, build it before its consumers' tests and after restoration.

| AC | Planned concrete test and evidence |
|---|---|
| AC-1.5, AC-1.7, AC-21.1 | `SCIT/agreement-blockers.test.ts` (existing): same raw rows, offer warnings versus authorization refusal; add `SCIT/agreement-offer-warnings.test.ts` for every D52 matrix row |
| AC-19.1, AC-19.2 | `APIIT/listing-publication/agreement-response-gate.test.ts` (new): each listing vertical, covered within quota, quota exceeded, outside offer, staff, MCP/import adapter entry points; assert no publication/trial writes on refusal |
| AC-18.8, AC-19.1, AC-19.4 | A8.24: `APIIT/account-access/account-claim-response-preview.test.ts` and `apps/web/test/components/account-claim/AccountClaim.response.test.tsx` (new): no trials in any vertical, pending reason and protected navigation, no private titles |
| AC-18.8, AC-19.7, AC-20.3 | A8.8: existing claim race test adds V1 replacement then V2 activation; covered drafts resume, uncovered drafts stay explicit on every later sign-in; all three actual closure paths require Publish |
| AC-19.4, AC-19.9 | A8.25: new `PublishButton.agreement-response.test.tsx` under `apps/web/test/components/host/` covers accommodation, venue and experience individually; editor dialog/hub tests and `apps/admin/test/features/users/UserPublicationsCard.agreement-response.test.tsx` verify panel wiring and staff reason without customer actions |
| AC-12.14, AC-19.4 | A8.12: `WEB/AgreedPlanCard.test.tsx` covers MANUAL open/lapsed installments, all three exits after adjustment, accept opens instructions/contact, never a CARD checkout |
| AC-19.3 | `packages/verticals/test/trial/agreement-response-start.test.ts` (new) and `APIIT/trial/agreement-response-race.test.ts` (new): tourist event and real customer-lock race with offer; read failure does not start |
| AC-19.4, AC-19.5, AC-19.6 | `WEB/AgreementResponsePanel.test.tsx` (new), `SCIT/agreement-adjustment-request.test.ts` (new), `SCIT/agreement-continuation-preview.test.ts` (new): three actions, sent state, exit retained, exact offer items and nonmonetary consequences; comparison null works independently of A8.26 |
| AC-19.7, AC-19.8 | `SCIT/agreement-customer-withdraw.test.ts` (new): pending/in-flight/active provider reads, unresolved payment, uncertain cancellation, retry, concurrent confirmation, MANUAL closure; `APIIT/account-access/account-claim-agreement-race.test.ts` (existing): expiry/staff/customer withdrawal never starts a trial on sign-in |
| AC-19.9, AC-21.6 | `APIIT/billing-agreement/customer-responses.test.ts` (new): actual handler reached, owner/foreign/impersonated, stale version, public closed schema rejects private fields |
| AC-20.1, AC-20.2, AC-20.3 | `SCIT/agreement-welcome.test.ts` and `WEB/AgreementWelcome.test.tsx` (new): CARD/MANUAL, duplicate activation, acknowledgement across sessions, read error, actual published versus incomplete/over-quota drafts, five vertical actions |
| AC-21.2, AC-21.7 | `SCIT/agreement-interest.test.ts` (new): one intent/notice, zero provider calls, existing title unchanged, replacement preserves history but resets current response |
| AC-21.3, AC-12.6 | `SCIT/agreement-manual-waiting.test.ts` (new): no overlapping children, no installment while waiting, one issuance after clearing, first registration still refuses a blocker, no accidental reissue of expired attempt |
| AC-21.4, AC-21.5 | `SCIT/agreement-readiness.test.ts`, `SCIT/agreement-offer-expiry.test.ts` (new): create/replace initializes CARD/MANUAL state; no-interest mail; later interest no duplicate; new blocker day 2 pauses, every release resets full window but not mail; ready polls do not reset; 3-day offer versus 7-day installment, last-day checkout, S3 before offer expiry, lapsed installment alone stays offered; no token extension or grace |
| AC-19.6 | A8.26: `SCIT/agreement-public-price-comparison.test.ts` (new) and `WEB/AgreementResponsePanel.test.tsx`: full equivalent quote higher/equal/lower, incomplete/missing/error returns null; without enhancement the panel works without price claim |
| AC-22.1 | `apps/api/test/utils/referral-progress-mail-copy.test.ts`, `packages/notifications/test/services/outbox/referral-progress-renderers.test.tsx` (existing): AGREEMENT_ONLY exact es/en/pt copy, other reasons unchanged |
| AC-23.1 | `SCIT/billing-insights-price-subscriptions.test.ts`, `billing-insights-subscriber-population.test.ts`, `billing-insights-list-subscribers.test.ts` (existing): payer + three children + standalone control, missing terms unknown, known children not unknown |
| AC-23.2 | `SCIT/billing-insights-mrr.test.ts` (existing): monthly/annual, CARD/MANUAL, leaving/suspended, aggregate rounding, internal account, no fake vertical |
| AC-23.3, AC-23.4 | `SCIT/billing-insights-collected.test.ts`, `billing-insights-list-charges.test.ts`, `billing-insights-manual-amounts.test.ts`, `billing-insights-money-events.test.ts` (existing): disjoint totals, snapshot/period amount, full payment through two line filters without multiplying rows/counts, refunds/chargebacks |
| AC-23.5 | `SCIT/billing-insights-expected.test.ts`, `billing-insights-projection.test.ts` (existing): one payer date/amount, annual and manual calendar, open versus future installment price, no child unknown-date count |
| AC-23.6 | `SCIT/billing-insights-trial-conversion.test.ts`, `billing-insights-list-trials.test.ts` (existing): paid after joining versus before, no credit, unallocated, another vertical, one conversion |
| AC-23.7 | `SCIT/billing-insights-movement.test.ts`, `billing-insights-movement-conservation.test.ts`, `billing-insights-list-unpaid.test.ts` (existing): one agreement movement/unpaid row, injected child event ignored, incomplete history remains incomplete |
| AC-23.8 | `apps/admin/test/features/billing-agreements/AgreementInsights.test.tsx` (new integration fixture over existing panel components): Agreements/Via agreement labels, filter payload, relation links, unknown and empty states; covered under the existing F7 issues |
| AC-24.1, AC-24.2 | `SCIT/agreement-provider-cancelled-attempt.test.ts` (existing, change exclusion expectation) and `provider-cancelled-attempt.test.ts` (regression): family atomicity, no payment facts, status/link/payment races, child no-op |
| AC-24.3, AC-24.4 | Same agreement S41 integration file plus `packages/notifications/test/services/outbox/billing-attempt-not-completed-renderer.test.tsx` (new): sweep/check reaches payer, one localized notice, no child or checkout analytics, consumed link stays used, new attempt succeeds |

**A8 risks:** expired token mistaken for expired offer (separate clocks); offer/trial TOCTOU
(shared customer lock and transactional read); pending checkout withdrawn without cancellation
(durable closing intent and AC-8.6); MANUAL overlap (deferred issuance, INV:8 unchanged); repeated
readiness emails (version-scoped outbox dedupe and send-time eligibility); trial started on sign-in
after withdrawal (persistent claim disposition); price claims without comparable products
(suppress them); panel counts multiplied by children (one payer source and conservation fixtures).

AAA, 90 % coverage target. Integration tests use the real database (an `isDbAvailable()`
skip is not a pass). Provider behaviour uses `@repo/payments/fake` with lies ON; any
`honestAbout` must justify itself (G15).

- **Unit**: propagation mapping (exhaustive, no-op and MARK cases: a guarded UPDATE that
  matches no row opens MOT:25 and never throws), blockers resolver (`OFFER` and `AUTHORIZE`),
  version change classification, link token issue/resolve/hash, terms and grace resolvers,
  `manualAgreementCalendar` (Argentina dates, days 1, 10, 11, 14, 15 and 31, February, December,
  monthly and annual),
  wizard validators with `PROVIDER_AMOUNT_FLOOR_MINOR`.
- **Integration (DB)**: every CHECK, FK, partial unique and trigger (extras 072-075); INV:8
  23505 mapping; each payer writer through its real service asserting S42-S51; the four
  activation sites through the funnel (lie M15 on for the card ones); S11/S12 payer branches; crons and selectors never pick
  a child; first credit emits one event per child vertical and converts a trial; private plan
  absent from sellable listings and present by id; 403 on settings reads and writes without the
  permission; the MANUAL life on the test clock with zero fake calls, and real concurrency for S13,
  double registration and registration against S3 or a withdraw (AC-12.9, AC-12.18, AC-12.19).
- **API**: auth order, shapes, every error code; public endpoints `no-store`, rate limit,
  token never logged.
- **Admin / Web**: wizard (warnings versus hard blockers per D52), link copy shown once, decrease and
  end; island states, fragment removed, `AGREEMENT` CTA, Agreed plan card, cancel dialog.
- **E2E (Playwright, fake provider server)**: offer -> authorize from My account -> fake
  authorizes -> first credit; link path without login; price decrease; end and re-offer; MANUAL offer -> read-only link -> staff
  registers the payment -> both screens show it active.
- **Guards**: mutation fixtures for each new guard (removed propagation call, new
  `paymentMethod` comparison, PRIVATE listing leak, unlisted class selector).

| AC | Test (type) |
|---|---|
| AC-1.1 | API create + audit; `AgreementCreateRequestSchema`: missing or blank `tradeName`, `tradeName` of 121 characters, `internalNotes` of 2001 characters and two lines with the same vertical -> 400; empty `lines` -> 422 `AGREEMENT_NO_LINES` (and listed by the preview); `POST /:id/versions` rejects `tradeName` (closed schema) (API, integration, unit) |
| AC-1.2 | 403 matrix; menu render (API, admin) |
| AC-1.3 | field message + disabled Next, Zod unit, API 422 (unit, admin, API) |
| AC-1.4 | 409 `AGREEMENT_ALREADY_OFFERED` / `_ALREADY_LIVE` with `existingAgreementId` and unchanged row counts; 201 when the live payer is `CANCEL_SCHEDULED`; two concurrent submissions -> one 201 and one 409, never 500 (API, integration) |
| AC-1.5 | Offer warning with seeded grant, then activation 409; warning/blocking rows parse against AgreementBlockingRowSchema (API, integration; A8.2) |
| AC-1.7 | Eligibility returns ordinary titles/grants as warnings, not hard blockers; every live status and method, add-on SCOPE and USER exception covered. AUTHORIZE still refuses them. Cross-vertical VIP and previous-agreement rules stay hard blockers per D52. Same-version children remain excluded; CARD re-offer over CANCEL_SCHEDULED allowed, MANUAL previous-agreement refusal preserved (integration, API, admin; A8.2) |
| AC-1.8 | defaults + 422 for CARD; MANUAL with `graceDays` -> 400 and with an amount above `maxChargeMinor` -> 201 (API, admin) |
| AC-1.9 | 422 in-agreement and outside VIP inheritance (API, integration) |
| AC-1.10 | body without `paymentMethod` -> 400; CARD and MANUAL stored on the version; a Partner line whose version lists only the other method -> 201 (API, admin) |
| AC-1.11 | wizard opened with prefilled data: every field editable, no request before "Offer" (admin) |
| AC-1.12, AC-1.13 | Partner line suggested, removed and not re-added; absent when blocked, prefilled or replacing; "Next" disabled without a plan; notice without a Partner profile and offer accepted; the API accepts both shapes (admin, API) |
| AC-2.1 to AC-2.6 | private plan creation, guard test, extras 072, rank index; a PRIVATE current sellable version is absent from each reader AC-2.2 lists, one case per reader (integration, guard) |
| AC-3.1 | card render (web) |
| AC-3.2 | payer + children + fake preapproval without start date (integration, E2E) |
| AC-3.3 | second press (SESSION and LINK) while the fake holds the first creation open -> 409 `PREVIOUS_ATTEMPT_IN_PROGRESS`, one payer, one fake preapproval; a press after completion, with the same email or with none -> same checkout URL with `reused: true`; a pending payer past `authorization_window_ends_at` -> 409 `COMMITMENT_TAKEN`, no write, no provider call; island: one automatic retry after ~2 s, then the "processing" state with a working retry button, for both `PREVIOUS_ATTEMPT_IN_PROGRESS` and `PREVIOUS_ATTEMPT_CLOSING` (integration, unit, web) |
| AC-3.17 | changed email, SESSION and LINK, fake read `pending` and `cancelled` -> P1 and children `ABANDONED` with an `S39` decision, P2 with email B and `reference` = P2, one cancel sent for `pending` and none for `cancelled`, never two live payers; read `active` or a foreign reference -> 409 `COMMITMENT_TAKEN`, nothing written; P1 changes between the read and the locks -> 409 `PREVIOUS_ATTEMPT_IN_PROGRESS`; no email -> reuse, never a replacement; same email in other case or with spaces -> reuse; rejected creation -> re-mint of the same payer with the new email (integration, API, fake) |
| AC-3.18 | card field prefilled with the remembered email, else the account email; blank or malformed -> field message, and a malformed one sent anyway -> 400; pending checkout -> no field, "Continue to MercadoPago" sends no email and reuses, "Use another MercadoPago email" reveals an empty field; no email while the creation is in flight, refused, not applied or past its window -> 422 `PAYER_EMAIL_REQUIRED`, nothing written, and the empty field shown; `+` warning; `users.last_successful_payer_email` unchanged after an agreement charge (web, API, integration) |
| AC-3.19 | fake refusals RP21 to RP23, 429 and 5xx on both paths -> the status, reason, `details.cause` and `Retry-After` of AC-3.19; the form stays open and the next press re-mints; `rejectionCause` survives a reload in `/agreements/mine` (API, web, fake) |
| AC-3.20 | customer with only an agreement: presence true, tabs shown, no empty state, dashboard and `get_my_plan` answer the agreement, no plan change offered (API, web) |
| AC-3.21 | 3-line agreement in grace -> one pending item; an open MANUAL installment -> one, also in grace; `CHARGE_DECLINED` children raise none (integration, web) |
| AC-3.4 to AC-3.6, AC-3.8 | API errors; AC-3.5 leaves the version and link valid and the retry succeeds once the freeze lifts (API, integration) |
| AC-3.7 | blocker appears after offer, both paths (link: `AGREEMENT_NOT_AVAILABLE`); INV:8 race maps to the same 409 (integration) |
| AC-3.9 | old agreement CANCEL_SCHEDULED with disjoint verticals; authorize refused on both paths (link: `AGREEMENT_NOT_AVAILABLE`) (integration) |
| AC-4.1 to AC-4.7, AC-4.9 | link lifecycle; AC-4.5 after a `CREATION_NOT_APPLIED` replacement resolves to the new payer, old payer and children `ABANDONED` with an `S39` decision; the public authorize response has no email key (`strictObject` rejects `declaredPayerEmailMasked`) while the protected one carries it (unit, API, integration, guard) |
| AC-4.8 | `billing.agreement-link-used` enqueued once at activation for a link-created payer, in the locale, without payer email or token; none for a session-only authorization, a link payer that never activates, a replacement payer after a `CREATION_NOT_APPLIED` made from My account (AC-4.5), or a later payer authorized from My account after the link payer was abandoned; SENT once for a `CREATION_NOT_APPLIED` replacement made through a LINK authorize, after which `consumed_subscription_id` = the new payer; SENT once when L, after its own payer was abandoned, is used for a LINK authorize that reuses a pending payer created from My account (integration, email template render) |
| AC-4.10 | 410/404 page renders only the generic message; error body without agreement data (API, web) |
| AC-4.19 | two concurrent `POST /payment-link`: both 201, one open link, the first `REGENERATED`; version withdrawn before the second's lock -> 409 `AGREEMENT_VERSION_NOT_OFFERED`; a forced 23505 (unit, stubbed insert) -> 409 `AGREEMENT_LINK_CONCURRENT_ISSUE` (integration, unit) |
| AC-5.1 | activation via notice, read, S3 and credited-pending, one tx (integration) |
| AC-5.2 | window expiry propagation (integration) |
| AC-5.3 | S16 from PENDING and from ACTIVE; agreement ENDED vs OFFERED (integration, fake) |
| AC-5.4 | first credit events + trial conversion (integration) |
| AC-5.5 | DB fixture: a `PENDING_AUTHORIZATION` payer seeded directly on a `WITHDRAWN` version (the withdraw act would abandon it and reach AC-5.7 instead); the fake authorizes it via notice, S3 and credited-pending; one cancel, payer ABANDONED, mark, no retry loop (integration, fake) |
| AC-5.10 | M15 on: a first charge that names no preapproval is linked by `external_reference` = payer id and credited once; before the authorized payment is readable the notice is `DEFERRED` and nothing is written; same after a replacement and a sweep recreation (integration, fake) |
| AC-6.1 to AC-6.3 | each payer writer propagates; S7 both targets; S6 and chargeback suspension build per-line notice content for the payer; `end_reason` per the derivation table, including a staff S11 through ACC_8 -> `STAFF_CANCELLED` via the `actorType` returned by `findCancellationDecision` (integration) |
| AC-6.4 | consistency job opens MOT:25 on a drifted child (integration) |
| AC-6.5 | extras 075 + static guard (integration, guard) |
| AC-6.6 | selectors never pick children (integration) |
| AC-6.7 | crossing-charge extension S51 (integration) |
| AC-6.8 | no-op; MARK + alert on a notice, on a customer S11 and on a staff S11 through ACC_8 with a drifted child; no endpoint answers `AGREEMENT_CHILD_STATE_MISMATCH` (unit, integration) |
| AC-6.9 | AG4 with an `APPLYING` decrease -> `FAILED`, active -> `ENDED`, links revoked; a separate `OFFERED` agreement of the customer untouched (integration) |
| AC-6.10 | S1 after a declined agreement proceeds (integration) |
| AC-7.1 | from ACTIVE: S11 facts from the version, add-on S11 rule skipped, S12 payer branch; from GRACE_PERIOD and SUSPENDED: direct cancel S50; preview outcome; the card renders "Cancel agreement" for a payer `ACTIVE`, `GRACE_PERIOD` and `SUSPENDED` (integration, E2E, web) |
| AC-7.2 to AC-7.4, AC-7.6 | one table-driven test over every row of the refusal table (act x child/payer/vertical -> reason, nothing written); courtesy hidden in the admin detail for payer and child (API, integration, admin) |
| AC-7.7 | USER-scope purchase skips the agreement vertical and resolves in W; no non-agreement title and one vertical skipped -> `AGREEMENT_ADDONS_NOT_AVAILABLE`; no title and nothing skipped -> `NO_VALID_TITLE` (integration) |
| AC-7.8 | pre-existing USER add-on stays `ACTIVE` and charging, absent from the agreement verticals' effective set, no consistency mark, absent from the per-line suspension notice (integration) |
| AC-7.11 | offers and targets leave the agreement verticals out; a USER add-on offered only with another compatible title (integration, web) |
| AC-7.5 | pricing situation + CTA: a `PENDING_AUTHORIZATION` child -> `agreementState: 'PENDING_AUTHORIZATION'` and the "pending" copy for CARD or "pendingManual" for MANUAL, never "included"; `ACTIVE`, `GRACE_PERIOD`, `SUSPENDED`, `CANCEL_SCHEDULED` -> `INCLUDED`; no checkout button in either (API, web) |
| AC-8.1, AC-8.2 | decrease via `APPLYING` with fake `changeAmount` + M5 email; reconciliation sweep run while `APPLYING` re-sends the NEW amount over the old one (AC-8.19 covers the third amount); decision recorded as `S53`; PERIOD comparison picks the version effective at `chargeCreatedAt` and is `NOT_COMPARABLE` during `APPLYING`; refusals (integration); unit: after a confirmed decrease, a charge created after AV4 matches exactly one version (the `DECREASE`), with the old version's `closed_at` equal to the new one's `activated_at`; `ck_agreement_version_closed_at` / `_activated_at` reject a closed status without `closed_at` and an `ACTIVE` row without `activated_at` (unit, integration) |
| AC-8.3 to AC-8.5 | version rules (higher amount, other method, cycle, lines or free items -> 409 `AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT`) and withdraw (API) |
| AC-8.6 | a MANUAL payer (branch 0) -> payer, children, installment and version closed with zero provider calls and no decision; withdraw and replace with a pending CARD payer on the fake: latest key open -> 409 `PREVIOUS_ATTEMPT_IN_PROGRESS`, nothing sent; no link and latest key completed with a definitive refusal (`isDefinitiveCreationRefusal`) -> abandoned with zero provider calls; a bare rejection, a 409 and a `THROTTLED_BY_PROVIDER` (429) -> 409 `PREVIOUS_ATTEMPT_IN_PROGRESS`; a payer with an older definitively refused key and a newer OPEN key (retry after a rejection) -> 409 `PREVIOUS_ATTEMPT_IN_PROGRESS` (the latest key decides); no link and any other completed result -> 409 `PREVIOUS_ATTEMPT_IN_PROGRESS`; link present and `pending`/`cancelled` read -> one tx then cancel, failed cancel retried by the sweep; `active` (or any other) read -> 409 `AGREEMENT_PAYER_AUTHORIZING` and activation; re-validation: the payer activates (or its latest key changes) between the `pending` read and the writing transaction -> 409 `AGREEMENT_PAYER_AUTHORIZING`, nothing written, no cancel; S3 abandons the payer in that gap -> the withdraw proceeds (version `WITHDRAWN`, agreement `WITHDRAWN`), no cancel sent by the act; no transaction holds a lock during the fake read (integration) |
| AC-8.7 | end then re-offer with OVERLAPPING and with disjoint verticals: offer accepted, authorize blocked until old ENDED, then succeeds (integration, E2E) |
| AC-8.8 | full mode x payer-state matrix, incl. an `OFFERED` agreement with no payer and with a pending payer -> 409 `allowedModes: []` for both modes; S52 creates no refund, writes before the provider cancel, failed cancel retried by the sweep; S52 with a drifted child proceeds and forces it (integration) |
| AC-8.9 | stale `APPLYING` promoted on a matching read with MOT:27 lifted by `SYSTEM_USER_ID`; marked on a mismatching or failed read; young `APPLYING` ignored; threshold read from the setting (integration, fake) |
| AC-9.1 | S13 refusal (integration) |
| AC-9.3 | an actor with only `BILLING_SETTINGS_WRITE` -> 403 on read and write of both keys; one with only `BILLING_MANAGE_AGREEMENTS` -> 200, empty text included (API) |
| AC-10.1, AC-10.2 | admin list/detail; a payer shows the amount and cycle of its agreement version and a null `planVersion`, a child a null `price` and its private version; `agreementId` set for the payer and each child, `null` for other rows, and the "via agreement" link uses it (API, admin) |
| AC-10.2 (payer shown) | agreement whose version had an `ABANDONED` payer and then a live one: detail `payer` and list `payerStatus` show the live one and `children` only its children; with no live payer, the newest by `created_at DESC, id DESC` (API) |
| AC-10.3 | table-driven over every gated admin write endpoint and preview: ADMIN with the route permission on a payer id and on a child id -> 403 `ADMINISTRATIVE_ACTION_FORBIDDEN`, no `details`, nothing written, zero fake calls; unknown id -> 404; non-agreement row -> unchanged; an actor with both permissions -> the act runs; the gate answers before any other refusal (a child id gets 403, not `AGREEMENT_CHILD_ACT_ON_PAYER`; courtesy revoke and resume with a stale `expectedStatus` get 403, not 409); a mutation that removes one gate call fails `agreement-staff-gate-declared`; the subscription detail renders no write action for an ADMIN on a payer or child (API, integration, admin, guard) |
| AC-10.4 | a child's detail renders none of the six actions; a payer's hides pause, plan change and courtesy; the Partner card shows the agreement instead of the setup action (admin) |
| AC-10.5 | the permission is in no exclusive list; granted to ADMIN by role and to one user by override -> accepted, and that actor lists, offers, publishes a private plan and edits both settings; seeded database: only SUPER_ADMIN has it (unit, API, integration) |
| AC-10.6 | a non-SUPER_ADMIN with panel access and only this permission runs the whole CARD wizard with no 403; MANUAL detail without Register, naming the missing permission (API, admin) |
| AC-11.1, AC-11.2 | payer facts with class `ACUERDO`, no `vertical` key, and `agreement_verticals` (sorted, comma-joined, also when the emitter reads the lines unsorted) plus `line_count` for activation, credit, rejection, grace, suspension, recovery, cancel scheduled (S11 by the customer and by staff via ACC_8; S7 to `CANCEL_SCHEDULED` emits `RECOVERED` only; the S49 mirror of our own cancellation emits one payer `CANCEL_SCHEDULED` fact), cancelled (S52 -> `path: 'AGREEMENT_ENDED'`); each fact goes through `createAnalyticsFactSink` with a capture spy: the spy is called, `!('vertical' in properties)` and both agreement properties match; across every one of those acts the spy records ZERO calls with a child's `subscriptionId` (integration, unit on `apps/api/src/utils/analytics/analytics-facts.ts`); per listed emitter a unit test that an `AGREEMENT` child row produces no fact; rule `agreement-child-emits-no-fact` of `check:package-scanners` (guard, with a mutation that removes one `isAgreementChild` call, and an allowlist test that pins its five entries) |
| AC-11.3, AC-11.4 | catalog `.superRefine` accepts/rejects per class (`vertical` vs `agreement_verticals`/`line_count`, `plan_version_id`/`billing_option_id` on activation); `line_count` 51 and a 501-character `agreement_verticals` rejected; `AGREEMENT_ENDED` accepted (new case next to `billing-catalog.test.ts:144-158`; no frozen enum count changes); parity with `VerticalEnum` via `.shape.vertical.unwrap()`; forbidden-key and `pf_entity_id` checks; no `z.intersection`/`.and()`/`z.record`/`z.tuple`/`z.lazy` in the catalog (`umami-limits.test.ts`) (unit in `packages/analytics`, `catalog-parity.test.ts`) |
| AC-2.7 to AC-2.9 | fixed defaults written (`rank`, `trial_days`, `allows_pause`, `grace_days`, `payment_methods`); a body with `paymentMethods` -> 400; extra field -> 400; second version flips `current`; duplicate slug -> 409 `PRIVATE_PLAN_SLUG_TAKEN`; PUBLIC `planId` -> 404; base version with a role or another vertical -> 422 (API, integration) |
| AC-3.10 | double press with an OUTSIDE blocker absent: second press returns the same payer (`reused`), no 409; same after a rejected creation (re-mint) and after `CREATION_NOT_APPLIED` (replacement); with a live tourist PRINCIPAL seeded after the first press next to a VIP-inheriting line -> 409 listing only the tourist row (integration, API) |
| AC-3.11 | `/agreements/mine` with old ACTIVE + payer `CANCEL_SCHEDULED` and new OFFERED: two entries, ACTIVE first, `authorize.allowed = false` with `AGREEMENT_PREVIOUS_NOT_ENDED` and `availableAfter`; closed schema rejects an extra key (API, web) |
| AC-3.12 | each of the two 422 reasons provoked between offer and authorize, both paths (link: 409 `AGREEMENT_NOT_AVAILABLE`); nothing written, link not consumed (integration, API) |
| AC-3.13 | SESSION, LINK and creations-sweep payers all get `/{lang}/acuerdo/resultado/` with no query; locale from account, from `agreement_link.locale`, and `es` fallback for an unknown value; S1 keeps `buildAuthorizationReturnUrl` (unit on `authorization-return-url.ts`, integration) |
| AC-4.11 | regenerate after a consumed link: old token -> 410 `REPLACED`; revoked checked before consumed; LINK reuse consumes the open link (integration, API) |
| AC-4.12 | resolve returns `MANUAL_PAYMENT_DUE` with `dueAt`, `lastPayableDay` and `howToPay` for a MANUAL version, and for CARD `AUTHORIZABLE`, `CHECKOUT_PENDING`, `BLOCKED` with no reason key, provoked once per `AgreementAuthorizeBlockReasonSchema` value (closed schema rejects `blockedReason`; the reason is logged); a pending payer plus a freeze -> `BLOCKED`, not `CHECKOUT_PENDING`; a pending payer whose creation was refused or whose window passed -> `AUTHORIZABLE`; authorize re-checks and answers 409 `AGREEMENT_NOT_AVAILABLE` without details for each blocker, previous-agreement, grant, amount or VIP case that appears after resolve, and `NEW_PAID_SIGNUPS_FROZEN` for the freeze; resolve with a declined live-preapproval payer makes zero provider calls (no step 2b or 2c); public bodies carry no ids (API, web) |
| AC-4.13 | 11th resolve per minute from one IP -> 429 with `Retry-After`; 6th authorize per token per minute -> 429, and the page disables retry until `Retry-After`; the rate-limit store holds no plain token; an invalid body (no token, or a malformed email) -> 400 before the token limiter (5 invalid bodies then a valid one is not 429) (`HOSPEDA_TESTING_RATE_LIMIT` set) (API) |
| AC-4.14 | one table-driven test per precedence row, plus overlap cases: revoked AND expired -> the revoke cause; expired AND payer `ACTIVE` -> `EXPIRED`; consumed link with payer `ACTIVE` and not revoked (revocation row deleted in the fixture) -> `USED`, never `CHECKOUT_PENDING`; consumed, version `WITHDRAWN`, no live payer -> `VERSION_CLOSED`; same order on resolve and public authorize (unit, API) |
| AC-4.15 | seeded open + consumed fixture; activation revokes consumed links `ACTIVATED` and open links `VERSION_CLOSED` in the same tx; both answer 410 afterwards; `agreement-link-used` still sent per AC-4.8 (integration, API) |
| AC-4.16 | same seeded fixture; `DELETE /payment-link` revokes open and consumed links `STAFF_REVOKED`; pending payer untouched; 204 with nothing to revoke (API, integration) |
| AC-4.17 | for each of AC-4.14 rows 1 to 6, with a declined payer whose preapproval the fake keeps live: public authorize answers the row's 404/410, the fake records zero reads and cancels, no before-cancel notice is enqueued; a version `WITHDRAWN` between the pre-pass and the locks still answers 410 `VERSION_CLOSED` (API, integration, fake) |
| AC-4.18 | link page field starts empty and is required in `AUTHORIZABLE`: blank or malformed -> field message; a body with a malformed email -> 400 and one with none -> 422 `PAYER_EMAIL_REQUIRED`, no write, and a page opened in `CHECKOUT_PENDING` whose window then passes reveals the empty field; in `CHECKOUT_PENDING` no field, "Continue to MercadoPago" with no email -> stored checkout, "Use another MercadoPago email" -> empty field and replacement; the typed email is stored as `declared_payer_email` and sent to the fake as `payer_email`; no public response carries it; the MANUAL page has no field; the creations sweep searches and recreates with the stored value (API, integration, web) |
| AC-3.14 | own-subscriptions excludes the payer and the children, returns the non-agreement PRINCIPAL, parses against the unchanged schema; `MySubscriptions.astro` renders no agreement row (API, web) |
| AC-6.12 | realign writes the drifted child to `mapPayerStatus`, lifts its MOT:25, emits a coverage event and no fact; no-op when aligned; 409 `AGREEMENT_NO_PAYER` only for an agreement that never had a payer; an `ENDED` agreement with a `CANCELLED` payer and a `GRACE_PERIOD` child -> child `CANCELLED`; 403 without the permission; `mapPayerStatus` unit-tested over all nine payer statuses (unit, integration, API) |
| AC-6.13 | S52 and S36 with a drifted live child: payer and child `CANCELLED`, MOT:25 opened and lifted by the actor in the same tx; withdraw/replace with a drifted child: forced `CANCELLED`, consistent children `ABANDONED`; a terminal drifted child left as is (integration) |
| AC-7.9 | staff S11 via ACC_8 -> `CANCEL_SCHEDULED` propagated, `end_reason = STAFF_CANCELLED` at S12; no credited period -> `service_ends_at = now`; staff direct cancel from grace -> `STAFF_CANCELLED` (integration) |
| AC-8.12 | abandon: new-amount read -> promoted and 409 `AGREEMENT_VERSION_ALREADY_APPLIED`; old-amount read -> `FAILED`, decision with the actor, MOT:27 lifted; third amount -> 200 `FAILED`, MOT:27 lifted, MOT:5 open on the payer, later sweep sends no `changeAmount`; read failure -> 503; after `FAILED` the AUTHORIZATION expected amount is the `ACTIVE` one, a charge inside the closed interval is `NOT_COMPARABLE`, and the amount retry inside its window does NOT call `changeAmount` (fake call count 0) but reports the divergence; a full reconciliation sweep after the abandon completes without `INVALID_RECORDED_AMOUNT_MUTATION_TRANSITION` (the AV7 event is `agreement_version.failed`, invisible to `findLatest`) and makes zero `changeAmount` calls (integration, fake) |
| AC-8.13 | fake refuses `changeAmount` -> 422 `AGREEMENT_PROVIDER_REJECTED_AMOUNT`, version `FAILED`, payer version and email unchanged; later sweep sends nothing (integration, API) |
| AC-8.14 | fake timeout / 5xx / stale read -> exactly 202 `{ applied: false, status: 'APPLYING' }`, MOT:27 open, never 503; confirmed -> 201 `applied: true` (API, integration) |
| AC-8.15 | replacement and its preview classify every D52 row: ordinary in-line live subscription/complement/permanent grant -> warnings, selection and replacement allowed; only hard blockers produce 422/409 (VIP cross-vertical conflicts, invalid terms, other agreement). Own pending children excluded; MANUAL with another unended agreement -> 409 `AGREEMENT_PREVIOUS_NOT_ENDED`; refusal preserves old offer/payer/links. Preview writes nothing, same warnings/problems, no same-agreement ALREADY_OFFERED; ACTIVE -> VERSION_NOT_OFFERED. Wizard prefilled; A8.2 amends A4.13 tests (API, integration, admin) |
| AC-5.1 (email) | `billing.agreement-confirmed` renders verticals, complements, items, amount, cycle and method in es/en/pt (email template render) |
| AC-5.5 (payments) | the payments of the abandoned payer hang on the MOT:26 mark; `refundConfirmation = true`, `defaultProposal = 'REFUND'` (the new MOT:26 entry of `RECONCILIATION_MARK_REASON_CATALOG`, "Reconciliation mark reasons (MOT:25-29)") (integration) |
| AC-6.11 | job registered in the manifest at `38 * * * *`; Phase 2: not exclusive, placeholder pending entry present, stagger guard green; Phase 4: `exclusive: true`, placeholder gone, stagger guard green, two overlapping runs -> one skipped by `withCronLock`; a repeated drift accumulates on the open mark (unit, integration) |
| AC-8.10 | same terms -> 422 `AGREEMENT_VERSION_NO_CHANGE`; grace-only change -> 422; decrease with a new grace applied to a grace entered after AV4, not to a running one (API, integration) |
| AC-8.11 | PERIOD comparison for an INITIAL version uses the payer's `created_at` as `effective_from` (CARD); `agreementAmountAt` with a `period_start` earlier than a MANUAL payer's `created_at` answers the `INITIAL` amount, never `NO_VERSION` (unit, integration) |
| AC-11.5, AC-11.6 | activation through each of the four sites yields exactly one `SUBSCRIPTION_ACTIVATED` (payer, `ACUERDO`) and none for children; a 3-line agreement entering grace yields exactly one `GRACE_STARTED` in total (`line_count: 3`) (integration) |
| Notices (verticals) | grace started/reminder, arrears and chargeback suspension, renewal, cancellation confirmed, first charge declined, paid after cancellation (S7 to `CANCEL_SCHEDULED`), signup incomplete and the before-cancel kinds list the verticals for a payer and never send a NULL vertical (email template render, integration) |
| Mark catalog | MOT:25-29 in `RECONCILIATION_MARK_REASONS`, the schemas vocabulary, admin labels, enrichment labels; recount tests 24 -> 29, `refundConfirmation` count 9 -> 10, `defaultProposal` counts `REFUND` 8 -> 9 and `NONE` 14 -> 18; migration 0350 CHECK accepts 25-29 (unit, integration) |
| AC-5.6 | declined payer with a `DEFERRED` cancel (fake keeps the preapproval live): re-authorize -> 409 `PREVIOUS_ATTEMPT_CLOSING`, one before-cancel notice and one fake cancel, nothing written; next press after the fake reports `cancelled` -> P2 created; never two live preapprovals; the same through a regenerated link, while P1's consumed link answers 410 `USED`; a standalone PRINCIPAL declined (cancel deferred) between step 2b and step 3 -> 409 `PREVIOUS_ATTEMPT_CLOSING`, nothing written (integration, fake) |
| AC-5.7 | two activations of one pending payer run concurrently (notice and credited-pending sweep): exactly one activation, the other returns `{ activated: false, terminal: true }`; zero fake cancels, zero MOT:26, version and agreement `ACTIVE`, one `SUBSCRIPTION_ACTIVATED`; activation of an `ABANDONED` payer on a still-`OFFERED` version -> no-op, no AV3/AG2, links untouched, no email (integration, fake) |
| AC-5.8 | withdraw with a failed fake cancel, then the fake charges and the charge is credited: the payment hangs on MOT:2 on the payer, the mark cannot be lifted while it is unresolved, staff refund from the mark resolves it; the same after an AC-5.5 abandon (a second, later charge), on a payer `CHARGE_DECLINED` by S16 with a `DEFERRED` and with a `FAILED` cancel, and on one `CANCELLED` by S36 with a failed cancel; a `PRINCIPAL` row in each of those cases keeps today's `NONE`; a repeated notice of a charge that gave service (`ACTIVE`, S5, S7, S51) marks nothing after any end; one credited suspended (paused authorization, S23) or in grace (S24) that returned nothing, one whose S51 was lost before S12, one charged after S11 and one credited after the end are marked on their next notice, once; one S36 is returning is not, and is when that refund `FAILED` or is partial (unit on `cancellation-crossing-rule.ts`, integration, fake) |
| AC-6.14 | job: live `GRACE_PERIOD` child under a `CANCELLED` payer of an `ENDED` agreement -> child `CANCELLED`, coverage loss, MOT:25 opened and lifted by `SYSTEM_USER_ID`, one coverage event; `ACTIVE` child under an `ABANDONED` payer -> `CANCELLED`; `PENDING_AUTHORIZATION` child under an `ABANDONED` payer -> `ABANDONED`; a terminal child under a terminal payer not selected (integration) |
| AC-6.15 | S1 and the manual signup in a vertical outside the agreement, with a declined payer whose preapproval is live -> 409 `PREVIOUS_ATTEMPT_CLOSING` and the payer's preapproval cancelled; children never selected; unit test of the widened `findDeclinedWithProviderLinks` query (integration, unit) |
| AC-6.16 | S36 preview on an `ACTIVE` payer shows the full last charge as the refund; confirm -> payer and children `CANCELLED`, agreement `ENDED` `REVOKED`, one RF1 of the full amount on the payer's payment, preapproval cancelled after commit, one payer `SUBSCRIPTION_CANCELLED` `path: 'REVOKED'` and no child fact; a drifted child forced (AC-6.13); `SUSPENDED` payer and a closed window keep S36's refusals; child id -> `AGREEMENT_CHILD_ACT_ON_PAYER` (integration, API, fake) |
| AC-6.17 | seeded `VERTICAL_SUBSCRIPTION` add-on on a child -> MOT:28 on the child, add-on untouched; second run accumulates; USER add-on -> no mark (integration) |
| AC-6.18 | seeded live agreement tourist child + live non-agreement VIP-inheriting `PRINCIPAL` -> MOT:29 on the `PRINCIPAL`, nothing written; second run accumulates; without the `PRINCIPAL` -> no mark (integration) |
| AC-8.16 | decrease above `maxChargeMinor`, below the floor, and with grace = cycle -> 422; another payment method -> 409 `AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT`; with a retired line plan version -> still accepted (API, integration) |
| AC-8.17 | `apply` with payer `GRACE_PERIOD` -> 409 `AGREEMENT_PAYER_NOT_ACTIVE`, no provider call; old-amount read and fake refusal of the re-send -> 422, version `FAILED`, `agreement_version.failed` event, MOT:27 lifted by the actor; new-amount read -> 200 `ACTIVE` with MOT:27 lifted; third-amount read -> 409 `AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED` with `details.providerAmountMinor`, nothing written, zero `changeAmount` calls; `apply` with a matching `confirmResendOverAmountMinor` -> one `changeAmount` with the `APPLYING` amount, then promote / 422 / 200 `APPLYING` per the fake; a stale confirmation -> 409, zero calls (integration, API) |
| AC-8.18 | publish vs abandon: the fake holds `changeAmount` until abandon commits `FAILED`, then applies the new amount -> 409 `AGREEMENT_VERSION_NOT_APPLYING`, version stays `FAILED`, MOT:5 open on the payer, no email, no MOT:27; publish vs AG4 (S52 during the call) -> 409, no write, no mark; the same race on the refusal and unknown-outcome paths writes nothing; `apply` and `abandon` on a version `FAILED` meanwhile -> 409; job vs abandon: the fake read for check (c) returns the new amount, an abandon commits `FAILED` before the job's transaction -> the job writes nothing (no AV5/AV4, no email), the version stays `FAILED`; a forced 0-row AV4 after AV5 rolls both back (old version still `ACTIVE`); amount retry vs abandon: abandon commits between the comparison's start and its pre-send re-read -> zero `changeAmount` calls (integration, fake, unit) |
| Lock order (minor 3) | activation, S52 and AG4 through S12 run concurrently on one agreement: no `40P01`, final state consistent; authorize steps 1-5 roll back together on a step 5 failure (integration) |
| MOT:27 lift (minor 2) | every exit from `APPLYING` (publish, `apply`, `abandon`, stale check, AG4) leaves no open MOT:27 on the payer, with `liftedBy` = the actor or `SYSTEM_USER_ID` (integration) |
| AC-2.10 | two concurrent version publishes on one private plan: both 201, one `current` version; a forced 23505 (unit, stubbed insert) -> 409 `PRIVATE_PLAN_CONCURRENT_PUBLISH` (integration, unit) |
| AC-2.11, AC-2.12 | origin copied from a PUBLIC base and inherited from a PRIVATE one; S13, plan migration and ACC_19 with a PRIVATE version id -> 422 `PRIVATE_PLAN_VERSION_NOT_ALLOWED` through each route, nothing written (integration, API) |
| AC-3.15 | old declined attempt whose fake preapproval is `cancelled`: `/agreements/mine` -> `authorize.allowed = true`, resolve -> `AUTHORIZABLE`, zero fake calls; the real authorize then proceeds (API, integration, fake) |
| AC-3.16 | `/agreements/mine` with a `DECREASE` `APPLYING`: `version` = the `ACTIVE` one, `pendingVersion` with the `APPLYING` amount; `null` otherwise; closed schema rejects an extra key in `pendingVersion` (API, web) |
| Step 5 23505 (minor 4) | a forced 23505 on `uq_subscription_live_payer_per_version` at step 5 (unit, stubbed insert) -> 409 `PREVIOUS_ATTEMPT_IN_PROGRESS`, the transaction rolled back, nothing written (unit) |
| AC-5.9 | S52 with a failed fake cancel, new agreement authorized, then the old preapproval charges and is credited: MOT:2 on the old payer with the payment hung, covered period on the old payer only, old children `CANCELLED` with no coverage event, new agreement untouched; unit: `classifyCancellationCrossing` -> `MARK` for an `ACUERDO` row `CANCELLED` + `S52`, `crossingMarkReason('S52')` = `COBRO_POSTERIOR_A_LA_BAJA` (unit on `cancellation-crossing-rule.ts`, integration, fake) |
| AC-7.10 | S1 and manual start of a VIP-inheriting plan with a live `AGREEMENT` tourist child (pending and active) -> 422 `AGREEMENT_TOURIST_VIP_REDUNDANT`, nothing written, zero fake calls; a non-VIP plan proceeds; plan change of a standalone accommodation `PRINCIPAL` to a VIP-inheriting version with a live agreement tourist child -> 422 `AGREEMENT_TOURIST_VIP_REDUNDANT`, no successor row, zero fake calls; S37 to a VIP-inheriting target -> that cohort row `EXCLUDED` with `AGREEMENT_TOURIST_VIP_REDUNDANT` in preview and launch; a tourist purchase next to an active VIP-inheriting child -> 409 `TOURIST_VIP_INHERITED` (integration, API, web) |
| AC-8.19 | `S53` `APPLYING` inside the window: fake shows the old amount -> one `changeAmount` with the `APPLYING` amount; fake shows a third amount -> zero `changeAmount` calls, MOT:5 opened on the payer, accumulated on the next run (integration, fake) |
| AC-9.4 | S13 and authorize on the same customer and vertical run concurrently: exactly one commits, the other answers its D8 409; seeded live grant + live child -> the sweep's grant fan-out check opens MOT:10 on the child, nothing else written (integration) |
| AC-12.1, AC-12.2 | extras 074 and 075 refuse a change of `payment_method`, and a CARD payer or a `provider_link` on a MANUAL version (integration) |
| AC-12.3 | a line whose plan version lists only the other method is accepted (API) |
| AC-12.4, AC-12.5 | Blocker-free MANUAL offer: agreement, version, payer, children and one AWAITING installment in one commit, emails enqueued, zero fake calls; forced insert failure rolls back everything. Warned offers use AC-21.3 instead (integration, fake) |
| AC-12.6 to AC-12.8 | ordinary live subscription/complement/grant in line vertical -> warnings and terms-only MANUAL waiting offer per D52, not 409; first registration still refuses. Previous agreement CANCEL_SCHEDULED -> PREVIOUS_NOT_ENDED, otherwise live -> ALREADY_LIVE; freeze does not stop MANUAL; cap applies only to CARD (API) |
| AC-12.9 | MANUAL issuance against S13 never creates overlapping coverage: if grant wins, terms-only waiting offer is allowed; if family issuance wins, S13 refuses. First registration rechecks (integration) |
| AC-12.10 to AC-12.12 | S3 past the window closes payer, children and installment with the agreement still `OFFERED`; re-offer with a new last day to pay; late transfer as unallocated -> MOT:2, nothing activates (integration) |
| AC-12.13 to AC-12.16 | link read-only and row unchanged; card open/lapsed MANUAL installment always shows US-19 choices, including after adjustment. Lapsed installment: MANUAL_OFFER_EXPIRED, howToPay null, no amount due; accept opens contact, staff may reissue; link 410 EXPIRED. Payment -> link 410; authorize -> AGREEMENT_NOT_CARD on both paths (API, web) |
| AC-12.17 | registering the first installment activates everything in one commit, one receipt, links revoked `VERSION_CLOSED`, one confirmation, no signup email (integration) |
| AC-12.18, AC-12.19 | two registrations -> one success and one 409; registration against S3 and against a withdraw -> one winner, no `40P01` (integration) |
| AC-12.20, AC-12.21 | no other act activates; every manual act on a child id -> 409 `AGREEMENT_CHILD_ACT_ON_PAYER` (API, integration) |
| AC-12.22 to AC-12.25 | opening on the 1st: one installment, payer and children in grace until the 11th, one email; first run on the 4th and on the 12th -> ten payable days from that day, `period_start` still the 1st, `lastPayableDay` in response and mail; second run no-op; registration returns all to `ACTIVE`; the plans' own grace is ignored (integration) |
| AC-12.26 to AC-12.28 | the 11th: payer and children `SUSPENDED`, one coverage loss per child, one email; late preview per line and full restore; a duplicate transfer -> `COBRO_DUPLICADO`, no state change (integration, API) |
| AC-12.29 to AC-12.31 | decrease in one transaction with one shared instant and zero fake calls; open installment -> 409 `AGREEMENT_PAYER_NOT_ACTIVE`; `ACTIVE` payer with `next_charge_at <= now` and the opening job not run -> the same 409, nothing written, and the installment then opens at the old amount; the dialog shows the rule and the start date before confirming; old receipt keeps the old amount (integration) |
| AC-12.32 to AC-12.34 | withdraw; customer and staff scheduled end with their `end_reason` and no new installment; immediate end with the installment closed, no refund (integration) |
| AC-12.35 | revocation leaves one `REQUESTED` refund for the full installment; settled as `TOTAL` it releases the period; outside the window -> `REVOCATION_WINDOW_CLOSED` (integration, API) |
| AC-12.36 | receipt with lines, amount and method (unit, integration) |
| AC-12.37, AC-12.38 | register without `BILLING_MANAGE_AGREEMENTS` -> 403, preview included; one cycle -> one `GRACE_STARTED` and one `RECOVERED` on the payer, none on children (API, integration) |
| AC-12.39, AC-12.40 | "Payments" block registers the first installment in place; absent for CARD (admin) |
| AC-12.41, AC-12.42 | replace CARD -> MANUAL and back, never two live payers; method change on `ACTIVE` -> 409 (integration, API) |
| AC-12.43 to AC-12.46, AC-12.49 | `manualAgreementCalendar`: entry days 1, 6, 14, 15, 20 and 31, monthly and annual, year wrap, the millisecond around midnight, under `TZ=UTC` and `TZ=America/Argentina/Buenos_Aires` (unit) |
| AC-12.47, AC-12.48 | registered at the end of the 10th -> on time; unregistered on the 11th -> `SUSPENDED` by the next run; transfer of the 10th registered on the 12th -> late (integration, test clock) |
| AC-12.50 to AC-12.52 | first installment re-dated to the registration instant in the same transaction; late payment re-dated, next installment by the entry rule; `service_ends_at` = the calendar's `next_charge_at` (unit, integration) |
| AC-12.53 | one pending item while the installment is open, none after, never also counted as overdue (integration, web) |
| AC-12.54 | text shown on page, card and email as plain text; empty -> default copy; read or write without `BILLING_MANAGE_AGREEMENTS` -> 403; 2001 characters -> 400; markup shown literally (API, web, email template render) |
| AC-13.1 to AC-13.3 | first card charge and first registered manual payment move the referral to `QUALIFYING` with only one column set; a Partner manual payment changes no referral (integration) |
| AC-13.4 to AC-13.7 | second payment or hold -> `QUALIFIED`; refund before the hold -> `VOIDED`, `REQUESTED` voids nothing; a failing referral port does not stop the payment and the sweep repairs it; prior payer -> `PRIOR_SUBSCRIBER` (unit, integration) |
| AC-13.8 | no promotion on an agreement; `referee-discount` not eligible with a live or past paid one (integration, API) |
| AC-13.9 to AC-13.12 | agreement-only referrer: history and banked months, no code or link, an old code attributes nobody, no courtesy applied; an ordinary subscription or trial restores all of it (integration, API, web) |
| AC-14.1 to AC-14.3, AC-14.5 to AC-14.8 | folding equals holding the plan and the add-on, per catalog add-on; unlimited, missing base, overflow -> 422; each `details.why`; `GET` then `POST` of the own values without `alsoFromComplement` stores identical rows (with the flag -> 400); a dropped complement subtracts its additive limits, keeps entitlements, unlimited and `MAX` limits, and the editor warns; live agreements keep their version (unit, integration, API) |
| AC-14.4 | featured on every listing of the vertical through activation, suspension and return (integration) |
| AC-14.9, AC-14.10 | names and quantities on card, link page and emails; unchanged after the add-on is retired or renamed (web, email template render, integration) |
| AC-14.11 to AC-14.13 | items stored in order and shown; 21 items, an empty one or 301 characters -> 400; extras 074 refuses UPDATE and DELETE; a decrease copies them (API, integration, web) |
| AC-15.1 to AC-15.5 | full CARD and full MANUAL life through the relay with the exact event list, zero child events, null vertical and plan, `sequence` on the payer, refund and chargeback events (integration, unit) |
| AC-15.6 to AC-15.8 | one `agreement.version_changed` per effective decrease; private versions emit no `catalog.changed`; the envelope refuses a null vertical outside `ACUERDO` (unit, integration) |
| AC-15.9, AC-15.10 | backfill adds zero events after a live run; closing the account overwrites trade name and items (integration) |
| AC-15.11 | operational gate, no automated test: production section of the smoke checklist |
| AC-16.1 to AC-16.3, AC-16.5 | real services on the test clock, counting outbox rows, monthly and annual; the never-per-child case uses one agreement with the five verticals (integration) |
| AC-16.4, AC-16.7 | the whole March to April sequence in order, and the same month paid on the 2nd (integration) |
| AC-16.6, AC-16.8 | second and interrupted runs add no row; a deadline version without PLAZO:20 -> no reminder and no failure (integration) |
| AC-17.1, AC-17.2, AC-17.7, AC-17.11 | launch by data-migration and by publication over live children on old and current versions; failed publication rolls back; second run changes nothing (integration) |
| AC-17.3, AC-17.4 | excluded with a reason, without one -> 400; guard self-tests with a good, a silent and an excluded migration (API, guard) |
| AC-17.5, AC-17.6 | the rule table, own values and complements (unit, integration) |
| AC-17.8 | each refused statement on PRIVATE and PUBLIC versions, with and without the signal, and the metered to unlimited pair (integration) |
| AC-17.9, AC-17.10 | one mail per agreement and launch, by payer status; no catalog key in es, en or pt; every catalog key has a label (integration, unit, email template render) |
| AC-17.12 | launch against private version publish, and against private plan creation: no `40P01`, the addition is present in both orders (integration) |
| AC-18.1 to AC-18.3 | account and agreement in one transaction; rollback after the account insert; preview creates nothing; letter case; two offers for one new email (integration, API) |
| AC-18.4, AC-18.5 | CARD by link and MANUAL registration with an unclaimed customer; one claim mail, sent by the sweep if the process stopped (integration) |
| AC-18.6, AC-18.7 | test clock at day 61 and `rejectClaim`, per agreement status, and an offer against a removal; sign-up by password and Google (integration) |
| AC-18.8 | current offer suppresses every trial promise; claim explains pending proposal. Replacement preserves agreement wait; activation resumes only covered drafts; other drafts and all drafts after actual closure require explicit Publish on every later sign-in (integration, web) |
| AC-18.9, AC-18.10 | banned and system accounts -> 422; mails with and without the My account button (API, email template render) |

**Smoke**: staging, once the umbrella is promoted (MP sandbox: offer, once to an email without an
account that later claims it, authorize from My account and from link, first charge,
price decrease, cancel, end and re-offer; MANUAL: offer, link, register the first payment, decrease,
end, with the opening and the suspension forced by moving the dates in the data and running the two
jobs by hand; a public launch that reaches a private plan and its email; and the agreement
arrives in the staging CRM as one file with its lines, first payment and one decrease, no delivery
`failed`) and production (after the release gate of D41: one
low-amount CARD agreement end to end, then cancel; the CRM shows it complete), recorded in `docs/billing/smoke-checklist.md`; labels
`status-needs-smoke-staging` and `status-needs-smoke-prod`. Seeing the real calendar in production (an
installment opening on a 1st, a suspension on an 11th) is a follow-up and does not block closing.

## Resolved product decisions (round 2)

**DECISION A8-EXPIRY — RESOLVED:** the offer expires using `linkExpiryDays` (default 14 days).
The clock runs only without activation blockers; every blocked-to-ready transition starts a
full window. Live pending checkout/installment windows defer expiry until after S3. A lapsed
installment alone does not close the offer. A8.4 changes the existing Spanish admin setting
label; reference translations are supplied above without creating admin namespaces in en/pt.

**DECISION A8-PANEL — RESOLVED:** reuse HOS-3765/HOS-3770/HOS-3767/HOS-3768 respectively for
A8.17–A8.20. Their `reuse` field is an import instruction: update the existing issue, never
create a duplicate. Existing panel prerequisites still apply; the coordinator owns issue updates.

Earlier resolved decisions: P4 became D17, P5 and P11 became D18, and P6 to P10 became D19 to D23 (all approved by
the owner on 2026-11-15, see "Binding owner decisions"). The D20 extension to GLOBAL-scope
add-ons was approved on 2026-11-15 and is now in the D20 row.

## Internal Review Notes

The dated passes below are historical review records, not competing current rules. Where
they describe V1-a offer refusals, immediate MANUAL issuance or claim trial promises, the
current D50–D55 decisions, ACs and round-2 operational policy above supersede those observations.

### V1 trim

The owner cut HOS-2211 to a V1 on 2026-11-15. The full design (six review passes, D3, D4,
D7, D11, D12, D13) is preserved in `docs/full-design-pre-v1.md`, and its V2 is Linear
HOS-2226. Removed, and why:

- **Succession at authorization** (D3): `admitAgreementPredecessor`, S17/S18/S19 with
  AGREEMENT successors, the payer-link resolution in S17, the S18 billing-option bypass, the
  `succeeded_by_id` release, retentions and the chargeback successor-cutter rule. Three
  blockers of review rounds 2 and 3 lived here. V1 forbids predecessors (V1-a, enforced by
  INV:8 and a CHECK), so none of it is reachable.
- **Compensation** (D4, D7, D11): `agreement_compensation`, `applyAgreementCompensation`, its
  sweep, promo `origin`, courtesy N months, addon cancellation, the annual block. Staff
  compensates by hand with existing tools.
- **Re-authorization and D12/D13**: `REAUTHORIZATION`, `closeSupersededPayer`, grace on a
  first decline. Replaced by end-and-recreate (D14) and the plain S16 path (V1-c).
- **Courtesy on the payer**: no payer pause in V1, so the courtesy vertical rework, S17
  `paused` acceptance and pause rows disappear.

Kept and fixed from the third review: the activation funnel over three sites, S7's
`CANCEL_SCHEDULED` target, the S11 facts branch, the S12 payer branch, the no-op/abort rule
over a renumbered S42-S51 table.

### Pass 1 (trimmed text): completeness and junior readability

- Every US has Given/When/Then ACs with explicit codes; every AC is in the test map; ACs are
  numbered in order with no gaps.
- Glossary terms (payer, child, blocking subscription) are used consistently; "predecessor"
  and "compensation" no longer appear as V1 concepts.
- Each removed item has one line in "Deferred to V2".

### Pass 2 (trimmed text): technical coherence with the code (96756adfc4)

- V1-a is DB-backed: children have `succeeds_id` NULL and occupy
  `uq_subscription_commitment_origin` (`subscription.dbschema.ts:183-187`), which forbids a
  second live origin PRINCIPAL in `(user, vertical)`.
- Activation sites verified: `activatePendingRow` (`expire-authorization-windows.service.ts:74-88`)
  is called at `:123` (credited-pending) and `:275` (S3 active read).
- `readS11ServiceEndFacts` throws without anchors (`s11-service-end.ts:113-119`); callers
  verified at `cancel-active-subscription.service.ts:232`,
  `cancel-paused-subscription-support.ts:239`, `cancellation-preview.ts:100`,
  `cancellation-crossing-charge.ts:141`.
- `service-end-s12.ts:144` (class gate), `:188` (`expectedClass: 'PRINCIPAL'`), `:189-191`
  (NULL vertical throw) verified.
- S7 destination `CANCEL_SCHEDULED` on a `cancelled` read (`reactivate-suspended.service.ts:210-218`)
  and its `service_ends_at` block (`:296-327`) verified.
- `decline-first-charge.service.ts:100` admits ACTIVE rows, so S44 must start from
  `PENDING_AUTHORIZATION` and `ACTIVE`; `CHARGE_DECLINED` on an activated payer ends the
  agreement (new end reason).
- The payer is never `PAUSED` in V1: no courtesy (refused), no customer pause (refused),
  provider pause arrears maps to `SUSPENDED` (`provider-pause-arrears.ts:47,97`).

### Pass 3 (trimmed text): external API accuracy (`fake-lists.json`)

- No future `start_date` (M9, EX-38, G11). Duplicate creation on equal requests (M3): one
  payer per version and reuse of the checkout URL. Approval links never expire (M11): our
  window and link expiry. Amount change sends no notice (M5): our email and the
  expected-amount check; a paused authorization refuses changes (RP6), which is why a
  decrease needs the payer `ACTIVE`. Amount bounds (RP3) mirrored by the DB CHECK and the
  constants. The cycle of a live preapproval cannot change (EX-4): a cycle change is a new
  agreement (D14).
- No unmeasured provider behaviour remains in V1 (the annual pause question left with D11).

### Pass 4 (trimmed text): AC testability

- Each AC names an observable outcome (rows, statuses, HTTP code + reason, rendered text,
  provider call on the fake). AC-1.7 and AC-3.7 assert the exact `details.blocking` list.
  Guard ACs (AC-2.2, AC-6.5) carry mutation fixtures.

### V1 review 1 (2026-11-15)

A fresh review of the V1 text found 4 blockers, 6 majors and 7 minors, all verified at
96756adfc4 before applying. The owner approved P1 as D14 in the same round.

- **Blockers.**
  1. Withdraw/replace with a pending payer and an open checkout: the act now cancels the
     preapproval first (S40 payer variant, S43) or answers 503; the closed-version guard in
     `activateAgreementPayer` makes a paid closed version terminal instead of looping across
     `expire-authorization-windows.service.ts:115-123,273-280` and
     `process-provider-notice.service.ts:345-351` (AC-5.5, AC-8.6).
  2. AG2 versus `uq_agreement_one_active_per_customer` with disjoint verticals: authorize
     refuses while any other agreement is not `ENDED` (AC-3.9).
  3. The amount retry (`amount-comparison.ts:57-77`) would revert an `APPLYING` decrease:
     expected amount follows the `APPLYING` version, and `recordAmountMutationDecided`
     (`amount-mutation-decision.ts:42`) gains `'S53'`.
  4. `cancelComplementsByS11Rule` throws for `ACUERDO` (`complement-s11-rule.ts:119-128`) and
     would roll back the customer cancel: skipped for `ACUERDO` at
     `cancel-active-subscription.service.ts:253` and `reactivate-suspended.service.ts:338-346`.
     `mirror-our-cancellation-on-active.ts:160` already gates on `PRINCIPAL`; the preview only
     calls `selectComplementTargets` with a vertical (`cancellation-preview.ts:178`).
- **Majors.**
  5. End mode x payer state matrix and the new S52 (immediate end, no refund) instead of S36
     (refund semantics, principal-only, no `SUSPENDED` origin).
  6. `findDeclinedWithProviderLinks` excludes AGREEMENT so S1 is not blocked forever
     (AC-6.10).
  7. Selector inventory completed (about 30 sites) with a closed decision list, and
     `check-payment-method-branches` extended to the Drizzle `eq/ne` forms.
  8. Pending cancel: payer variant plus a child refusal.
  9. Add-on orphanhood: declared unreachable by construction (purchase refusal + COMPLEMENTO
     blocker), with a consistency assertion; A5 per child is not added.
  10. `CREATION_NOT_APPLIED`: re-mint on the same payer after cancelling the divergent
      preapproval.
- **Minors.**
  11. S49 leaves `ACTIVE` only; customer cancel from grace or suspension is direct (S50).
  12. Account closure edge case corrected (action 24 is refused while `canCharge`).
  13. `VERTICAL_IN_AGREEMENT` runs before `closeDeclinedAttempts` and before
      `COMMITMENT_TAKEN`.
  14. S44 coverage loss only from `ACTIVE`.
  15. `authorizePendingSubscription` gains a `returnUrlBuilder`.
  16. Citations fixed: `subscription.model.ts:350-360` (S3) versus `:415-430` (S39/S40);
      `hasOtherLivePrincipal` already returns false on NULL vertical (`:148`);
      `reconciliation-zero-call.model.ts:183` unreachable (`isNotNull` at `:128`).
  17. Version write order (old row first, uniques not deferrable) and `onMismatch: MARK`
      for provider-driven writers.

### V1 review 2 (2026-11-15)

A second fresh review found no blocker, 6 majors and 5 minors, all verified at 96756adfc4.
The owner approved P2 and P3 as D15 and D16 in the same round.

- **Majors.**
  1. `CREATION_NOT_APPLIED` cannot re-mint on the same row: `uq_provider_link_subscription`
     (`provider-link.dbschema.ts:25`) is 1:1 with no close column, and S1 abandons the row
     (`start-subscription.service.ts:372`). Now an S39 payer variant: abandon payer and
     children and insert new ones in one transaction; the link resolves to the live payer of
     its version.
  2. D14 contradicted AC-1.7 with overlapping verticals: `findAgreementBlockers` takes
     `at: 'OFFER'` and skips the customer's own `CANCEL_SCHEDULED` agreement's children.
  3. `readArrearsSuspensionNoticeContent` throws on a NULL vertical
     (`arrears-suspension-notice.ts:138-139`) before the S6 and chargeback writes
     (`suspend-for-arrears.service.ts:196`, `suspend-for-chargeback.service.ts:146`): named as
     a gate with per-line content; Phase 2 exit criterion extended.
  4. The S40 payer variant now follows S40's real order (read, `active` -> 409, write plus
     decision, then cancel, retries by the sweep and H-7); the "cancel first or 503" wording is
     gone, and the AC-5.5 guard has the same structure. S52 follows it too and joins
     `SALVEDAD_4_TRANSITIONS`.
  5. Expected amount split by purpose: AUTHORIZATION uses APPLYING-else-ACTIVE; PERIOD uses
     the version effective at `chargeCreatedAt`, `NOT_COMPARABLE` during `APPLYING`.
  6. The propagation never aborts; staff acts that call the provider pre-check the children
     before the call; customer S11 and direct cancel always proceed and MARK.
- **Minors.**
  7. `end_reason` derivation table.
  8. Creations sweep: reason, return URL builder and a closed-version skip from the terms
     resolver (`creations-sweep.service.ts:238-250`).
  9. The link is consumed at authorize; AC-5.1 no longer says activation.
  10. NULL-vertical payloads named: `signup-incomplete-notice.ts:65`, `AUTHORIZATION_EXPIRED`,
      `ATTEMPT_CANCELLED`, `ATTEMPT_REPLACED`.
  11. Notice path: a `terminal` result sets `resolved = true` and breaks
      (`process-provider-notice.service.ts:351`).
  12. `tourist-vip-inheritance.ts:89` re-checked: the cited file is
      `apps/api/src/routes/billing-subscription/tourist-vip-inheritance.ts`, where line 89 is
      `eq(subscriptions.class, 'PRINCIPAL')`; the blank line is in the shorter same-named file
      under `packages/verticals`. The citation now quotes the line and names the other file.
  Also: Phase 2 listed S8 (the customer pause, refused by D15); removed.

### V1 review 3 (2026-11-15)

A third fresh review found no blocker and 10 items, all verified at the worktree checkout
(`322baf2214`) before applying. The owner
resolved P6 to P10 in the same round as D19 to D23 (P10 with the non-default option).

1. Withdraw/replace while the payer creation is in flight: an open, uncompleted
   `PREAPPROVAL_CREATE` key -> 409 `PREVIOUS_ATTEMPT_IN_PROGRESS`; no `provider_link` and no
   key -> abandon with no provider call (AC-8.6; cf. `cancel-pending-attempt.service.ts:48-50`,
   which refuses both cases).
2. Creations sweep: an `ACUERDO` row always uses the signed-link return URL builder; no
   `created_via` column.
3. Stuck `APPLYING`: the consistency check promotes AV4 on a matching fresh read after
   `applyingStaleHours` (default 24) or opens `AGREEMENT_VERSION_APPLYING_STALE` (AC-8.9).
4. Explicit `AGREEMENT_ADDONS_NOT_AVAILABLE` in `resolvePurchaseTitle`
   (`purchase-addon-eligibility.ts:135`); USER scope skips agreement verticals (AC-7.7); why:
   `creditedPaymentsFromLedger` cannot follow a child to its payer.
5. USER/GLOBAL add-ons excluded from the consistency predicate and from the per-line
   suspension notice add-on list (`arrears-suspension-notice.ts:156-169`).
6. `findCancellationDecision` (`reconciliation-inventory.model.ts:264-286`) returns
   `actorType`; a staff S11 through ACC_8 derives `STAFF_CANCELLED`.
7. `S52: 'DIRECT_CANCELLATION'` in `BEFORE_CANCEL_KIND_BY_TRANSITION`
   (`our-cancellation-retry.ts:44-76`); `reconciliation-exit-game.test.ts:195` 15 -> 16.
8. AC-8.6: any read other than `pending`/`cancelled` -> 409 `AGREEMENT_PAYER_AUTHORIZING`.
9. `VERSION_APPLYING` and `NO_VERSION` added to the `NOT_COMPARABLE` reasons
   (`expected-amount.ts:30`), plus `AGREEMENT_VERSION` as a `COMPARABLE` source.
10. AC-6.10 moved after AC-6.9 (and the test map reordered, AC-3.7 before AC-3.9); AC-1.4
    rewritten with concrete rows, ids and the concurrent case.

Owner decisions applied: D19 (AC-7.4, admin hides courtesy), D20 (AC-7.3, AC-7.7, AC-7.8,
`addon-sources.ts:100-105`), D21 (`agreement.trade_name`, AC-4.2, AC-4.10, `POST /resolve`
shape), D22 (`agreement-link-used` moved from authorize to activation, AC-4.8), D23
("Analytics (D23)", US-11).

### Final review (2026-11-15)

A final review found one blocker, two majors and three minors, all verified against the code
at the worktree checkout before applying.

- **B1. Withdraw/replace branches (AC-8.6, "Version changes and ending", AC-8.6 test row).**
  V1 review 3 item 1 assumed a rejected creation frees its key. It does not:
  `start-subscription.service.ts:248-262` -> `recordCreationRejected`
  (`subscription.model.ts:191-206`) completes the key with `REJECTED_BY_PROVIDER` or
  `THROTTLED_BY_PROVIDER`, `resolve-live-commitment.ts:193-204` reads it as `RECREATE`, and the
  payer row and key are inserted together, so "no link and no key" was unreachable. The
  branches now read the LATEST key (several can exist, `mintKeyAfterRejectedCreation`,
  `subscription.model.ts:209`): open -> 409 `PREVIOUS_ATTEMPT_IN_PROGRESS`; no link and a
  rejected/throttled result (`RejectedCreationResultSchema`/`ThrottledCreationResultSchema`,
  `resolve-live-commitment.ts:27-36`, module-private today) -> abandon with no provider call;
  link present -> S40 order with a fresh read; anything else without a link -> 409
  `PREVIOUS_ATTEMPT_IN_PROGRESS`.
- **M1. API analytics sink ("Analytics (D23)", Phase 2 item 7, AC-11.1, test row).**
  `analytics-facts.ts:262-264` drops every non-`PRINCIPAL` fact and `toEvent` (`:73-81`)
  always writes the `vertical` key; the sink is now a touched file (admit `ACUERDO`, omit
  `vertical`), and AC-11.1's test goes through `createAnalyticsFactSink` with a capture spy
  asserting `!('vertical' in properties)`.
- **M2. Cancellation `path` ("Analytics (D23)", AC-11.1, AC-11.3, test row).** The enum is
  closed (`billing-fact-sink.ts:101-107`, `catalog-billing.ts:125-132`); `AGREEMENT_ENDED` is
  added to both for S52 and its children. "S16 after activation" was removed (it is a
  `CHARGE_DECLINED` transition, reported by `CHARGE_REJECTED`), and "provider mirrors" was
  removed (no emitter exists on that path; V1 emits nothing new there). No frozen count over
  the enum exists (`billing-catalog.test.ts:144-158` tests single values).
- **Minor 1.** The wizard's trade name starts empty and is required; it is never prefilled
  from `display_name` (D21, token-reachable page).
- **Minor 2.** AC-7.7 and the `resolvePurchaseTitle` note: `AGREEMENT_ADDONS_NOT_AVAILABLE`
  when no non-agreement vertical has a title and at least one vertical was skipped for an
  agreement child; `NO_VALID_TITLE` otherwise.
- **Minor 3.** AC-4.8 sends `agreement-link-used` only when the activated payer is the link's
  `consumed_subscription_id`; a replacement payer (AC-4.5) or one authorized later from My
  account does not trigger it (AC, activation flow, notifications, test row).
- Added a counting note under "Analytics (D23)": per-vertical counts include children and an
  all-class count gives N+1 per agreement.

### Full review (2026-11-15, clean context)

A clean-context review of the whole spec found one blocker, seven majors and nine minors.
Every file:line added below was re-read in this worktree; no "Binding owner decisions" row
changed. Applied:

- **B1. Double press refused by its own children.** The blocking set counted the version's
  own `PENDING_AUTHORIZATION` children, so a second press answered 409 before the reuse step,
  making AC-3.3, AC-4.5, the re-mint and the `CREATION_NOT_APPLIED` replacement unreachable.
  `findAgreementBlockers({ at: 'AUTHORIZE' })` now skips children of a live payer of the same
  version (Glossary, authorization flow step 3, new AC-3.10, risk row, test row).
- **M1. Consumed link survived a regenerate.** `issue` revokes every non-revoked link,
  consumed included; `resolve` checks revocation first; cause `REVOKED` added for
  `STAFF_REVOKED`; LINK reuse consumes an open link (AC-4.11, `signed_action_link` notes,
  signed link mechanism).
- **M2. "Consistency check" had no runner.** Defined as the cron job
  `billing-agreement-consistency-check` (hourly at minute 38, exclusive, `withCronLock`,
  manifest entry, stagger guard, CLAUDE.md Crons), new AC-6.11, rule 7 rewritten ("retry" =
  next run), Phase 2, guards.
- **M3. Mark reasons in the wrong language and outside the catalog.** The catalog is closed
  and Spanish (MOT:1-24); the three English names became MOT:25-27 in Spanish and the add-on
  drift became MOT:28, with the full recount list and migration 0225 regenerating the CHECK
  (new subsection, AC-5.5, AC-6.8, AC-8.9, propagation rule 1, spec-consolidada amendments,
  performance, test row). A guarded UPDATE that matches no row is MARKED, never thrown (rule 1,
  risk row, unit tests).
- **M4. `/agreements/mine` and `/resolve` had no schema.** `AgreementsMineResponseSchema` and
  `AgreementLinkResolveResponseSchema` written as closed Zod (API Design, AC-3.11, AC-4.12);
  the D14 pair (old ACTIVE + CANCEL_SCHEDULED, new OFFERED disabled) is explicit.
- **M5. Return URL was Spanish and session-only.** One destination `/{lang}/acuerdo/resultado/`
  without query for SESSION, LINK and the creations sweep through `buildAgreementReturnUrl`;
  locale sources fixed (AC-3.13, AC-4.1, authorization step 7, `signed_action_link.locale`).
- **M6. Payer analytics silently missing.** Every payer emitter skips a NULL vertical today;
  the `ACUERDO` branch is listed per emitter (grace, suspended, recovered, cancel scheduled),
  children emit only activation (single origin), cancel scheduled and cancelled (AC-11.1,
  AC-11.2, AC-11.5, "Analytics (D23)").
- **M7. `paymentMethod` audit counted a different search.** Replaced by a full 207-line
  production inventory (55 unrelated, 152 subscription: 24 branch, 2 exclude, 126
  unaffected) with the command and counts; `read-own-manual-installments.ts:62` fixed;
  `send-renewal-notices.service.ts:97` added to the guard's Drizzle forms; duplicated-enum
  bullet corrected (`subscription-self-cancel.schema.ts:36` gains `AGREEMENT`, preview
  `vertical` nullable for the payer).
- **Minors 1-9.** Private plan fields subsection with fixed defaults, closed schema and slug
  409 (AC-2.7 to AC-2.9); cycle constants `AGREEMENT_CYCLE_MIN_DAYS` with a DB CHECK
  (AC-1.8, `ck_agreement_version_grace_below_cycle`); 422 refusals at authorize (AC-3.12);
  `declaredPayerEmailMasked` in both authorize responses (AC-4.5); resolve states with
  `blockedReason` (AC-4.12); concrete rate limits on the existing middlewares (AC-4.13);
  `AGREEMENT_VERSION_NO_CHANGE` and the decrease-with-grace rule (AC-8.10, version changes);
  PERIOD `effective_from` for an INITIAL version (AC-8.11); "Copy payment link" locale select
  and My account card states (UX).

### Not verified

- `packages/analytics/test/umami-limits.test.ts` does not exist at this checkout (HOS-2119):
  its supported-type list and the 500-character Umami value limit are taken from the
  HOS-2119 owner's statement, not read from code.
- Whether each listed emitter's reading already carries `paymentMethod` was not checked per
  site (only `buildSuspendedFact`, which takes the full `SelectSubscription`); the
  implementer adds it where missing ("Analytics (D23)").
- Which path hangs a charge the provider credits AFTER the MOT:26 abandon on that same mark
  (the mark is opened at the abandon; a later credit reaches the closed payer through the
  credit path) was not traced end to end; the implementer verifies it in the AC-5.5 test.
- Whether a provider authorization read returns the next charge date (used for
  `fromChargeAt` in `agreement-price-decreased`) was not checked in the adapter; the template
  falls back to `subscription.next_charge_at` and then to an undated "from your next charge".
- Which `PaymentProviderError` variants count as a "definitive refusal" of `changeAmount`
  (AC-8.13) versus an unknown outcome (AC-8.14) was not mapped against the adapter's error
  classes; the rule is "timeout, network and 5xx are unknown, everything else is a refusal",
  and the implementer pins it to the adapter's actual error kinds.
- Whether S6 (arrears suspension from grace) and S7 to `ACTIVE` clear `grace_started_at` /
  `grace_ends_at` and `service_ends_at` was not traced; `mapPayerStatus` therefore compares
  those columns only where the table says so.
- The admin list envelope of `createAdminListRoute` was not read; `pagination:
  PaginationMetadataSchema` is a placeholder that yields to the route factory's envelope.

### Open questions for the owner

None. Every product question is resolved (D17 to D23).

### D23 revised (2026-11-15)

The owner revised D23: only the payer emits billing facts (class `ACUERDO`, `vertical`
omitted, plus `agreement_verticals` and `line_count`); children emit none. Applied: D23 row,
Glossary "Child", US-11 (AC-11.1, AC-11.2, AC-11.3, AC-11.5 rewritten, new AC-11.6),
activation funnel, `billing-fact-sink.ts` and catalog bullets, "Analytics (D23)" rewritten
(explicit `isAgreementChild` skip per named emitter plus a static guard; per-event
`.superRefine` instead of a discriminated union, with the HOS-2119 walker's forbidden Zod
types; `billing_option_id`/`plan_version_id` optional only for the payer; `AGREEMENT_ENDED`
payer-only; counting note replaced by "no double counting by construction"), Phase 2 item
7, test rows. Removed from "Not verified": the child `amountMinor: 0` activation and the
narrowed reading of "children emit their lifecycle" (both resolved by the revision). Earlier
review entries that describe child lifecycle facts or N+1 counting are superseded by this
entry.

### Second full review (2026-11-15, clean context)

A second clean-context review (at `437954eb56`) found no blocker, six majors and twelve minors.
Every file:line added below was re-read in this worktree. No "Binding owner decisions" row
changed except D20, amended after the owner approved the GLOBAL-scope extension (2026-11-15).
Entries of earlier reviews that say otherwise (for example "`declaredPayerEmailMasked` in both
authorize responses", the 409 `AGREEMENT_CHILD_STATE_MISMATCH`, AG4 withdrawing `OFFERED`
versions) are superseded by this one.

- **M1. A consumed link kept resolving after activation.** Rule (4) matched any live payer
  through `uq_subscription_live_payer_per_version`, which includes `ACTIVE`
  (`subscription.dbschema.ts:44-51`), and activation did not revoke consumed links. Now a
  nine-row total precedence (AC-4.14) applied by resolve and public authorize; activation
  revokes consumed links with the new `revoke_reason = 'ACTIVATED'` (cause `USED`) and open
  links with `VERSION_CLOSED` (AC-4.15, AC-4.7, AC-5.1, activation flow, `signed_action_link`
  notes); AC-4.12 picks its `state` from the same order.
- **M2. Stuck `APPLYING` had no exit.** New `POST .../versions/:versionId/abandon` (fresh read
  first: new amount -> promote and 409 `AGREEMENT_VERSION_ALREADY_APPLIED`; old amount -> AV7
  `FAILED` with a recorded decision; third amount -> 409; read failure -> 503, AC-8.12);
  expected amount after `FAILED` defined for both purposes and the amount retry no longer sends
  for a `FAILED` `S53` version (`amount-comparison.ts:53-76`); provider refusal at publish ->
  422 `AGREEMENT_PROVIDER_REJECTED_AMOUNT` (AC-8.13); minor 6: an uncertain decrease is exactly
  202 `{ applied: false, status: 'APPLYING' }`, never 503 (AC-8.14, API table, version changes).
- **M3. Drift had no repair.** New realign act `POST .../realign-children` (AC-6.12) and a full
  `mapPayerStatus` table; S52, S36, withdraw and replace FORCE drifted live children to
  `CANCELLED` and open-and-lift MOT:25 through S15 (`liftReconciliationMark`, which takes a
  `tx`, `lift-reconciliation-mark.service.ts:27`) instead of refusing (AC-6.13, AC-6.8, rule 1,
  S52 row, writer table, API table). `AGREEMENT_CHILD_STATE_MISMATCH` retired.
- **M4. Replace skipped the offer validations.** One shared `validateAgreementTerms` for
  `POST /`, `/preview` and the replace, with every code listed and the replaced version's own
  pending children excluded (AC-8.15, AC-8.4, version changes, API row).
- **M5. Add-on blocking used `subscription.vertical`.** Every `COMPLEMENTO` carries the title's
  vertical, even for USER scope (`purchase-addon-complement.ts:41`). Blocking is now by
  `addon_version.scope_type` (`addon-catalog.dbschema.ts:27,71`) through
  `addon_instance.addon_version_id` / `target_id` / `complement_subscription_id`
  (`addon-product.dbschema.ts:98,106,114`): `VERTICAL_SUBSCRIPTION`/`LISTING` on a line
  vertical block, `USER`/`GLOBAL` never (AC-1.7, Glossary, test row).
- **M6. The public page leaked the masked email.** `declaredPayerEmailMasked` removed from the
  public authorize response (only protected keeps it); AC-4.5, UX, API, reuse note.
- **Minors.** (1) Phases: S52 moved from the Phase 2 exit criterion to a new Phase 4 one; the
  job's stale-`APPLYING` check (c) moved to Phase 4 (schedule fixed from Phase 2). (2) AG4,
  AV6, AC-6.9, edge case and test row: only `APPLYING -> FAILED`. (3) Guard allowlist: six
  entries, incl. `afterAgreementActivated` and the S52 fact. (4) Staff revoke covers consumed
  links (AC-4.16). (5) `returnUrl` removed from `authorizeAgreement`. (7) Rate-limit order IP ->
  body validation -> token (`rate-limit.ts:1043`, `initiate.ts:289-290`). (8) Own-subscriptions
  list excludes payer and children, schema unchanged (AC-3.14; audit row B -> U, counts 23 B /
  127 U). (9) Trade name moved to "Choices made"; D20 GLOBAL approved and in the row; no pending
  owner item. (10) `TRANSITIONS` at `amount-mutation-decision.ts:17` gains `S53` too. (11)
  AC-11.1 names the `CANCEL_SCHEDULED` emitters (S11 only; S7 emits `RECOVERED`; the S49
  mirror emits nothing; verified by grep over `emitBillingFact(` call sites). (12) Admin
  response schemas, preview `problems`, i18n key table, email recipient/locale/dedupe,
  `fromChargeAt`, staff S11/direct cancel via ACC_8 (AC-7.9, end-reason rows), S11 with no
  credited period (`basis: 'NOW'`), and one pricing-situation shape `{ situation:
  'AGREEMENT', agreementId }`.

#### Choices made

1. **Trade name origin (technical, not an owner item).** `agreement.trade_name`, staff-entered,
   required, starts empty, never prefilled from `users.display_name` (no `users` column holds a
   trade name, `user.dbschema.ts:90`); reused as the agreement name of D22.
2. **`ACTIVATED` as a new `revoke_reason`** (mapping to cause `USED`) rather than reusing
   `VERSION_CLOSED`, so a consumed link and an open link of an activated version keep the two
   answers AC-4.7 already promised.
3. **Precedence puts `BLOCKED` before `CHECKOUT_PENDING`**, matching authorize's own order
   (steps 2-3 before the step 4 reuse), so resolve never offers a checkout authorize would
   refuse.
4. **Abandon with a new-amount read promotes and answers 409**, as requested; a third amount is
   its own 409 `AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED` (nothing written) rather than 503, because
   the read succeeded and the answer is known to be wrong.
5. **Provider refusal at publish = 422 `AGREEMENT_PROVIDER_REJECTED_AMOUNT`** with the version
   kept as `FAILED` (`details.versionId`), never a 5xx (error contract: a 4xx is never
   `INTERNAL_ERROR`). Uncertain decrease = 202 (not 201) because nothing is applied yet.
6. **The `FAILED` interval stays `NOT_COMPARABLE`**: charges created while the version was
   `APPLYING` may carry either amount; only charges after `closed_at` compare against the
   `ACTIVE` version.
7. **The 409 `AGREEMENT_CHILD_STATE_MISMATCH` is retired for withdraw/replace too.** Those acts
   end a pending payer; keeping a drifted child alive by refusing would leave it occupying
   INV:8 and block every later offer, and the realign act already covers non-terminal drift. A
   live drifted child is forced to `CANCELLED` (not `ABANDONED`, which only follows
   `PENDING_AUTHORIZATION`).
8. **Forced children leave an audit trail** by opening (or accumulating) MOT:25 and lifting it
   in the same transaction with the actor as `liftedBy`, rather than writing silently.
9. **`mapPayerStatus` compares `service_ends_at` only for `CANCEL_SCHEDULED` and the grace pair
   only for `GRACE_PERIOD`**, because the clearing of those columns by other transitions was not
   traced (see "Not verified").
10. **Own-subscriptions keeps its INNER join and adds `ne(paymentMethod, 'AGREEMENT')`**; the
    schema stays `CARD | MANUAL` and neither agreement row appears in the generic list.
11. **Replace uses `findAgreementBlockers({ at: 'OFFER', replacingVersionId })`**: without the
    exclusion the replaced offer's own pending children would block the replacement.
12. **Admin i18n keys move to `admin-billing.*`** (AC-1.3 key renamed), web keys stay
    `billing.*`, matching the existing `admin-billing.json` / `billing.json` namespaces.
13. **Email locale is the account locale, never the link's**, since the recipient is always the
    account owner.
14. **(Revised by the fourth review.)** `exclusive: true` without a detected provider call fails
    the stagger guard (`mp-cron-stagger.ts:27-28`), so the Phase 2 job is registered at minute
    38 WITHOUT `exclusive`, minute 38 is held by a placeholder `PENDING_MP_CRON_SCHEDULES` entry
    (a placeholder name, because a pending entry named like a registered job is dropped,
    `mp-cron-stagger.ts:32`), and Phase 4 adds check (c), `exclusive: true` and removes the
    placeholder; the manifest schedule never moves.

### Third full review (2026-11-16, clean context)

A third clean-context review (at `f7177f5e8c`) found no blocker, five majors and eleven minors.
Every file:line added below was re-read in this worktree. No "Binding owner decisions" row
changed. Earlier entries that say otherwise (for example "`consumed_subscription_id` records
the first payer only", "a replacement payer never triggers `agreement-link-used`", the realign
payer "of the `ACTIVE` or `OFFERED` version", the cron listed among the CI guards, "refund
actions") are superseded by this one.

- **M1. Create request incomplete.** `AgreementCreateRequestSchema` (POST `/` and `/preview`)
  adds `tradeName` (trim, 1..120, the column's `varchar(120)`), `internalNotes?` (max 2000; the
  column is `text` with no limit) and typed `lines` (`{ vertical, planVersionId }`, unique
  verticals by refine); `AgreementVersionTermsSchema` for `/:id/versions` carries lines but no
  agreement-level field (API Design, `agreement` table, UX wizard, AC-1.1 test row).
- **M2. Double charge after a deferred S16 cancel.** `findDeclinedWithProviderLinks`
  (`subscription.model.ts:434-449`) filters by vertical (`:445`), so neither S1 nor authorize
  saw a declined payer whose cancel S16 deferred (`decline-first-charge.service.ts:142-143`).
  New authorize step 2b reuses `closeDeclinedAttempts` (`start-subscription.service.ts:424-470`)
  with `verticals` and a query that admits `class = 'ACUERDO'` and excludes children; S1 and the
  manual signup see the payers too (AC-5.6, AC-6.15, selector rule, risk and edge rows, tests).
- **M3. Link-driven replacement lost the D22 email.** One rule: every LINK authorize writes
  `consumed_subscription_id` = the payer it ends at (insert, reuse, re-mint, replacement); a
  SESSION authorize never touches the link (`signed_action_link` notes, AC-4.5, AC-4.8, step 4,
  activation, notifications, test row).
- **M4. "Do not retry a FAILED S53" was unimplementable.** `findLatest`
  (`amount-mutation-decision.ts:73-100`, full path given in the S53 row) now returns
  `agreementVersionId` from `changes`, the port (`amount-mutation-decisions.port.ts:5-10`) admits
  `S53`, and every AV7 is a NEW `domain_event` type `agreement_version.failed`
  (`DOMAIN_EVENT_TYPES`, `domain_event.dbschema.ts:68-105`; CHECK `:197-200` regenerated in
  0225), never `subscription.amount_mutation_decided`, so the reader (which reads only that type,
  `:80-84`) never fails closed on an unknown reason (`:89-96`). `amount-comparison.ts` citations
  normalised to `:54-78`.
- **M5. Live child under an ENDED agreement had no exit.** The realign resolves the payer over
  every version (live first, else most recent by `created_at DESC, id DESC`); the job's new
  check (d) forces a live child of a terminal payer to `terminalTargetFor` with MOT:25 opened and
  lifted by `SYSTEM_USER_ID` (`packages/db/src/constants/index.ts:27`). S44 keeps its two
  origins: the forced write is a `REALIGNS_CHILDREN` write, not a propagation (AC-6.14,
  `mapPayerStatus` "Terminal payer", job, S44 row).
- **Minors.** (1) AC-3.10 fixture uses a live tourist PRINCIPAL next to a VIP-inheriting line
  (`uq_subscription_commitment_origin`, `subscription.dbschema.ts:183-187`, made the old one
  impossible). (2) "Lifting MOT:27": one rule for `apply`, `abandon`, stale check (`SYSTEM_USER_ID`,
  because `reconciliation_mark.lifted_by` is a `users.id` FK) and AG4. (3) "Lock order": agreement
  -> versions -> payer -> children -> links; payer-first writers that can run AG4 (`lockDueRow`,
  `service-end-s12.ts:124-136`; `cancel-direct-subscription.service.ts:210`) take the agreement
  scope first; authorize steps 1-5 in one transaction, 2b and the provider outside it. (4)
  `agreement-confirmed` in Phase 2, `agreement-link-used` in Phase 3, `agreement-price-decreased`
  in Phase 4. (5) `apply`: 409 `AGREEMENT_PAYER_NOT_ACTIVE`, 422
  `AGREEMENT_PROVIDER_REJECTED_AMOUNT` -> AV7 (AC-8.17). (6) DECREASE validations (AC-8.16). (7)
  `agreementId` on `AdminSubscriptionListItemSchema` (`subscription-admin.schema.ts:32-56`). (8)
  `agreementState` on the pricing situation; a pending child shows "Pending authorization of your
  agreement". (9) `defaultProposal` (`reconciliation-mark-reasons.ts:51`) replaces "refund
  actions". (10) The cron left the guards table; the payment-method guard compares 59 JS + 8
  Drizzle = 67 sites (re-counted), not the 152 audited lines. (11) Public authorize no longer
  lists `AGREEMENT_VERSION_NOT_OFFERED`/`_NOT_LIVE` (row 5 answers 410 first, under step 1's
  locks); one `AgreementBlockingRowSchema` for preview and every `details.blocking`; AC-5.2
  answers `USED` only for a consumed link.

#### Choices made

1. **Empty `lines` is not a schema error.** The review asked for `.min(1)`; the schema keeps
   only the unique-vertical refine, and `validateAgreementTerms` answers 422
   `AGREEMENT_NO_LINES`, so the preview can list it and that existing reason stays reachable. A
   duplicate vertical is a 400.
2. **Step 2b closes declined standalone PRINCIPALs in the line verticals too**, not only payers:
   their deferred cancel is the same double-charge risk for the same vertical.
3. **A standalone S1 closes every declined payer of the user, whatever the vertical**, as the
   review proposed (`vertical = ANY(:verticals) OR class = 'ACUERDO'`).
4. **`consumed_subscription_id` is updated in place** (no new column); `consumed_at` keeps the
   first consumption.
5. **AV7 gets its own event type** (`agreement_version.failed`, entity `agreement_version`)
   instead of a `subscription.amount_mutation_decided` row with reason `AV7`, so the amount
   reader's fail-closed parse stays as it is.
6. **The job writes children in exactly one case** (check (d), live child of a terminal payer),
   because no later payer transition can ever move that child; every live-payer drift stays
   MARK-only.
7. **Under an `ABANDONED` payer a non-pending live child goes to `CANCELLED`**, and under a
   terminal payer any terminal child agrees, consistent with AC-6.13.
8. **Jobs lift marks as `SYSTEM_USER_ID`**, the repo's fixed id for automated operations.
9. **`SUSPENDED` children show "Included"** on the plans page: the vertical is still governed by
   the agreement (S1 refuses it); the payment problem is shown on the My account card.
10. **Payer-first writers comply by taking the agreement scope first**, not by a retry loop; a
    residual `40P01` is retried by each caller's existing mechanism.

#### Not verified (third review)

- That S16 (`decline-first-charge.service.ts`), S36 and the provider cancel mirrors lock the payer
  first was inferred from the S12 and direct-cancel code (`service-end-s12.ts:136`,
  `cancel-direct-subscription.service.ts:210`) and the S36 docblock
  (`revoke-subscription.service.ts:280`), not traced line by line.
- Whether every shared payer lock runs on the caller's `tx` (so the agreement locks taken first
  are in the same transaction) was not checked per site; the implementer passes `tx` where a
  site opens its own.
- Whether `assertTouristVipPurchaseAllowed` would let the AC-3.10 tourist fixture be bought
  through S1 while the children are pending was not checked; the test seeds the row directly.

### Fourth full review (2026-11-16, clean context)

A fourth clean-context review (at `efc89d4cbf`) found no blocker, four majors and ten minors.
Every file:line added below was re-read in this worktree. One "Binding owner decisions" row was
added (D24, approved 2026-11-16); no other row changed. Earlier entries that say otherwise (for
example "both presses receive the same checkout URL", "the Phase 2 job is `exclusive: true`",
S36 as a refund-free path for the payer) are superseded by this one.

- **M1. Concurrent presses.** The first press's key stays open during the provider call, and
  S1's rule refuses an open key (`resolve-live-commitment.ts:169`): a concurrent press answers
  409 `PREVIOUS_ATTEMPT_IN_PROGRESS`, a later one reuses the URL; one client rule (retry once
  after ~2 s, then "processing" with `billing.agreements.processing.*`) (AC-3.3, AC-3.10, step 4,
  UX, i18n, edge and test rows).
- **M2. Dead token reached step 2b.** The LINK pre-pass evaluates AC-4.14 rows 1-6 before step 1
  and step 2b, and again under the locks (transaction boundaries, public API paragraph, new
  AC-4.17 and test).
- **M3. `closed_at` / `activated_at`.** One timestamp rule under the AV table, two CHECKs in 0225,
  a unit case for a charge after a confirmed decrease.
- **M4. Conflicting refusal codes.** One refusal table (act x child/payer/vertical -> reason) in
  "Writers that must refuse", referenced by AC-7.2 to AC-7.4, the audit rows, the API text, i18n
  and one table-driven test.
- **D24.** S36 on the payer refunds the full last charge; AC-6.3 points to the new AC-6.16; the
  "Why S52" paragraph and Phase 2 mention it.
- **Minors.** (1) Cron exclusivity per phase with a pending placeholder (job section, AC-6.11,
  phases, guards, second review's choice 14). (2) Expired window in step 4 -> `COMMITMENT_TAKEN`.
  (3) `apply` third amount -> 409 `AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED` (AC-8.17, API, version
  changes). (4) D24. (5) New AC-6.17 for MOT:28 with test. (6) `error.reason` stated once in API
  Design (AC-1.3 fixed), plus the `handleRouteError` details gate. (7) Resolve dry run excludes
  2b; copy for the two 409s; AC-4.12 wording. (8) `declaredPayerEmailMasked` on the `/mine` payer.
  (9) Phases: private plans in Phase 1 (4b), `agreement-offer.service.ts` in Phase 3,
  `withdrawAgreement` in Phase 4, admin agreement endpoints in Phase 6. (10) AC-4.15/AC-4.16 use a
  seeded fixture (defence in depth).

#### Choices made

1. **Pause on a CHILD answers `AGREEMENT_PAUSE_NOT_AVAILABLE`, not `AGREEMENT_CHILD_ACT_ON_PAYER`.**
   The review grouped pause with the child redirects; but the redirect is only honest where the
   same act runs on the payer, and D15 (binding) refuses an agreement pause outright. So the
   rule is: `AGREEMENT_CHILD_ACT_ON_PAYER` for cancel, preview, pending cancel and S36; the
   agreement-wide code (D15, D19, D20) on child and payer alike for pause, courtesy and add-ons.
2. **Plan change answers `AGREEMENT_MANAGED` on the child and on the payer**: the API keys it by
   subscription id (`request-plan-change.service.ts:35`), and no plan change exists inside an
   agreement (Out of Scope), so a redirect to the payer would lead to another refusal.
3. **Succession admission on a child answers `VERTICAL_IN_AGREEMENT`** (S1's code, which refuses
   first anyway), not the redirect.
4. **Expired window in step 4 refuses with S1's `COMMITMENT_TAKEN`**, with no reuse and no inline
   abandon: S3 (`payment-window-expiry`, minute 23) reads the provider before abandoning, and an
   inline abandon without that read could drop a paid attempt.
5. **Client retry is one automatic retry after ~2 s**, then a manual retry button; the same rule
   covers `PREVIOUS_ATTEMPT_CLOSING`.
6. **Cron placeholder name** `billing-agreement-consistency-check-provider`: a pending entry
   named like a registered job is ignored (`mp-cron-stagger.ts:32`, guard test `:84-86`), so the
   literal instruction "reserve via `PENDING_MP_CRON_SCHEDULES`" needs a distinct name. In
   Phase 2 the job runs without the session lock; row locks and mark accumulation make an
   overlap harmless.
7. **CHECKs over prose for the AV timestamps**, both exact equivalences (closed statuses <=>
   `closed_at`; ever-active statuses <=> `activated_at`).
8. **AC-4.15/4.16 kept as defence in depth with a seeded fixture** rather than rewritten around a
   single link (smaller change; the revocation code still has to handle both kinds).
9. **The `handleRouteError` details gate was added** although no review item named it: without
   it every `details.*` this spec promises is stripped in production.
10. **D24 inherits every S36 rule unchanged** (origins, 10-day window, refusals); a `SUSPENDED`
    payer is not revocable and staff uses S52.

#### Not verified (fourth review)

- Whether `requestRevocationRefund` and the RF1 path accept a payment owned by an `ACUERDO` row
  (no vertical) was not traced; AC-6.16's test proves it.
- Whether the admin subscription detail's revoke action renders for a row with a NULL vertical
  was not checked in `apps/admin`.
- Whether other routes need the `handleRouteError` gate extended per reason or a code-level
  mechanism was not designed; the implementer picks the smaller change.

### Fifth full review (2026-11-16, clean context)

A fifth clean-context review (at `618874291f`) found one blocker, one major and seven minors.
Every file:line added below was re-read in this worktree. One "Binding owner decisions" row was
added (D25, approved 2026-11-16); no other row changed. Earlier entries that say otherwise (for
example the "single use ... afterwards 410" note, `after-activation-commit.ts:50` as a terms
resolver user, the backstop at `resolve-live-commitment.ts:167`, writers "running AG4", an
optional `payerEmail` on the protected authorize body) are superseded by this one.

- **B1. Activation of a payer that is no longer pending.** The three sites read unlocked and
  lose a race only through a guarded write (`expire-authorization-windows.service.ts:86`,
  `process-provider-notice.service.ts:351`, `activate-subscription.service.ts:65`), so a second
  caller reached the closed-version guard against an `ACTIVE` version and cancelled a paid
  preapproval. `activateAgreementPayer` now checks `PENDING_AUTHORIZATION` right after its locks
  and returns a resolved no-op; everything after the guard depends on the guarded UPDATE
  ("Activation funnel", AC-5.1, AC-5.5, new AC-5.7, Phase 2, test row).
- **M1. Decrease racing abandon or AG4.** Every post-provider transaction of the publish re-takes
  the locks and acts only on an `APPLYING` version under an `ACTIVE` agreement, else 409
  `AGREEMENT_VERSION_NOT_APPLYING`; an abandoned version whose new amount landed anyway opens
  `DIVERGENCIA_DE_MONTO` (MOT:5); `apply`/`abandon` state the same check ("Post-provider
  re-validation", new AC-8.18, API row, Phase 4, test row).
- **D25.** Binding row; the gate helper and its place in the error order ("Permissions and
  administrative action"); new AC-10.3; AC-6.16, AC-7.9, refusal-table intro, UX, Phases 2 and 6,
  test row.
- **Minors.** (1) "Single use" note reworded to the live-pending-payer rule; AC-4.8 gains the
  row-8 reuse case. (2) `after-activation-commit.ts:50` removed from the terms resolver users. (3)
  Backstop placed right after `resolve-live-commitment.ts:163`, before `:164-165` (refusal table,
  audit row). (4) AG4 core in Phase 2, its link step in Phase 3, its AV7/MOT:27 step in Phase 4.
  (5) AG4 runs only inside the propagation, guarded by `agreement.status = 'ACTIVE'` (rule 8, AG4
  row, S12 bullet, S52, lock order, `actorId`). (6) Payer email: LINK only, optional, validated,
  never echoed; SESSION stores NULL (new rule under "Authorization flow", AC-4.18, API, UX,
  i18n). (7) Admin detail and list show the realign-rule payer and only its children (AC-10.2,
  schema comments, test row).

#### Choices made

1. **The no-op returns `terminal: true`** (not a retryable outcome): the notice is acked and the
   sweeps skip the row; the first caller already did the work, and an abandoned row's live
   preapproval is H-7's case.
2. **MOT:5 `DIVERGENCIA_DE_MONTO` for "version FAILED, provider shows the new amount"**, not
   MOT:27: MOT:27 means an `APPLYING` version, which no longer exists and whose lift rule fires
   on every exit from `APPLYING`; MOT:5 is the mark the amount comparison opens for the same
   divergence (`amount-comparison.ts:19,83`), so a later sweep accumulates on it.
3. **Same 409 `AGREEMENT_VERSION_NOT_APPLYING` for the abandon and the AG4 race**, as requested;
   no new reason.
4. **D25 reuses `ADMINISTRATIVE_ACTION_FORBIDDEN`** (403 `FORBIDDEN`, already mapped by the admin
   cancellation route) with no `details`, rather than a new reason.
5. **D25 gate after the 404, as the first business rule.** The class needs a validated id and a
   row read; the 403 reveals only "agreement row" to an actor that already holds a staff
   permission, which the admin list shows anyway. It runs before every other refusal so an
   ADMIN never learns an agreement-specific reason.
6. **D25 covers payments and marks of agreement rows** (refund, mark lift), reading "any other
   admin endpoint touching an agreement" literally; reads stay ungated.
7. **SESSION authorize stores `declared_payer_email` NULL**, not the account email (the requested
   default): the provider call forwards a declared email as `payer_email`
   (`start-subscription.service.ts:222`, `mercadopago-payment-provider.ts:290`), and the sweep
   already falls back to the account email (`creation-sweep.model.ts:122-124`), so copying it
   adds a provider constraint and no benefit. The link page keeps the optional field.
8. **No history sub-list of abandoned payers** in the admin detail (YAGNI); they stay reachable
   from the admin subscription list through `agreementId`.
9. **"Single use" reworded rather than row 6 changed**, so the rule "each LINK authorize records
   the payer it reaches" and D22 stay as they are.

#### Not verified (fifth review)

- Whether a preapproval created with a `payer_email` refuses a checkout by a different
  MercadoPago account was not measured (`fake-lists.json` was not checked for it); choice 7
  avoids sending one the customer did not type.
- Whether every admin write service named in AC-10.3 (refund, mark lift, plan change, pause,
  courtesy) can reach the subject row before its first business rule was not traced per service.
- Whether ADMIN holds the admin subscription list read permission (the basis of choice 5's
  "already visible") was not checked in `rolePermissions.seed.ts`.

### Sixth full review (2026-11-16, clean context)

A sixth clean-context review (at `f31e9d8937`) found no blocker, three majors and nine minors.
Every file:line added below was re-read in this worktree. No "Binding owner decisions" row
changed. Earlier entries that say otherwise (for example "V1-a is DB-backed", withdraw/abandon
"under the payer lock", abandon or `apply` with a third amount as a plain 409 with nothing
written, second review choice 4, and the "Not verified" item on a charge credited after the
MOT:26 abandon) are superseded by this one.

- **M1. Provider calls under locks.** One rule, "Provider calls and locks" under "Lock order":
  unlocked pre-read, provider call outside any transaction, one guarded transaction that
  re-validates the observed preconditions, flow-specific 409 on a mismatch, provider cancels
  after commit; it mirrors S40 (`cancel-pending-attempt.service.ts:37-63`, `:66-76`, `:94`). Every
  "under the payer lock, fresh read" phrasing is gone (AC-8.6, AC-8.12, abandon, replace, job
  lock text, transaction boundaries); the replace paragraph now references AC-8.6 instead of
  repeating its four branches.
- **M2. Job check (c) and partial writes.** AC-8.18 adds check (c)'s re-validation (skip on a
  mismatch); "Zero-row writes abort" is one rule under "Lock order" (child propagation and the
  funnel keep their own); the invariant "an `ACTIVE` agreement has exactly one `ACTIVE`
  version" is stated there, its DB half being the existing `uq_agreement_version_one_active`.
- **M3. `APPLYING` with a third amount.** `apply` re-sends the `APPLYING` amount only after staff
  confirms it with `confirmResendOverAmountMinor` (409 with `details.providerAmountMinor`
  before that); `abandon` fails the version (AV7) and opens MOT:5 (AC-8.12, AC-8.17, version
  changes, stuck `APPLYING`, AV7 row, API rows, UX, tests).
- **Minors.** (1) AC-8.8 points to the matrix; new row for an `OFFERED` agreement with or
  without a payer (`allowedModes: []`, use withdraw). (2) `check-payment-method-branches` moved
  out of "Existing (recount)" into the new-guards row with its 67-site inventory. (3) AC-5.5 test
  seeds a pending payer on a `WITHDRAWN` version. (4) AC-5.6 restricted to My account or an
  unconsumed link. (5) Step 3 declined re-read -> 409 `PREVIOUS_ATTEMPT_CLOSING` (AC-5.6, test).
  (6) V1-a claim corrected: `uq_subscription_commitment_origin` filters `succeeds_id IS NULL`
  (`subscription.dbschema.ts:183-187`), a successor sits in `uq_subscription_commitment_successor`
  (`:188-192`); `findAgreementBlockers` enforces (Success metrics, `subscription` notes,
  spec-consolidada line). (7) Link `issue`/`revoke` lock agreement -> version, re-check
  `OFFERED`, 23505 -> 409 `AGREEMENT_LINK_CONCURRENT_ISSUE` (new AC-4.19, lock-order users, API,
  i18n). (8) Amount retry re-reads the version and `findLatest` right before `changeAmount`
  (`amount-comparison.ts:43-62`). (9) New AC-5.8: a credited charge on an `ABANDONED` payer hangs
  on MOT:2 through the crossing settlement (`cancellation-crossing-rule.ts:32-65`, `:62-63`;
  `cancellation-crossing-charge.ts:222-224`; called at `record-charge-fact.service.ts:288`).

#### Choices made

1. **The explicit confirmation is a request field**, `confirmResendOverAmountMinor`, equal to the
   amount the fresh read shows; a stale value answers the same 409. A field (not only a UI
   dialog) makes the confirmation auditable and race-safe if the provider amount moves again.
2. **`abandon` with a third amount answers 200 `FAILED`**, not a 409: the act did what staff asked
   (stop applying), and the divergence now lives in MOT:5, where the amount comparison already
   accumulates (`amount-comparison.ts:19,83`).
3. **`OFFERED` + end = 409 `AGREEMENT_END_MODE_NOT_AVAILABLE` with `allowedModes: []`**, not an
   implicit withdraw: withdraw has its own semantics (AG3, `end_reason = 'WITHDRAWN'`) and audit,
   and the response shape already carries `allowedModes`.
4. **No new index for the `ACTIVE`-version invariant**: `uq_agreement_version_one_active` (0225)
   is already the partial unique on `status = 'ACTIVE'`; adding
   `uq_agreement_version_active_per_agreement` would duplicate it.
5. **Concurrent link issue maps 23505 to 409 `AGREEMENT_LINK_CONCURRENT_ISSUE` with no retry**:
   under the version lock the second issue simply regenerates, so the 23505 is defence only.
6. **The step 3 declined re-read takes no row lock**: `CHARGE_DECLINED` is terminal and the
   re-read runs after the blocker read, so every interleaving is either a blocker or a declined row
   (a lock would add another agreement's rows to this lock order for nothing).
7. **AC-5.8 widens the crossing classifier for `ACUERDO` only**, whatever the decision
   (S40, S39 or S52); `PRINCIPAL` behaviour is out of scope and unchanged.
8. **The amount retry skips the run** (no finding) when its pre-send re-read sees the version or
   the decision changed; the next run recomputes from fresh state.

#### Not verified (sixth review)

- Whether the reconciliation sweep runs the amount comparison inside a context where a short
  `FOR SHARE` transaction can be opened before `changeAmount` was not traced; the implementer
  places the re-read where the comparison has database access.
- Whether `openReconciliationMark` hangs a payment on MOT:2 for a row with no cancellation
  decision (AC-5.8's "whatever the decision") without other preconditions was not traced beyond
  `cancellation-crossing-charge.ts:222-250`.

### Seventh full review (2026-11-16, clean context)

A seventh clean-context review (at `685fdfc094`) found no blocker, three majors and ten minors.
Every file:line added below was re-read in this worktree. One "Binding owner decisions" row was
added (D26, approved 2026-11-16); no other row changed. Earlier entries that say otherwise (for
example the dry run as "steps 1, 2 and 3", step 5's "re-read, step 4", the amount retry
re-sending the `APPLYING` amount over any provider amount, "Two exclusions" in the glossary, and
sixth review choice 7's reading that S52 was covered) are superseded by this one.

- **M1. S52 missing from the crossing classifier.** `S52` joins
  `CROSSING_MARK_TRANSITIONS_ON_CANCELLED`, the `CrossingMarkTransition` type and both records of
  `cancellation-crossing-rule.ts` (`:4`, `:9`, `:15-24`, `:92-98`); no frozen length exists, the
  test `it.each` lists gain it. The late credit stays on the old payer, children stay `CANCELLED`
  with no coverage and no event (crossing bullet of "Class gates", first-credit bullet, S52 row,
  new AC-5.9, risk row, Phase 4, test row).
- **M2. Dry run.** One definition, "Authorize dry run" under "Authorization flow": steps 1, 2 and
  step 3's checks without the declined re-read and without 2b; `PREVIOUS_ATTEMPT_CLOSING` only from
  the real authorize (AC-4.12, AC-4.14 row 7, schema comment, new AC-3.15, Phase 3, test row).
- **M3. Automatic retry while `APPLYING`.** Rule (2) of the single amount-retry rule ("After
  `FAILED`"): send only over the `ACTIVE` version's amount; a third amount -> no send, MOT:5
  (AC-8.1, DECREASE paragraph, edge case, new AC-8.19, Phase 4, test rows).
- **D26.** Binding row; the rule in the S1 bullet of "Writers that must refuse" (S1
  `start-subscription.service.ts:325-329`, manual start `start-manual-subscription.service.ts:72-76`,
  flag from `readBillingChoice` `:142-149`); new AC-7.10; i18n reuse; Phase 2; test row.
- **Minors.** (1) Glossary: third exclusion `replacingVersionId`. (2) `AgreementScopeLock` brand on
  `CANCELLED`/`CHARGE_DECLINED` (signature, rule 8, guards note, Phase 2). (3) Customer `users` row
  as the first lock level, taken by authorize and S13 only; MOT:10 of the existing grant fan-out
  check is the safety net (lock order, authorize step 1 and boundaries, selector inventory, S13
  site, new AC-9.4, phases, test row). (4) Step 5 23505 on
  `uq_subscription_live_payer_per_version` -> 409 `PREVIOUS_ATTEMPT_IN_PROGRESS` (test row). (5)
  `plan` row `FOR UPDATE` before a private version publish; 23505 on
  `uq_plan_version_one_current_per_plan` (`plan-catalog.dbschema.ts:128`) -> 409
  `PRIVATE_PLAN_CONCURRENT_PUBLISH` (Versioning, errors, API row, i18n, new AC-2.10, Phase 1, test
  row). (6) Withdraw/replace re-validation: a payer S3 abandoned meanwhile proceeds as no payer
  (AC-8.6, provider-call rule, test row). (7) "Cancel agreement" also in the GRACE_PERIOD and
  SUSPENDED card states (UX, AC-7.1, test row). (8) Covered by D26. (9) AC-5.5 test row cites the
  new MOT:26 catalog entry. (10) `/agreements/mine` `pendingVersion` (schema, UX, i18n key
  `card.PENDING_PRICE`, new AC-3.16, Phase 5, test row).

#### Choices made

1. **M1 keeps the covered period on the old payer.** `credit-payment.service.ts:169-178` writes it
   for every non-`LAPIDA` row; it is the money record the refund resolves against, and it grants
   nothing because the children are `CANCELLED` (not a title-emitting status,
   `subscription-sources.ts:60-82`) and the payer is never a coverage source. Skipping the insert
   would need a new branch in the credit path for no behavioural gain.
2. **M2 drops the declined re-read from the dry run rather than adding `PREVIOUS_ATTEMPT_CLOSING`
   to the block reasons**: a historical, already-cancelled declined row would block forever, and
   2b (which could clear it) calls the provider.
3. **M3 opens MOT:5 for a third amount while `APPLYING`** and leaves MOT:27 to its own rules (open
   from the publish or the stale check, lifted on exit from `APPLYING`), consistent with sixth
   review choice 2; the re-send over a third amount stays a staff confirmation (AC-8.17).
4. **D26 uses the D18 reason `AGREEMENT_TOURIST_VIP_REDUNDANT`**: the owner's "`TOURIST_VIP_REDUNDANT`
   ... same code as D18" read as that reason, which also makes the i18n reuse direct
   (`billing.agreements.blocked.AGREEMENT_TOURIST_VIP_REDUNDANT`). No `details`.
5. **D26 counts a tourist child in any live status, `PENDING_AUTHORIZATION` included**: a VIP plan
   bought while the agreement is pending would double the VIP charge at activation, and the live
   set is the one S1 already uses for `VERTICAL_IN_AGREEMENT`.
6. **D26 symmetric case: no new code.** `assertTouristVipPurchaseAllowed`
   (`start-subscription.service.ts:166-182`) already refuses a tourist purchase while a title row
   inherits VIP, and its title rows (`tourist-vip.model.ts:53-82`) include an `ACTIVE`,
   `GRACE_PERIOD` or `CANCEL_SCHEDULED` child. Consistent with D18 (refuse), with the existing
   409 `TOURIST_VIP_INHERITED`. A tourist plan bought while the VIP-inheriting child is still
   pending is cancelled at activation like for any VIP-inheriting activation.
7. **Minor 3 locks the customer's `users` row**, not the agreement scope: S13 has no agreement to
   lock, and the user row is the only row both acts own; it becomes the first level of the global
   order, taken only by authorize and S13.
8. **Minor 3 adds no consistency-job check and no new MOT**: the reconciliation sweep's grant
   fan-out check already selects a live child under a live grant anchor of its vertical
   (`reconciliation-zero-call.model.ts:108-162`) and opens MOT:10 `FAN_OUT_DE_GRANT_INCOMPLETO`
   (`grant-fan-out-check.ts:141-152`); a second check would duplicate it. No catalog count changes.
9. **Minor 10: `pendingVersion` is a nullable key**, always present (`null` unless an `ACTIVE`
   agreement has an `APPLYING` version), with only `amountMinor` and `status`; `version` keeps the
   amount actually charged.
10. **Minor 6 applies to replace too**, since replace runs the same AC-8.6 sequence; the act sends
    no cancel because S3 owns that payer's.

#### Not verified (seventh review)

- Whether any existing transaction locks a `users` row `FOR UPDATE` after subscription rows (which
  would invert the new first level against authorize or S13) was not searched across the codebase.
- Whether the plans-page checkout island maps a 422 from S1 to `billing.agreements.blocked.*` or
  needs a mapping entry was not traced in `apps/web`.
- Whether S3 always sends its own provider cancel for an abandoned payer (minor 6's "no cancel by
  the act") was not traced beyond the `AUTHORIZATION_EXPIRED` before-cancel kind.

### Scoped review of the seventh pass (2026-11-16)

Four fixes from a scoped review of the seventh pass:

1. **D26 covers the plan change and S37.** `requestPlanChange` reaches `startSuccession`
   (`request-plan-change.service.ts:29,293`), which already runs `assertTouristVipPurchaseAllowed`
   (`start-succession.service.ts:76-80`); `assertNoAgreementTouristLineForVipPlan` runs right
   after it there. An S37 cohort to a VIP-inheriting target excludes a customer with a live
   agreement tourist child (`AGREEMENT_TOURIST_VIP_REDUNDANT`; cohort read
   `plan-migration-cohort.ts`, classifiers in the preview and launch services). AC-7.10, the
   writers bullet, i18n row, Phase 7 and the test row extended.
2. **D26 row reworded** to "once the customer has a live agreement tourist child (pending
   authorization included)", matching AC-7.10 and choice 5; no change of substance.
3. **D26 versus D18 race.** S1 of a VIP plan and authorize of an agreement with a tourist line
   share no lock. No existing reason fits, so MOT:29 `VIP_TURISTA_DUPLICADO_POR_ACUERDO`
   (`refundConfirmation: false`, `NONE`) is opened by the new consistency-job check (e) (AC-6.18,
   Risks row, test row). Recounts: 24 -> 29, refund confirmations stay ten, `NONE` 14 -> 18;
   every "MOT:25-28" reads "MOT:25-29" except the admin detail's `openMarks` (payer and children only).
4. **`users` row lock is `FOR NO KEY UPDATE`** ("Lock order", AC-9.4, authorize step 1): it
   serializes authorize against S13 without conflicting with FK `KEY SHARE` locks; S13's grant
   insert and preview take `KEY SHARE` first, so "first lock" reads "first explicit lock".

#### Not verified (scoped review)

- Whether the S37 launch can read the target version's `inherits_tourist_vip` without a new
  query was not traced (`targetOptions` carries billing options, not the flag).
- The exact admin i18n path of the plan-migration exclusion labels beyond `admin-pages.json:1511`.

## Revision History

| Date | Trigger | Changes |
|---|---|---|
| 2026-12-30 | Round 2; owner decisions and skeptical review | Applied B1–B4, I1–I6 and M-a–M-d: interest-independent readiness, D52 replacement warnings, repeatable unblocked response windows with pending-attempt protection, all MANUAL choices, transactional initialization, claim preview and agreement-scoped resumption, independent gate and price comparison. A8.24–A8.26 added; four panel issues reused; A7 dependencies/checklist/E2E amended. Expiry and panel decisions resolved; no A8 rollout backfill. Documentation and static JSON validation only. |
| 2026-12-30 | Owner M1-M6; source inspection at `06537b0541` | D50-D55, US-19–24 and initial 23 A8 deliveries. Account-wide response gate, adjustment/continuation, welcome, offer warnings, deferred MANUAL issuance, referral copy, F7 reporting and S41. The initial open expiry/panel decisions were resolved by round 2 above. No runtime verification claimed. |
| 2026-12-25 | spec-realign against `f0bfe55712` | Owner decisions D27-D43: manual payment and its calendar, required MercadoPago email, referrals, complements, free items, CRM feed, origin plan. P and D6 removed. New US-12 to US-15 and their technical sections. Code references, migration numbers, guards and frozen counts updated; `signed_action_link` became `agreement_link`. |
| 2026-12-26 | consistency pass | One rule each for the omitted MercadoPago email, the ten payable days of an installment (late opening included), the lock order of manual acts, the MANUAL branch of withdraw and replace, and the refusal of changed free items. |
| 2026-12-26 | two review reports (money; API and UI) | Every closed `ACUERDO` payer marks a later credited charge. A MANUAL decrease is refused while an installment is due. The public link gives one generic refusal and no reason. A missing payer email is 422 `PAYER_EMAIL_REQUIRED`. A lapsed MANUAL offer shows no amount due nor how to pay. Added customer eligibility, "Replace offer" with its preview, S1 reason wiring, the staff gate rule, 404 rows, admin payer price, the single-row emitters, the paid-after-cancellation notice and the missing frozen tests. Admin schemas use `AdminSubscriptionStatusSchema`. |
| 2026-12-26 | owner decisions D44-D48 (epic HOS-3258) | New US-16 (automatic notices), US-17 (public launches reach private plans, replaces D38) and US-18 (customer without an account), AC-1.12, AC-1.13 and AC-10.6. AC-2.11 and AC-10.5 changed: access goes by `BILLING_MANAGE_AGREEMENTS`, in no SUPER_ADMIN-exclusive list. New Phase 6b, plan options, customer lookup and claim link endpoints. Phases merge into the umbrella `epic/HOS-3258-acuerdos-comerciales`. ACs without a Given or a When were completed, with no change of meaning. |
| 2026-12-27 | owner decision D49 and third integration batch | D49: a private plan's own limit of 0 is kept when a public launch raises that limit (AC-17.5, rule table). `end_reason`: no V1 transition writes `ARREARS`. The AC-11.1 test row says that the S49 mirror emits its fact, as the criterion does. The permission numbers are the landed ones. |
| 2026-12-27 | third merge of staging | Staging took schema 0340 and seed 0260, so ours moved up by one: schema 0343 to 0345 and seed 0263. The extras are cited as landed: 071 private plan complements, 072 agreement version, 073 subscription and `provider_link`. |
| 2026-12-27 | fifth integration batch | D49 and AC-17.5: an own 0 rises when the old public value was also 0. The MercadoPago `reason` is `Hospeda · <trade_name>`. A cancelled MANUAL agreement blocks the account closure until its service ends (I-4). |
| 2026-12-29 | merge of staging (HOS-4498, HOS-4231) | AC-10.5: only a superadministrator grants `BILLING_MANAGE_AGREEMENTS`, and the account of its holder is protected. Current structural identifiers after the 2026-12-30 staging integration are 0349, 0350, 0351 and 0353; extras 072-075 are unchanged. The historical seed reference was 0265. The admin screens live under `/clientes`; API routes are unchanged. |
| 2026-12-29 | merge of staging (HOS-3690, HOS-4522) | Staging took seed 0263, so ours moved up by one: seed 0266 replaces 0265 of the row above. Revoking a permanent grant keeps a paid add-on that a live agreement child covers (`permanent-grant-revoke-agreement.test.ts`). |
