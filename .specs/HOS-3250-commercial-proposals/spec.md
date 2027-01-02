---
title: Commercial proposals built in the admin and sent as a branded PDF
linear: HOS-3250
parent: HOS-3258
statusSource: linear
created: 2026-12-25
type: feature
areas:
  - admin
  - api
  - db
  - content
smokeGates:
  # Only staging exercises a real provider: an email with an attachment, the
  # reply-to address, the delivery and bounce webhook, and the PDF as it opens
  # in real mail clients.
  - status-needs-smoke-staging
---

# HOS-3250: Commercial proposals

> Paths and line numbers were checked against staging `f0bfe55712`. "(new)" marks what this
> spec creates. "Agreement" means the custom agreement of HOS-2211.
>
> Parent epic: HOS-3258. Umbrella branch: `epic/HOS-3258-acuerdos-comerciales`. Every phase merges
> into the umbrella, never into `staging`, until the MVP is complete.

## 1. Summary

Staff with `COMMERCIAL_PROPOSAL_MANAGE` builds a commercial proposal in the admin: one or more
verticals, each with a public plan as its base plus adjustments and complements, free text items,
one total price, a billing cycle and a payment method. The system renders a branded PDF, which staff downloads or
emails with a personal message. Every change after issuing creates a new version, and old
versions keep their PDF. Staff records the customer's answer by hand.

A proposal charges nothing, grants nothing and needs no customer account. It comes before the
agreement. Converting an accepted proposal into an agreement is the last phase and the only one
that depends on HOS-2211.

## 2. Problem

Negotiated deals (hotel groups, complexes, partners) are quoted outside the platform. The quote
does not use the real features and limits, nobody can tell which version the customer holds, and
its content must be retyped when the deal closes. HOS-2211 covers the deal once it is agreed.
Nothing covers the stage before it.

## 3. Goals

- G1. Build a proposal from the real catalog, without retyping features and limits.
- G2. Produce a branded PDF in Spanish, English or Portuguese that shows only the total price.
- G3. Send it by email from the admin, with replies going to the sender, or download it.
- G4. Keep every issued version and its exact PDF, whatever happens later to the catalog, until the
  retention period ends.
- G5. Track validity and the customer's answer.
- G6. Prefill an agreement from an accepted proposal, without offering it (last phase).
- G7. Erase the personal data of proposals that never became an agreement.

## 4. Non-goals

- Charging, granting or reserving a price. A proposal never creates an account (P17).
- Comparing the price with list prices, in the PDF, the email or the admin.
- A price per vertical, per plan or per complement; discounts; taxes; other currencies. The
  customer's texts never mention taxes.
- Automatic follow-up emails.
- Attachments chosen by the user in the direct email module.

Left for V2:

- An accept button, a public proposal page and an electronic signature.
- Automatic reminders of a proposal's expiry.
- Automatic reminders of the price review every 6 months.
- Separate view and edit permissions, if another role ever needs them.

## 5. Current baseline

| Area | What exists | Consequence |
|---|---|---|
| PDF | `renderReceiptPdf` (`apps/api/src/services/payment-receipt/receipt-render.ts:502`), pdf-lib, A4, palette from `@repo/email` (`:59-69`), standard Helvetica (`:519-522`), fixed dates for deterministic output (`:516-517`) | Visual model to follow. It draws a single page and truncates, so a proposal needs its own page flow |
| PDF text | `toDrawableText` and `wrapText` (`apps/api/src/services/listing-brochure/brochure-render.ts:194,222`) | Reused. `wrapText` collapses line breaks, so split paragraphs first |
| Logo | `getReceiptLogoPng` (`apps/api/src/services/payment-receipt/receipt-logo.ts:33`) | Reused as is |
| PDF response | `receipt-response.ts:29-37`, `Cache-Control: private, no-store`; the route factory passes a `Response` through (`apps/api/src/utils/route-factory.ts:416`) | Same pattern |
| Public stats PDF | `window.print()` (`apps/web/src/components/stats/PublicStatsDashboard.client.tsx:11`) | Not reusable on the server |
| Direct emails | `DirectEmailMessageService.send` (`packages/service-core/src/services/direct-email/direct-email-message.service.ts:292`): idempotency key, suppression list, reply-to of the sending admin, delivery tracking | Reused for sending |
| Attachments | The notifications transport supports them (`packages/notifications/src/transports/email/email-transport.interface.ts:43-51`). `SendEmailInput` in `packages/email/src/send.ts:37-88`, which direct emails use, does **not** | Must be added (section 13) |
| Direct email access | The ADMIN role also holds `DIRECT_EMAIL_VIEW` and `DIRECT_EMAIL_SEND` (`packages/seed/src/required/rolePermissions.seed.ts:751-753`) | Proposal emails must not appear in that history |
| Plan catalog | `findSellableCurrentVersions` (`packages/db/src/models/plan-catalog/plan-catalog.model.ts:211`); `readSellablePlans` (`apps/api/src/routes/plan-catalog/public/read-sellable-catalog.ts:36`) returns prices and omits the quota of metered entitlements | A price-free reader is needed |
| Quotas | `plan_quota` on a plan entitlement (`packages/db/src/schemas/vertical/plan-catalog.dbschema.ts:173`) | A metered feature is adjusted by quota, not just on or off |
| Add-ons | `addon`, `addon_version`, `addon_product` (`addon-catalog.dbschema.ts`, `addon-product.dbschema.ts:38`) | Source of complements |
| Labels | `translateCatalogKey` (`apps/api/src/services/ai-context/listing-labels.ts:28`), falling back to Spanish. Keys exist in the three languages: `billing.plan.<slug>.name`, `billing.entitlement.<key>` (with `billing.entitlementByAudience.<vertical>.<key>` first), `billing.comparison.limitLabel.<key>`, `billing.addon.<slug>.name` | Every printed name can be translated. The catalog row's `name` is the fallback, as `apps/api/src/mcp/tools/plan/my-plan-reader.ts:128-141` does |
| Settings | `platform_settings`, with per-key read and write permission (`packages/service-core/src/services/platformSettings/platform-settings.service.ts:116,141`) | Holds the default validity and the conditions |
| Provider bounds | `PROVIDER_AMOUNT_FLOOR_MINOR` and `PROVIDER_AMOUNT_CEILING_MINOR` (`packages/service-core/src/services/billing/promo/provider-amount-floor.ts:9,15`) | Source of the non-blocking `CARD` warning |
| Service logging | `runWithLoggingAndValidation` serializes the input and the result (`packages/service-core/src/base/base.service.ts:43`), and `BaseModel` logs the row when a write fails (`packages/db/src/base/base.model.ts:423-438`) | Both would log personal data, see section 17 |

## 6. Binding decisions (owner, 2026-12-25 and 2026-12-26)

| # | Decision |
|---|---|
| P1 | A proposal precedes the agreement. It charges and activates nothing. |
| P2 | The recipient is a name and an email. No account is needed; an existing one may be linked. |
| P3 | Content per vertical: a public plan as base, plus adjustments (features and limits), plus complements (existing add-ons with a quantity). |
| P4 | Free text items, one total price, monthly or annual, payment by card or manual (transfer or cash). |
| P5 | ONLY the total is shown. No list price comparison and no price per vertical, in the PDF, its file name and metadata, or the email. The same places never name the public base plan: they show the vertical and what it includes. The plan name is visible only in the admin. |
| P6 | Validity is 15 days by default and editable. A proposal marked accepted before its validity ends can be converted at any later time. One that expired without that must be renewed first: it can be neither accepted nor converted. |
| P7 | General conditions are one fixed text at the bottom, editable in the admin. The initial text is in section 15 and does not mention taxes. |
| P8 | It is emailed from the admin with the PDF attached and a custom message. Replies go to the sender. It can also be downloaded. |
| P9 | A change after sending creates a new version. Previous versions and their PDFs stay available until P15 applies. |
| P10 | Spanish by default; English and Portuguese available. |
| P11 | No accept button. Staff marks the proposal accepted or rejected. |
| P12 | Conversion is the last phase: confirm the customer (P17), create the private plans, prefill the agreement, staff reviews and offers. It never offers by itself. |
| P13 | Replaced 2026-12-26 by P16. |
| P14 | Independent of billing: buildable before HOS-2211 and without waiting for the billing epic. |
| P15 | A proposal that never became an agreement loses its personal data 24 months after its last activity (last version, send or status change), even if it was accepted. A record without personal data stays. Converted proposals are excluded and follow the customer's retention. |
| P16 | (replaces P13) Access is decided by the permission `COMMERCIAL_PROPOSAL_MANAGE`, never by role. It is seeded to SUPER_ADMIN only and can be granted later to any role or user without code. Only a superadministrator grants it (HOS-4498), and whoever does not hold it cannot edit, block or delete the account of a person who does. |
| P17 | (completes P2 and P12) A proposal never creates an account. At conversion the customer is the linked account or, without one, the account of the recipient's email. If none exists, the agreement's offer creates it as HOS-2211 D47 defines. |
| P18 | A new proposal starts with a Partner line that staff can remove. |

## 7. User stories and acceptance criteria

### US-1: Build a proposal

**As** staff with `COMMERCIAL_PROPOSAL_MANAGE`, **I want** to compose a proposal from the catalog, **so that** it describes
what we can actually deliver.

- **AC-1.1** **Given** a valid form, **When** I save it, **Then** a proposal with a sequential
  number and version 1 in `DRAFT` exists, and no row is written in any billing or vertical table.
- **AC-1.2** **Given** an email with no Hospeda account, **When** I save, **Then** it succeeds and
  no account is created. **Given** a linked account, **Then** only its id is stored on the proposal.
- **AC-1.3** **Given** I pick a base plan, **When** the line loads, **Then** its commercial
  features, quotas and limits are prefilled, and keys of class `BASE` are neither shown nor accepted.
- **AC-1.4** **Given** I turn a feature on or off or change a quota or limit, **When** I save,
  **Then** the line stores the full resulting list and `adjusted = true`. Restoring every base
  value stores `adjusted = false`.
- **AC-1.5** **Given** two lines of the same vertical, **When** I save, **Then** 400
  `PROPOSAL_DUPLICATE_VERTICAL`, and the draft is unchanged.
- **AC-1.6** **Given** a complement that breaks a rule of section 10.6 (retired, incompatible with
  the vertical, of scope `USER`, bound to one event, missing its capability, or a quantity it does
  not admit), **When** I save, **Then** 422 `PROPOSAL_COMPLEMENT_NOT_ALLOWED`.
- **AC-1.7** **Given** a plan version that is not current, sellable and public, **When** it is
  added to a draft, **Then** 422 `PROPOSAL_PLAN_NOT_AVAILABLE`.
- **AC-1.8** **Given** any call the builder makes, **When** its response is inspected, **Then** it
  contains no plan or add-on price.
- **AC-1.9** **Given** two tabs with the same draft, **When** the second saves with an outdated
  `expectedUpdatedAt`, **Then** 409 `PROPOSAL_DRAFT_CHANGED`, and the first save stays.
- **AC-1.10** **Given** a draft, **When** I preview its PDF, **Then** it carries a "draft"
  watermark in the draft's language, and nothing is stored.
- **AC-1.11** **Given** a new proposal, **When** the builder opens, **Then** it has a Partner line with
  no plan chosen, which I can complete or remove. **Given** a new version, a renewal or a saved draft,
  **Then** no line is added.

### US-2: Issue the PDF

**As** staff with `COMMERCIAL_PROPOSAL_MANAGE`, **I want** to freeze a version as a PDF, **so that** the customer and I
always read the same document.

- **AC-2.1** **Given** a draft, **When** I issue it, **Then** in one transaction the version
  becomes `ISSUED`, `valid_until` is set, and the PDF bytes with their SHA-256 are stored.
- **AC-2.2** **Given** the renderer fails, **When** I issue, **Then** the version stays `DRAFT`
  and no document row exists.
- **AC-2.3** **Given** an issued version, **When** a plan is renamed, republished or retired, or
  the general conditions change, **Then** its content and downloaded bytes are identical to before.
- **AC-2.4** **Given** an issued version, **When** any `UPDATE` or `DELETE` touches it or its
  document, **Then** the database raises. The only exception is the erasure of US-7.
- **AC-2.5** **Given** a proposal of 2,500,000 centavos a month, **When** its PDF text is read,
  **Then** the total appears once, and no other amount, list price or discount appears unless
  staff typed it in a free text field. The file name and the PDF metadata hold no amount or
  recipient.
- **AC-2.6** **Given** five verticals with every feature, 20 items and the longest conditions,
  **When** the PDF is rendered, **Then** nothing is cut or overlaps, and every page has the footer
  and "Page X of Y".
- **AC-2.7** **Given** `locale = 'en'` or `'pt'`, **When** the PDF is rendered, **Then** titles,
  dates, feature, limit and add-on names, and conditions are in that language, and the total is
  still in pesos (never `US$` or `R$`).
- **AC-2.8** **Given** a line with a base plan, adjusted or not, **When** the PDF, its preview, its
  file name, its metadata, the default email and the email preview are inspected in each language,
  **Then** none of them holds the plan's name or slug, or says that a plan was customized.

### US-3: Send or download it

**As** staff with `COMMERCIAL_PROPOSAL_MANAGE`, **I want** to email the proposal with my own message, **so that** the
customer can answer me directly.

- **AC-3.1** **Given** an issued version, **When** I send it, **Then** the recipient gets my
  subject and message with the stored PDF attached, and the reply-to is my account email.
- **AC-3.2** **Given** the same `idempotencyKey` and version, **When** the request is repeated,
  **Then** the stored result is returned and no second email leaves, even if the proposal expired in
  between. The same key with another version, recipient, subject or message, or from another
  admin, answers 409 `PROPOSAL_SEND_KEY_CONFLICT`.
- **AC-3.3** **Given** the provider rejects the email, **When** I send, **Then** the answer is 200
  with `status: 'failed'` and the provider's text. The send is listed as failed, the version stays
  `ISSUED`, and I can retry with a new key.
- **AC-3.4** **Given** a suppressed address, **When** I send, **Then** no email leaves, the result
  is `suppressed`, and the screen offers the download.
- **AC-3.5** **Given** a draft or an expired version, **When** I send it, **Then** 409
  `PROPOSAL_NOT_ISSUED` or `PROPOSAL_EXPIRED`. An issued version that is not the latest issued one
  answers 409 `PROPOSAL_NOT_LATEST_VERSION`.
- **AC-3.6** **Given** an ADMIN with `DIRECT_EMAIL_VIEW`, **When** they list direct emails, **Then**
  proposal emails are absent, and opening one by id answers 404.
- **AC-3.7** **Given** Brevo reports delivered, opened or bounced, **When** the webhook runs,
  **Then** the version's send history shows that status.
- **AC-3.8** **Given** an issued version, **When** I download it, **Then** the bytes match the
  stored SHA-256, and the response is `private, no-store`.
- **AC-3.9** **Given** the provider call times out, the process dies during it, or the same key is
  repeated while it is still running, **Then** the result is `status: 'unknown'`, never `failed`.
  The dialog says that the email may have left and offers "Check again" (same key).
- **AC-3.10** **Given** a non-production environment and an address outside the allowlist, **When** I
  send, **Then** the result and the send history say `skipped`, not sent.

### US-4: Change, renew and answer

**As** staff with `COMMERCIAL_PROPOSAL_MANAGE`, **I want** versions, expiry and an answer, **so that** I know what is on
the table.

- **AC-4.1** **Given** an issued version, **When** I choose "New version", **Then** a draft copy
  with the next number exists, and the issued version is unchanged and downloadable.
- **AC-4.2** **Given** a proposal that already has a draft, **When** another version is requested,
  **Then** 409 `PROPOSAL_DRAFT_EXISTS`. Two simultaneous requests create one draft.
- **AC-4.3** **Given** a version issued on 1 March (Argentina time) with 15 days, **Then** it is
  valid through the end of 16 March and expired from 17 March 00:00, with no scheduled job.
- **AC-4.4** **Given** an expired proposal, **When** I renew and issue it, **Then** the new version
  has a new `valid_until` counted from its own issue date.
- **AC-4.5** **Given** the latest version is issued and valid, **When** I mark it accepted, **Then**
  the outcome, version, person, date and note are stored. No email leaves and nothing is granted.
  **Given** a newer version was issued since I opened the page, **Then** 409
  `PROPOSAL_NOT_LATEST_VERSION`, so I never accept a version I did not see.
- **AC-4.6** **Given** an expired version, **When** I accept it, **Then** 409 `PROPOSAL_EXPIRED` and
  the screen offers to renew; rejecting it succeeds. **Given** an open draft, **Then** both answer
  409 `PROPOSAL_DRAFT_EXISTS`.
- **AC-4.7** **Given** an accepted or rejected proposal, **When** I undo the answer, **Then** it
  returns to `ISSUED` or `EXPIRED` according to the date. Issuing a new version also clears it.
  **Given** the validity already ended, **Then** undoing an acceptance first warns that accepting
  again will need a renewal.
- **AC-4.8** **Given** a base plan changed since the draft was saved, **When** I open the draft,
  **Then** I see a warning with a "Refresh from catalog" action, and nothing changes by itself.
- **AC-4.9** **Given** a proposal accepted in time, **When** its validity ends, **Then** it stays
  `ACCEPTED` and nothing asks to renew it.

### US-5: Settings and access

**As** staff with `COMMERCIAL_PROPOSAL_MANAGE`, **I want** to set the defaults and decide who else
operates proposals, **so that** access and wording change without code.

- **AC-5.1** **Given** I change the default validity to 30, **When** I create a proposal, **Then**
  it starts with 30. Existing versions keep theirs.
- **AC-5.2** **Given** I edit the conditions in one language, **When** I open an existing draft,
  **Then** it keeps its text until I press "Use current conditions".
- **AC-5.3** **Given** an actor without `COMMERCIAL_PROPOSAL_MANAGE`, **When** they call any
  endpoint of this spec, **Then** 403 before any row is read, so an existing id and an unknown id
  answer the same. The menu entry is hidden.
- **AC-5.4** **Given** `COMMERCIAL_PROPOSAL_MANAGE`, **When** it is granted to a user other than
  SUPER_ADMIN, **Then** it is accepted and works from that user's next request. **When** it is granted
  to a role other than SUPER_ADMIN (today only through a seed or data-migration), **Then** it works
  once the role-permissions cache is refreshed, that is after a restart or its ten-minute lifetime.
  Any future screen or endpoint that grants permissions to a role must invalidate that cache.
  **Given** the seeded database, **Then** only SUPER_ADMIN holds it.

### US-6: Convert into an agreement (last phase, after HOS-2211)

**As** staff with `COMMERCIAL_PROPOSAL_MANAGE` and `BILLING_MANAGE_AGREEMENTS`, **I want** to turn an
accepted proposal into a prefilled agreement, **so that** nothing is retyped.

- **AC-6.1** **Given** an accepted proposal, even if its validity has ended since, **When** I press
  "Create agreement", **Then** the agreement wizard opens prefilled with the customer, the trade name
  (from the company, empty when there is none), lines, complements, items, total, cycle and payment
  method. The customer is the linked account; without one, the account of the recipient's email; and
  if none exists, "new customer" with the recipient's email and name. Nothing is created or offered
  and no email leaves.
- **AC-6.2** **Given** a proposal without an acceptance, **When** I convert it, **Then** 409
  `PROPOSAL_EXPIRED` if it expired without an answer, and `PROPOSAL_NOT_ACCEPTED` otherwise. With
  an open draft, 409 `PROPOSAL_DRAFT_EXISTS`.
- **AC-6.3** **Given** a retired plan or add-on, a vertical blocked for that account, or an amount
  outside the provider's bounds with `CARD`, **When** the wizard opens, **Then** the problem is
  shown on its line and HOS-2211's own validations stop the offer.
- **AC-6.4** **Given** the agreement is offered from that wizard, **Then** the proposal stores its
  id and shows `CONVERTED`. A second conversion answers 409 `PROPOSAL_ALREADY_CONVERTED`.
- **AC-6.5** **Given** I leave the wizard without offering, **Then** the proposal is still
  `ACCEPTED` and can be converted later.
- **AC-6.6** **Given** an accepted proposal, **When** the conversion screen opens, **Then** it shows
  the acceptance date, and the date and age in days of the price, counted from the issue date of
  the accepted version.
- **AC-6.7** **Given** a proposal whose recipient has no account, **When** the agreement is offered,
  **Then** the account is created as HOS-2211 AC-18.1, the proposal stores the agreement and, in the
  same transaction, links that account. **Given** I leave before offering, **Then** no account exists.
- **AC-6.8** **Given** an actor with `COMMERCIAL_PROPOSAL_MANAGE` and without
  `BILLING_MANAGE_AGREEMENTS`, **When** they open an accepted proposal, **Then** "Create agreement" is
  hidden.

### US-7: Erase old personal data

**As the** owner, **I want** old proposals to lose their personal data, **so that** we do not keep
data about people who never became customers.

- **AC-7.1** **Given** a proposal with no agreement whose last activity was more than 24 months ago,
  in any state (a draft never issued and an accepted one included), **When** the daily job runs,
  **Then** in one transaction every version loses its recipient name, email, company and free text
  items; the answer's note, the linked account, the stored PDFs and the direct email rows of its
  sends are gone; and `erased_at` is set.
- **AC-7.2** **Given** an erased proposal, **When** I open it, **Then** I still see its number,
  verticals, features, limits, complements, amount, cycle, payment method, dates and outcome, with
  the notice "Personal data erased on <date>".
- **AC-7.3** **Given** an erased proposal, **When** I download, preview, edit, issue, send, version,
  answer, link or convert it, **Then** 409 `PROPOSAL_ERASED`.
- **AC-7.4** **Given** a proposal with an agreement, or active within the last 24 months, **When**
  the job runs, **Then** nothing in it changes.
- **AC-7.5** **Given** the job already ran, **When** it runs again, **Then** it changes nothing.
  **Given** one proposal fails, **Then** that one keeps all its data, the others are erased, and the
  run reports the error.
- **AC-7.6** **Given** the erasure setting is absent or names another proposal, or the update changes
  anything beyond the erased fields, **Then** the database raises as in AC-2.4.
- **AC-7.7** **Given** a send, an answer or a new version while the job runs, **Then** either that
  action wins and nothing is erased, or it answers 409 `PROPOSAL_ERASED`. No email leaves from an
  erased proposal.

## 8. UX (admin)

Sidebar: a "Proposals" entry in `comercialSidebar`, among the links after the `sep-ops-billing`
separator (`apps/admin/src/config/ia/sidebars.ts:606`), with `onMissing: 'hide'`. Routes (new) live
under `apps/admin/src/routes/_authed/clientes/propuestas/` and use `requireAdminPermission`, as
`billing/promo-codes.tsx:7-11` does. Components go in `apps/admin/src/features/billing-proposals/`
(new).

### 8.1 List

- Columns: number, recipient and company, verticals, total with cycle, version, status, valid
  until, last send, updated.
- Filters: status, and a search by name, company, email or number. Newest first, paginated.
- An erased proposal shows "Personal data erased" instead of the recipient.
- The empty state explains what a proposal is and has a "New proposal" button.

### 8.2 Builder

One page with sections and a sticky action bar, not a multi-step wizard:

1. **Recipient**: name, email, company (optional), linked account (optional, `UserSelectField`),
   language.
2. **Verticals**: "Add vertical" lists those not yet used. Each card has the base plan, its
   features (switch, plus quota when metered), limits (number or "unlimited"), and complements with
   a quantity. A new proposal starts with a Partner
   line already added, marked as suggested, with no plan chosen: staff picks its plan or removes it
   with one click, and it does not come back during that session. "Save draft" stays disabled while a
   line has no plan. A new version, a renewal or a saved draft adds no line. Changed values are marked
   and "Restore plan values" undoes them. Changing the base
   plan asks for confirmation when there are adjustments. A `LISTING` add-on reads "all listings of
   <vertical>", which is what it means in an agreement. A Tourist line next to a plan that inherits
   Tourist VIP shows a non-blocking warning, because HOS-2211 (D18) refuses that pair. A hint says
   that the customer never sees the plan's name.
3. **Additional items**: up to 20 lines, reorderable.
4. **Price**: total, cycle and payment method. Nothing here compares or suggests a price.
   The builder takes whole pesos only, up to the largest amount an agreement can store (HOS-2211).
   With `CARD`, an amount outside the provider's bounds shows a non-blocking warning.
5. **Validity and conditions**: days, plus the conditions text for this version, read-only, with
   "Use current conditions" when the setting changed.

Actions: **Save draft**, **Preview PDF**, **Issue**, and **Issue and send**. Unsaved changes are
saved before previewing or issuing. Issuing asks for confirmation, because the version can no
longer be edited.

**Preview** opens a new tab in the click handler (browsers block it after an `await`), fetches the
PDF with `adminFetch` and points the tab to the blob, with a download button as fallback. The admin
CSP sets `object-src 'none'` and `child-src blob:` (`apps/admin/src/lib/csp-helpers.ts:125-126`),
which may stop a browser's PDF viewer on a blob. Phase 3 checks this in Chrome and Firefox first. If
it fails, preview downloads the file; the CSP is not relaxed.

### 8.3 Detail

- Header: number, recipient, status, valid until and the next actions for that status.
- Current version: a summary of its content, with each base plan's name and an "Adjusted" mark (both
  internal), and "Download PDF".
- Version history: number, issue date, author, total, valid until, download, and its sends with
  their delivery status.
- Answer: "Mark accepted", "Mark rejected" (optional note, 500 characters) and "Undo". An accepted
  proposal shows the acceptance date. An expired one offers "Renew" and "Mark rejected".
- From phase 5, an accepted proposal offers "Create agreement" to actors who also hold
  `BILLING_MANAGE_AGREEMENTS` (AC-6.8).
- An erased proposal is read-only: the notice of AC-7.2 and no actions.

### 8.4 Send dialog

- To (prefilled, editable, one address), subject and message (prefilled per language), and the
  attachment's name and size.
- The existing `RichTextEditor`, and a live preview through the endpoint in section 12.
- A line reads "Replies will go to <my email>".
- After sending: sent, failed with the reason and "Try again", suppressed with "Download PDF",
  skipped (AC-3.10), or unknown (AC-3.9).
- The dialog keeps one idempotency key until it gets a definitive answer. "Try again" after a
  reported failure uses a new key. After a network error or an `unknown` result the fields stay
  locked and "Check again" repeats the same request with the same key. "Send again anyway", with a
  new key, is offered only for `unknown` and asks for confirmation, because the customer may get the
  email twice.

### 8.5 Settings

"Proposal settings", reached from the list: default validity (1 to 365 days) and the conditions in
three tabs (es, en, pt), up to 5,000 characters each. An empty English or Portuguese text shows
"The Spanish text will be used".

## 9. PDF

New module `apps/api/src/services/commercial-proposal/` (new): `proposal-content.ts` (snapshot to
printable blocks), `proposal-copy.ts` (es, en, pt), `proposal-render.ts` and `proposal-response.ts`.
`receipt-render.ts` already exceeds 500 lines and its helpers (`:92-155`) are private. Move the
shared primitives (pen, text, box, rule, palette) to `apps/api/src/services/pdf-kit/` (new) and
make the receipt use them, with its existing tests unchanged.

Layout, A4 portrait, same palette, logo and margins as the receipt:

1. **Header**: logo, brand, "Commercial proposal", number and version, issue date, valid until.
2. **Prepared for**: name and company. The email is not printed.
3. **One block per vertical**: the vertical name, then the resulting features with quotas, the
   limits, and the complements with quantities. The base plan, its adjustments and removed features
   are never mentioned. Printed limits exclude the complements, which are listed apart with their
   quantity.
4. **Also included**: free text items.
5. **Total**: a highlighted box with the amount, "per month" or "per year", and the payment method.
6. **General conditions**, smaller type.
7. **Footer on every page**: contact email, phone and site (as `receipt-content.ts:326`), number
   and version, "Page X of Y".

Page flow (new): each block measures its height before drawing and starts a new page when it does
not fit. Text and lists may split between lines. A title never stays alone at the bottom, and the
total box never splits. Page numbers are drawn at the end.

Rules:

- `proposal-content.ts` drops `planName` and `adjusted`, so the renderer and the email copy never
  receive them.
- Output is deterministic: metadata dates come from the version's issue date. The metadata title is
  only "Commercial proposal P-0042 v2" in the version's language.
- A draft preview prints the dates it would have if issued today.
- Standard fonts only draw WinAnsi characters, and `toDrawableText` replaces the rest with `?`.
  Saving a draft with such characters (emoji, non-Latin scripts) answers 400
  `PROPOSAL_TEXT_NOT_PRINTABLE` with the field, so a customer never sees a `?`. The check is a pure
  function in `@repo/schemas`, `isWinAnsiPrintable` (new), used by the form, the service and the
  settings schema (otherwise one emoji in the conditions would block every new draft). A test in
  `apps/api` compares it with what the embedded Helvetica really encodes.
- A stored PDF is limited to 5 MB (`PROPOSAL_PDF_MAX_BYTES` (new)). It has one small image, so the
  limit is a safety net.
- The amount uses `formatCurrency` (`packages/i18n/src/formatting.ts:286`) with `value` in pesos
  (`amount_minor / 100`) and an explicit `currency: 'ARS'`. Without it, `en` prints `$` as US dollars
  and `pt` prints reais. Dates use `MARKET_TIMEZONE` (`packages/utils/src/local-day.ts`).

## 10. Data model

Migration numbers are taken at implementation: structural, permission enum value and seed
data-migration alike. `0334` is already taken (`0334_hos3253_whatsapp_assistant_addons.sql`), and
whichever of this spec and HOS-2211 lands first takes the next free ones. As landed: the permission value in
`0348`, the tables in `0349`, the grant in seed `0264`, the default terms in seed `0265`, the
immutability triggers in extras `076` and the conversion columns in `0353`. Objects Drizzle cannot
express go to `migrations/extras/`.

### 10.1 `commercial_proposal` (new)

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `number` | integer, identity | UNIQUE. Shown as `P-0042`. Gaps are acceptable |
| `linked_user_id` | uuid NULL | FK `users`, ON DELETE SET NULL |
| `outcome` | varchar(16) NULL | `ACCEPTED` or `REJECTED` |
| `outcome_version_id` | uuid NULL | FK to the version it answers |
| `outcome_note` | varchar(500) NULL | |
| `outcome_at`, `outcome_by` | timestamptz, uuid NULL | FK `users`, RESTRICT |
| `last_activity_at` | timestamptz | Set with the injected clock, see section 11 |
| `erased_at` | timestamptz NULL | Set only by the retention job |
| `created_by` | uuid | FK `users`, RESTRICT |
| `created_at`, `updated_at` | timestamptz | |

- `ck_commercial_proposal_outcome`: `outcome` in the two values or NULL.
- `ck_commercial_proposal_outcome_complete`: `outcome`, `outcome_version_id`, `outcome_at` and
  `outcome_by` are all NULL or all set; the note requires an outcome.
- `ck_commercial_proposal_erased`: when `erased_at` is set, `linked_user_id` and `outcome_note` are
  NULL.
- Partial index on `last_activity_at` where `erased_at IS NULL`, for the retention job.
- `updated_at` cannot measure activity: linking an account, or deleting it, also changes it.
- Phase 5 adds `agreement_id` (UNIQUE, FK), `converted_at` and `converted_by`, all or none, and a
  CHECK that `agreement_id` and `erased_at` are never both set.

### 10.2 `commercial_proposal_version` (new)

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `proposal_id` | uuid | FK, ON DELETE CASCADE (only an unissued proposal can be deleted) |
| `version_number` | integer | `> 0` |
| `status` | varchar(16) | `DRAFT` or `ISSUED` |
| `locale` | varchar(2) | `es`, `en` or `pt` |
| `recipient_name`, `recipient_email` | varchar(120), varchar(254) | Email stored in lowercase |
| `recipient_company` | varchar(160) NULL | |
| `content` | jsonb | Section 10.5 |
| `amount_minor` | bigint | `> 0`, centavos |
| `currency` | varchar(3) | CHECK `= 'ARS'` |
| `cycle` | varchar(16) | `monthly` or `annual` |
| `payment_method` | varchar(16) | `CARD` or `MANUAL` |
| `validity_days` | integer | 1 to 365 |
| `conditions_text` | text | Snapshot, up to 5,000 characters |
| `valid_until` | date NULL | Set when issued |
| `issued_at`, `issued_by` | NULL | FK `users`, RESTRICT |
| `created_by`, `created_at`, `updated_at` | | |

- The recipient belongs to the version because it is printed on the PDF.
- Erasing stores an empty `recipient_name` and `recipient_email`, so the columns stay NOT NULL. Write
  schemas reject empty values; the read schema accepts them.
- UNIQUE `(proposal_id, version_number)`.
- Partial UNIQUE `(proposal_id) WHERE status = 'DRAFT'`: one draft at a time.
- `ck_..._issued_complete`: `ISSUED` if and only if `valid_until`, `issued_at` and `issued_by` are set.
- Index on `recipient_email`.
- `bigint` because a 32-bit integer ends near ARS 21.4 million, too low for an annual group deal.

### 10.3 `commercial_proposal_document` (new)

`version_id` (PK and FK, ON DELETE RESTRICT), `pdf` `bytea`, `sha256` `char(64)`, `byte_size`
integer, `created_at`. CHECK: `byte_size = octet_length(pdf)` and at most 5 MB.

- Storing the bytes is the only option that keeps a sent PDF identical after the renderer changes.
- Cloudinary is ruled out: these are private documents and its URLs are public.
- The table is separate so that no list or detail query loads the bytes.
- It is the first `bytea` column in the repo, declared with Drizzle's `customType`, as
  `integration-fact.dbschema.ts:18` does for another type.

### 10.4 Changes to existing objects

- `direct_email_message` gains `commercial_proposal_version_id` (new), uuid NULL, FK RESTRICT, with
  an index. It links a send to its version in the same insert, so a crash cannot leave a proposal
  email visible in the direct email history. No separate "send" table is needed.
- Extras trigger (new), following `extras/041-plan-catalog-immutability.trigger.sql`: rejects
  UPDATE and DELETE of an `ISSUED` version and of any document. `DRAFT` to `ISSUED` is allowed.
- The trigger has one exception, for the erasure, modelled on `hospeda.catalog_additive_grant` in the
  same file. The transaction-local setting `hospeda.commercial_proposal_erasure` (new) must hold the
  id of the row's proposal. It then allows only:
  - deleting that proposal's documents;
  - updating an `ISSUED` version when `recipient_name` and `recipient_email` become empty,
    `recipient_company` becomes NULL, `content` equals the old one with `items` set to `[]`, and no
    other column changes except `updated_at`.

  Deleting an issued version is never allowed.
- `permission_enum` gains the new value in its own migration, before any use.
- Both `commercial_proposal` tables with `updated_at` get their trigger from extras 002, which
  attaches it to every table that has the column.

### 10.5 Content snapshot

Schema `CommercialProposalContentSchema` (new), in `@repo/schemas`:

```ts
{
  schemaVersion: 1,
  lines: [{                       // 1 to 5, one per vertical
    vertical, planId, planVersionId, planName, adjusted,
    entitlements: [{ key, label, quota: number | null }],
    limits: [{ key, label, value }],
    complements: [{ addonId, addonVersionId, slug, name, quantity }]   // 0 to 20
  }],
  items: string[]                 // 0 to 20, 1 to 300 characters each
}
```

- Every line names a plan. The builder's suggested Partner line (P18) is form state until a plan is
  chosen; the server adds no line and accepts proposals with and without Partner.

- The client sends ids, keys, values and quantities. The server resolves every name and label in
  the version's language when it saves the draft, and never trusts a label from the client.
- Changing the language re-resolves the labels.
- Issuing copies nothing and resolves nothing: what was previewed is what is frozen.
- Plan and add-on ids are kept for the conversion. They are not foreign keys, because the snapshot
  must survive any catalog change.
- `planName` and the other labels come from the keys in section 5, with the catalog `name` as
  fallback. `planName` and `adjusted` are internal: only the admin shows them.
- `adjusted` compares entitlements and limits with the stored `planVersionId`, which is immutable
  and stays readable after the plan is retired. Complements do not count as an adjustment.

### 10.6 Content rules

- Public plan: until HOS-2211 adds `plan.visibility`, every sellable plan is public. When that column
  exists, the reader of this spec must also require `PUBLIC`. Whichever ships second adds the filter
  and its test.
- Allowed keys for a vertical: keys of class `COMMERCIAL` granted by at least one of its current
  public plans or compatible add-ons.
- A limit is a non-negative integer or `UNLIMITED_LIMIT_VALUE`
  (`packages/schemas/src/catalog/unlimited-limit.ts:10`). A quota is a non-negative integer, or
  `null` for no quota, as the effective set reads it
  (`packages/verticals/src/effective-set/resolve-effective-set.ts:51`). The catalog does not declare
  which entitlements are metered: the builder shows a quota field when any current public plan of the
  vertical stores a `plan_quota` for the key.
- A key that needs a capability (`getLimitKeyCapability`, `getEntitlementKeyCapability`) requires it in
  the same line. For a complement, a capability granted by the line or by another complement counts.
- Complements follow HOS-2211 D39, so that a proposal can always be converted: scope `LISTING` or
  `VERTICAL_SUBSCRIPTION`; the version is the `version_id` of a non-retired `addon_product` whose
  `compatible_verticals` has the line's vertical; it does not grant `featured_event`, which needs one
  event; quantity is 1 when it grants any entitlement or any limit whose strategy is not `SUM`; and
  base plus quantity stays below `UNLIMITED_LIMIT_VALUE` unless a source is unlimited.
- Several products can share an add-on version (monthly and annual). `/options` lists each version
  once, and a line cannot repeat one.
- When a draft is saved, a plan version, key or add-on version already stored in that same line is not
  checked against today's catalog. Only new ones are. So a retired plan never blocks editing the
  price of an existing draft; it only produces the warning of AC-4.8.

## 11. States

Stored: version `DRAFT` or `ISSUED`, and the proposal's outcome. The displayed status is derived by
one pure function, `resolveProposalStatus` (new), with an injected clock. In order of precedence:

| Status | Condition |
|---|---|
| `CONVERTED` (phase 5) | An agreement id is stored |
| `ERASED` | `erased_at` is set; the stored outcome, if any, is shown beside it |
| `DRAFT` | A draft exists; the last issued version, if any, is shown beside it |
| `ACCEPTED` / `REJECTED` | There is an outcome, whatever the date |
| `EXPIRED` | Today (Argentina) is after `valid_until` of the latest version |
| `ISSUED` | Otherwise |

| Action | From | Effect |
|---|---|---|
| Save draft | `DRAFT` | Replaces the draft's content |
| Discard draft | `DRAFT` | Deletes the draft. If nothing was ever issued, deletes the proposal |
| Issue | `DRAFT` | Freezes, sets `valid_until`, stores the PDF, clears the outcome |
| Send | The latest issued version, not past `valid_until`; an open draft does not block it | Emails it. Does not extend validity or change the state |
| New version / Renew | Any without a draft, except `CONVERTED` and `ERASED` | Copies the last version into a draft |
| Accept | `ISSUED` | Stores the outcome |
| Reject | `ISSUED`, `EXPIRED` | Stores the outcome |
| Undo answer | `ACCEPTED`, `REJECTED` | Clears the outcome |
| Link or unlink the account | Any except `CONVERTED` and `ERASED` | Changes only the link. Does not count as activity |
| Convert (phase 5) | `ACCEPTED`, whatever the date | Opens the prefilled wizard |
| Erase (job only) | Any except `CONVERTED` and `ERASED`, after 24 months without activity | Section 17.1 |

- `valid_until` = issue date in Argentina + `validity_days`, inclusive, computed with the helpers of
  `packages/utils/src/local-day.ts`. No cron: expiry is read, never written.
- The issue instant is taken once, before rendering, and the same value is printed and stored as
  `issued_at`. Otherwise an issue at midnight would print one date and store another.
- Accepting requires a valid version, so a stored `ACCEPTED` always means a timely acceptance and
  conversion does not look at `valid_until`. The date that counts is when staff marks it, not when the
  customer answered.
- `last_activity_at` is written in the same transaction as creating, saving or discarding a draft,
  issuing, opening a new version, answering and undoing, and before each send. Reading, downloading
  and linking an account do not count.
- "Renew" and "New version" are the same operation with two labels. Conditions, language and price
  are copied. Names are kept until the user refreshes a line.
- Every transition locks the proposal row and checks its state inside the transaction. Rendering
  happens before the transaction, from content identified by `expectedUpdatedAt`, which is checked
  again under the lock, at millisecond precision (JSON dates drop PostgreSQL's microseconds). A slow
  render therefore never holds a lock.
- Sending is not a transition: a short transaction locks the proposal, checks the state and writes
  `last_activity_at`. Then the provider is called with no transaction or lock open. A version issued
  meanwhile does not cancel an email already leaving.
- The list filters by the derived status in SQL, with today's Argentine date as a parameter. An
  integration test checks that the filter and `resolveProposalStatus` agree on every status.

## 12. API

Base path `/api/v1/admin/commercial-proposals` (new), in
`apps/api/src/routes/commercial-proposals/admin/`. Every route requires
`COMMERCIAL_PROPOSAL_MANAGE`, and none checks a role. Schemas (new) go in
`packages/schemas/src/entities/commercial-proposal/`; bodies are `.strict()`.

| Method and path | Purpose | Business refusals |
|---|---|---|
| `GET /` | List: `page`, `pageSize`, `status`, `q` | |
| `GET /options?locale=` | Verticals, plans, allowed keys, complements, and the provider's bounds for a card amount. No prices | |
| `POST /` | Create with a draft, and `linkedUserId` (optional) | Content reasons, `PROPOSAL_USER_NOT_FOUND` |
| `GET /{id}` | Detail, versions, sends, catalog warnings. From phase 4a, the default subject and message in the version's language | |
| `PUT /{id}/draft` | Save the draft (`expectedUpdatedAt`) | Content reasons, `PROPOSAL_NO_DRAFT`, `PROPOSAL_DRAFT_CHANGED` |
| `DELETE /{id}/draft` | Discard the draft | `PROPOSAL_NO_DRAFT` |
| `PUT /{id}/linked-user` | Link or unlink an account. Not on a converted proposal | `PROPOSAL_ALREADY_CONVERTED`, `PROPOSAL_USER_NOT_FOUND` |
| `POST /{id}/issue` | Issue (`expectedUpdatedAt`) | `PROPOSAL_NO_DRAFT`, `PROPOSAL_DRAFT_CHANGED`, `PROPOSAL_PDF_TOO_LARGE` |
| `POST /{id}/versions` | New version or renewal | `PROPOSAL_DRAFT_EXISTS`, `PROPOSAL_ALREADY_CONVERTED` |
| `GET /{id}/versions/{number}/pdf` | Stored PDF, or a watermarked draft | |
| `POST /{id}/versions/{number}/email-preview` | HTML of the email | |
| `POST /{id}/versions/{number}/send` | `to`, `subject`, `bodyJson`, `idempotencyKey` | `PROPOSAL_NOT_ISSUED`, `PROPOSAL_EXPIRED`, `PROPOSAL_NOT_LATEST_VERSION`, `PROPOSAL_SEND_KEY_CONFLICT`, the two sender errors below |
| `POST /{id}/outcome` | `versionNumber`, `outcome`, `note` | `PROPOSAL_NOT_ISSUED`, `PROPOSAL_NOT_LATEST_VERSION`, `PROPOSAL_DRAFT_EXISTS`, `PROPOSAL_EXPIRED`, `PROPOSAL_OUTCOME_ALREADY_SET` |
| `DELETE /{id}/outcome` | Undo the answer | `PROPOSAL_NO_OUTCOME`, `PROPOSAL_ALREADY_CONVERTED` |

Every route with `{id}` or `{number}` also answers `PROPOSAL_NOT_FOUND`, and all of them except
`GET /{id}` answer `PROPOSAL_ERASED` for an erased proposal, before any other business rule. The send
response is `{ status, error }`, with `status` one of `sent`, `failed`, `suppressed`, `skipped` or
`unknown`.

Order of refusals: 401, 403, 400 shape, 404, then business rules, as `apps/api/docs/error-contract.md`
sets. The reason always travels in `error.reason`:

| Reasons | Status | `error.code` |
|---|---:|---|
| `PROPOSAL_NOT_FOUND`, `PROPOSAL_USER_NOT_FOUND` | 404 | `NOT_FOUND` |
| Content, shape: `PROPOSAL_DUPLICATE_VERTICAL`, `PROPOSAL_TEXT_NOT_PRINTABLE` | 400 | `VALIDATION_ERROR` |
| Content, catalog: `PROPOSAL_PLAN_NOT_AVAILABLE`, `PROPOSAL_KEY_NOT_ALLOWED`, `PROPOSAL_COMPLEMENT_NOT_ALLOWED`; also `PROPOSAL_PDF_TOO_LARGE` | 422 | `VALIDATION_ERROR` |
| Every other `PROPOSAL_*` reason (state conflicts) | 409 | `ALREADY_EXISTS` |

- A `VALIDATION_ERROR` becomes 400 by default. The 422 reasons go into `resolveServiceErrorOverride`
  (`apps/api/src/utils/http-error-codes.ts:122`), which both error formatters use.
- `error.details` is stripped in production. The content reasons publish `{ path }` (for example
  `lines.0.complements.1`), so the builder can mark the field: add that exact set of reasons to the
  exceptions in `handleRouteError` (`apps/api/src/utils/response-helpers.ts`) and to the contract's
  table. The path never carries the text typed.
- `DIRECT_EMAIL_SENDER_EMAIL_MISSING` and `DIRECT_EMAIL_NOT_CONFIGURED` keep their current mapping.
- Rate limits: sending, 10 per minute (as `apps/api/src/routes/direct-email/admin/messages.ts:31`);
  draft PDF and issue, 20 per minute, because they render.
- The new rows go into `error-contract.md` in the same PR.
- Default conditions and validity use the existing platform settings route (section 15).

`CommercialProposalService` (new) lives in
`packages/service-core/src/services/commercial-proposal/` and receives the renderer, the catalog
reader and the label resolver as ports from `apps/api`, as direct emails do with their mailer. The
catalog reader (new) selects no price column at all, which is stronger than filtering it later.

## 13. Email and attachment

### 13.1 Attachment support

1. `packages/email/src/send.ts`: optional `attachments: [{ filename, content, contentType }]` in
   `SendEmailInput`, mapped to Brevo's `attachment: [{ name, content }]` in base64, as
   `resend-transport.ts:172-180` already does in notifications. Without attachments, the request
   body is identical to today's.
2. `packages/service-core/src/services/direct-email/direct-email.ports.ts`: `DirectEmailRenderInput`
   gains an optional `locale` (the preview needs it too), `DirectEmailMailInput` optional
   `attachments`, and `DirectEmailMailOutcome` optional `skipped` and `timedOut`.
3. `createDirectEmailMailer.send` (`apps/api/src/services/direct-email/direct-email-mailer.ts:56-76`)
   and the send helpers build their objects field by field, so both must forward the new fields.
4. The request timeout is 10 seconds (`send.ts:27`). It becomes 30 seconds only when there is an
   attachment. `SendEmailResult` gains an optional `timedOut` (new), because today a timeout can only
   be told apart by its message.

The public request `SendDirectEmailRequestSchema` does **not** change: a client can never supply an
attachment or a proposal id. The proposal service calls an internal method of
`DirectEmailMessageService`, `sendWithAttachment` (new), that shares the implementation of `send`
and checks `COMMERCIAL_PROPOSAL_MANAGE` instead of `DIRECT_EMAIL_SEND`. The service file already has
499 lines, so the shared implementation moves to its own file in the same folder.

### 13.2 Sending

- The service reads the stored bytes, verifies their SHA-256, and sends them. It never re-renders.
- From: `<first name> de Hospeda` at the direct email address. Reply-to: the session user's email.
  Neither can be sent by the client.
- File name: `hospeda-propuesta-0042-v2.pdf` (`proposal` in English, `proposta` in Portuguese),
  built only from numbers.
- It is synchronous, like direct emails, so staff sees the result at once. It does not use the
  outbox and has no automatic retry, which avoids sending a customer the same proposal twice.
- The recipient row is reserved before calling the provider, as today: status `failed` with
  `error_message = 'pending'` (`DIRECT_EMAIL_PENDING_MARKER`, `direct-email-send.helpers.ts`). The
  current replay reports such a row as `failed`, which would invite a second email while the first
  is still leaving. For proposals that marker reads as `unknown`, and a timeout leaves it in place.
- The key is looked up before the state checks. The message row is inserted with
  `ON CONFLICT DO NOTHING` on the key, and the loser reads the winner's row, so two simultaneous
  requests send one email and no failed insert logs the message text.
- The two paths never replay each other: a key first used by a proposal answers the existing
  `DIRECT_EMAIL_IDEMPOTENCY_KEY_CONFLICT` in the direct email module, and the reverse answers
  `PROPOSAL_SEND_KEY_CONFLICT`.
- Outside production, the recipient allowlist can skip an email and still report success
  (`send.ts:169-171`), and the current mailer drops `skipped`. For proposals the mailer forwards it,
  the row stores `failed` with `error_message = 'recipient_not_allowlisted'`, which reads as `skipped`,
  and the dialog says "Not sent: address not allowed in this environment".
- Brevo's documentation lists `pdf` among the accepted extensions. This spec found no maximum
  attachment size there, so the 5 MB cap must be confirmed in the staging smoke.

### 13.3 Template

`DirectEmail` (`packages/notifications/src/templates/direct-email/direct-email.tsx`) gains an
optional `locale` (new), passed to `EmailLayout`, which already accepts one
(`packages/email/src/templates/email-layout.tsx:59`). The opt-out line at `:71` gets its English and
Portuguese versions, and `buildDirectEmailOptOutUrl` already takes a locale. Without `locale` the
output is unchanged.

The default message mentions the number and the validity date, never the price or a plan name.

### 13.4 Existing direct email history

The list, the detail and their counts filter `commercial_proposal_version_id IS NULL`. The delivery
webhook needs no change, because it finds recipients by provider message id.

One trace remains visible to ADMIN: an address that opts out or bounces enters the shared suppression
list, which `DIRECT_EMAIL_VIEW` can read. That row holds the address and the reason, never the
proposal, and it must stay shared so that nobody writes to that person again.

## 14. Permissions and audit

- `COMMERCIAL_PROPOSAL_MANAGE = 'commercialProposal.manage'` (new), one permission for everything
  here (P16).
- It is NOT added to any SUPER_ADMIN-exclusive list of
  `packages/schemas/src/entities/permission/permission.super-admin-exclusive.schema.ts`, so it can be
  granted later. A permission in those lists cannot be assigned to a role or user
  (`packages/service-core/src/services/permission/permission.service.ts:114,179`) and is removed at
  runtime from every actor that is not SUPER_ADMIN (`apps/api/src/middlewares/actor.ts:201`).
- A proposal is not an administrative action on an account, so it takes no `ACC_n` number.
- It is seeded to SUPER_ADMIN only. The grant needs both the baseline (`rolePermissions.seed.ts`) and a
  numbered data migration, as `0253-hos-3216-tracking-mode-permission.ts` did.
- Another holder needs nothing else to operate proposals: they must already be able to enter the admin
  panel (`ACCESS_PANEL_ADMIN`). Converting a proposal also needs `BILLING_MANAGE_AGREEMENTS` (HOS-2211).
- `PERMISSION_TO_CATEGORY` has no category for this prefix, so the key goes into
  `KNOWN_SYSTEM_FALLBACK_KEYS` of `permission-system-fallback.guard.test.ts`, as `ACCOUNT_ACT_AS` did.
- Each mutation, sends included, writes an audit entry with `AuditEventType.BILLING_MUTATION`
  (`packages/logger/src/audit-types.ts:32`; shape in `apps/api/src/utils/audit-logger.ts:68-76`):
  `create`, `update` or `delete`, `resourceType: 'commercial_proposal'`, the proposal id, the actor,
  and in `metadata` the operation and the version number. Names,
  emails, amounts and message text are left out.
- The register of panel changes (HOS-3792) also records every mutation by itself, sends included: the
  intent, the result and the names of the fields sent, never a value. Reading the conversion is a `GET`
  and leaves no row in either.
- The retention job has no actor and writes no audit entry: `erased_at` is its record.

## 15. Settings

New key `commercial.proposalDefaults` (new), added to the key enum
(`packages/schemas/src/entities/platformSettings/platform-settings.schema.ts:30`),
`PlatformSettingsResponseSchema`, the service's `UpsertInputSchema` and both permission switches,
which return `COMMERCIAL_PROPOSAL_MANAGE`:

```ts
{ validityDays: number /* 1 to 365, default 15 */, conditions: { es: string, en: string, pt: string } }
```

- Spanish is required; an empty `en` or `pt` falls back to it.
- Seeded in the baseline and by a data migration that inserts only if absent, so it never
  overwrites a text edited in production. If the row is missing, reads return the same default.
- The initial text, given by the owner on 2026-12-26, is below. The Spanish one is literal; English and
  Portuguese are translations. No version mentions taxes.

Text in Spanish:

> Esta propuesta es válida hasta la fecha indicada. Los precios están expresados en pesos argentinos. Incluye únicamente lo detallado en este documento. El servicio se activa una vez registrado el primer pago y se renueva en cada período hasta que alguna de las partes lo cancele. Los cambios sobre lo acordado se realizan mediante una nueva propuesta. El precio se mantiene fijo durante los primeros 6 meses. Después puede revisarse cada 6 meses, con un aviso previo de al menos 30 días. Si el cliente no está de acuerdo con el nuevo valor, puede cancelar sin costo antes de que entre en vigencia. En los planes anuales, el precio no cambia durante el año ya pagado.

Text in English:

> This proposal is valid until the date shown. Prices are stated in Argentine pesos. It includes only what is detailed in this document. The service is activated once the first payment is recorded and renews each period until either party cancels it. Changes to what was agreed are made through a new proposal. The price stays fixed for the first 6 months. After that, it may be reviewed every 6 months, with at least 30 days' prior notice. If the customer does not agree with the new price, they may cancel at no cost before it takes effect. On annual plans, the price does not change during the year already paid.

Text in Portuguese:

> Esta proposta é válida até a data indicada. Os preços estão expressos em pesos argentinos. Inclui somente o que está detalhado neste documento. O serviço é ativado após o registro do primeiro pagamento e é renovado a cada período até que uma das partes o cancele. As alterações no que foi acordado são feitas por meio de uma nova proposta. O preço permanece fixo durante os primeiros 6 meses. Depois disso, pode ser revisado a cada 6 meses, com aviso prévio de pelo menos 30 dias. Se o cliente não concordar com o novo valor, pode cancelar sem custo antes que ele entre em vigor. Nos planos anuais, o preço não muda durante o ano já pago.

## 16. i18n

- Admin: new namespace `admin-commercial-proposals` (new) in the three locales, registered in
  `packages/i18n/src/config.admin.ts`, with a message for every reason in section 12, the
  "suggested" mark and "choose a plan or remove it" of the Partner line, and, from phase 5, "Create
  agreement".
- PDF and default email copy: `proposal-copy.ts`, typed so that a missing language fails to compile.
- Feature, limit and add-on names, and the plan name shown in the admin, use the existing catalog keys
  of section 5 through `translateCatalogKey`.

## 17. Security and privacy

- **PDF injection**: text is drawn as glyphs, never parsed as PDF or HTML. Text schemas reject
  control characters except line breaks, and lengths are bounded.
- **HTML injection**: the message goes through `renderTiptapEmailContent`, which allows only safe
  tags and `http`, `https` and `mailto` links. The recipient's name enters the default message as a
  text node.
- **Header injection**: reply-to and sender come from the session, and email goes out as JSON, not
  raw headers. The subject rejects line breaks and control characters.
- Subject and message reject text the database cannot store, a NUL or a lone surrogate, with 400 and
  before any write.
- **Price leaks**: the catalog reader selects no prices, and the content schema has no field that
  could hold a list price or a price per vertical.
- **Personal data**: a prospect's name and email may belong to someone with no account. They appear
  only in the three new tables and the direct email tables, never in logs, audit metadata, error
  messages, Sentry or file names. PDFs are served `private, no-store`, only to the permission.
- **Service logging**: the logger redacts emails, but not names, amounts or messages. Therefore:
  - Every method passes `privateLogInput` (ids only), which also hides raw error text.
  - The wrapper serializes the result even when debug is off, so methods return ids from the callback
    and hand the detail or the PDF bytes out through a closure, as `access-link.service.ts:123-126`
    does with its token.
  - The new models and the proposal insert into `direct_email_message` log ids only, instead of using
    `BaseModel.create` and `update`, which log the whole row when they fail.
  - The request logger writes the full URL (`apps/api/src/middlewares/logger.ts:29`), and `q` can be a
    name or an email, so the value of `q` on this path is removed before logging.

### 17.1 Retention (P15)

A daily job, `commercial-proposal-retention` (new), in
`apps/api/src/cron/jobs/commercial-proposal-retention.job.ts`, modelled on
`venue-reservation-retention.job.ts`. It is exported from `jobs/index.ts` and registered in
`registry.ts`, `schedules.manifest.ts` (`40 4 * * *`, category `system`) and
`apps/api/docs/cron-system.md`. It calls `CommercialProposalService.eraseOverdue` (new).

- **Candidates**: `erased_at IS NULL`, `last_activity_at` before now minus
  `PROPOSAL_RETENTION_MONTHS` (24, new constant in `@repo/schemas`) and, from phase 5,
  `agreement_id IS NULL`. Oldest first, at most 100 per run; the rest wait for the next day.
- **One transaction per proposal**: lock it with `FOR UPDATE SKIP LOCKED` and check the conditions
  again; set `hospeda.commercial_proposal_erasure` with `set_config(..., true)`; blank all its
  versions, drafts included; delete its documents and the `direct_email_message` rows that point to
  its versions (recipients go by cascade); clear `linked_user_id` and `outcome_note`; set `erased_at`.
- **What stays**: the content without `items`, the amount, cycle, payment method, conditions, dates,
  outcome and staff ids. None of it identifies the prospect.
- **Idempotent**: `erased_at` takes the proposal out of the candidates. A failure rolls back that
  proposal only, and the run ends with `success: false` and the error count.
- **Dry run** counts candidates and writes nothing. Logs carry counts and proposal ids only.
- **Outside its reach**: the suppression list and the bounce record in `notification_log`, which must
  survive so that nobody writes to that address again; Brevo's own logs; staff mailboxes; and
  database backups, until they rotate.

## 18. Phases

| PR | Contents | Done when |
|---|---|---|
| 1. Foundation | Permission and grant, schemas, tables (with `last_activity_at` and `erased_at`), trigger with its erasure exception, setting, status function, error reasons | Migrations apply on an empty and a seeded database; AC-2.4, AC-4.3, AC-5.4 and AC-7.6 pass |
| 2a. PDF | `pdf-kit`, `isWinAnsiPrintable`, copy in three languages, page flow, renderer | AC-2.5 to AC-2.7 and the PDF part of AC-2.8 pass from fixtures; receipt tests unchanged |
| 2b. Service and API | Catalog reader, service, all routes except send and email preview, error contract | US-1, the rest of US-2, US-4, AC-3.8, AC-5.1, AC-5.2 and AC-5.3 pass through the API |
| 3. Admin | List, builder (with the suggested Partner line), detail, settings; download in place of email | A proposal can be built, issued, downloaded and answered; AC-1.11 passes |
| 4a. Email | Attachments, template language, `commercial_proposal_version_id`, send and preview routes, dialog, history filter | US-3 and the rest of AC-2.8 pass; staging smoke signed after the umbrella is promoted, before closing |
| 4b. Retention | Daily job, `eraseOverdue`, erased view in the admin | US-7 passes. Required before the umbrella reaches `staging` |
| 5. Conversion | Requires HOS-2211 in the umbrella. Customer resolution (P17), link of a new account, "Create agreement" behind both permissions | US-6 passes |

Every PR goes into `epic/HOS-3258-acuerdos-comerciales`. Nothing reaches `staging` until the MVP is
complete, so the staging smoke and the closing of the issue happen after the umbrella is promoted.

Phases 1 to 4 do not touch billing and need nothing from HOS-2211. Phase 3 is already useful,
because staff can download the PDF and send it by hand. The issue closes with phase 5, whose
leaves wait for the agreement leaves they need; it is part of the MVP (OQ-9).

### Conversion (phase 5)

- The screen shows the acceptance date and the age of the price (AC-6.6). An old price is information
  for staff, never a block.
- Phase 5 adds `agreement_id IS NULL` to the retention query, with its test, in the same PR as the
  column. Conversion locks the proposal row, so it cannot cross with the erasure.
- The proposal passes HOS-2211's wizard its customer (P17), trade name, lines, items, total, cycle and
  payment method. The wizard finds the account of the recipient's email with HOS-2211's customer
  lookup, so an account registered after the proposal was sent is found too.
- A recipient with no account is passed as a new customer. The offer creates the unclaimed account
  (HOS-2211 D47) and links it to the proposal in the same transaction (AC-6.7).
- Every line needs a private plan, even an unadjusted one, because HOS-2211 refuses a line on a public
  plan (`AGREEMENT_LINE_NOT_PRIVATE`). It is based on the proposal's public plan, with the adjustments
  applied and complements folded in as HOS-2211 D39 defines. HOS-2211 owns that arithmetic; this
  spec does not repeat it.
- Private plans are created when staff confirms them in the wizard, never when it opens, so an
  abandoned conversion leaves nothing behind.
- "Create agreement" requires both `COMMERCIAL_PROPOSAL_MANAGE` and `BILLING_MANAGE_AGREEMENTS`.
- The agreement id is stored in the same transaction that offers the agreement. The exact hook is
  settled against HOS-2211's code once it exists.

## 19. Tests

| ACs | Test |
|---|---|
| 1.1 to 1.7, 1.9 | Service unit tests with fake ports, plus API integration for the reasons |
| 1.8 | API: recursive check that no key or value of `/options` matches a seeded price; reader test that no price column is selected |
| 1.10, 2.5 to 2.8 | Renderer tests reading the text with `apps/api/test/helpers/pdf-text.ts`; page count, footer on each page, nothing outside the margins; for 2.8, a base plan with a unique name searched in the PDF text, metadata, file name, default email and email preview, in the three languages |
| 2.1 to 2.4 | Integration on PostgreSQL: atomic issue, renderer failure, catalog change, trigger |
| 3.1 to 3.5, 3.8 to 3.10 | `send.ts` unit test on the exact Brevo body with and without attachments; service tests on key, failure, suppression, skipped, timeout and a pending row; integration with two simultaneous requests and one mailer call |
| 3.6, 3.7 | Integration: direct email list, count and detail as ADMIN; webhook on a proposal send |
| 4.1, 4.2 | Integration, including two concurrent requests |
| 4.3 to 4.7, 4.9 | Unit tests of `resolveProposalStatus` with a fixed clock at 23:59 and 00:00 Argentina time, including accepted before and after `valid_until`; service transitions |
| 4.8 | Service unit test: republished, renamed and retired plan |
| 5.1 to 5.4 | Settings service, permission guard and grant tests (assigned to a non-SUPER_ADMIN, the routes answer; seeded to SUPER_ADMIN only); a schema test that `COMMERCIAL_PROPOSAL_MANAGE` is not in `SUPER_ADMIN_EXCLUSIVE_PERMISSIONS`; the seeded Spanish conditions equal the text of section 15 |
| 6.1 to 6.8 | Phase 5, API and admin; converting a proposal accepted in time, long after `valid_until`; customer as linked account, as account found by email and as new; offer and abandon for a recipient with no account; the action hidden without `BILLING_MANAGE_AGREEMENTS` |
| 7.1 to 7.5 | Integration on PostgreSQL with a fixed clock just before and after 24 months: issued, draft only, accepted, several versions and sends; second run; one failing proposal; dry run. A search for the recipient's data over the proposal and direct email tables finds nothing |
| 7.6 | Integration: the trigger with no setting, another proposal's id, and an extra changed column |
| 7.7 | Integration: erasure against a concurrent send and answer |
| Privacy | Service test with a spy logger: no recipient name, amount or message in any log line, on success and on a failed write |
| Admin | Component tests: the suggested Partner line on a new proposal only (AC-1.11), adjusting and restoring, unsaved changes, dialog key reuse, actions per status |
| Regression | Receipt PDF tests unchanged after moving to `pdf-kit`; a direct email without attachment produces the same body as before |

Staging smoke: send one proposal in each language to a real mailbox, open the attachment in Gmail
and on a phone, reply and check who receives it, send to a bouncing address, and send the largest
PDF the builder can produce.

## 20. Repo guards to satisfy

- `pnpm check:guards`, in particular `check:commercial-values` (no prices in code),
  `check:unsafe-ilike`, `check:local-date-math`, `check:i18n-keys`, `check:no-native-dialogs`,
  `check:dialog-panel`, `check:type-casts`, `check:hospeda-email-domain`, `check:circular`.
- Frozen permission lists: `permission-values.frozen.json`, the enum snapshot
  and `permission-system-fallback.guard.test.ts`, all in `packages/schemas/test/`.
- `scripts/check-seed-dual-write.sh`, for the grant and the setting; the migration drift guard.
- `apps/api/test/cron/schedules-manifest.test.ts`: the job in the registry and the manifest.
- `apps/api/route-manifest.json` regenerated. The count in
  `scripts/api-static-guards/rules-route-inventory.ts` covers only protected GET routes, so it does not
  change.
- `apps/admin/test/guards/admin-fetch-surface-header.guard.test.ts`: downloads use `adminFetch`.
- `sendEmail` may only be called through `apps/api/src/utils/email-sender.ts`.
- No new environment variable or dependency.

## 21. Edge cases

| Case | Behaviour |
|---|---|
| The linked account is deleted | The link becomes empty; the proposal stays |
| The recipient registered after the proposal was sent | The conversion finds the account by email |
| Same recipient, several proposals | Allowed; the list search finds them |
| The base plan is retired after issuing | No effect on the version; warning on new drafts, problem shown at conversion |
| Plan renamed between two versions | Each version keeps the name it stored, shown only in the admin |
| An acceptance undone by mistake after the validity ended | The status becomes `EXPIRED`; it must be renewed and accepted again (AC-4.7 warns first) |
| The customer accepted in time but staff marks it late | Refused; staff renews first |
| The opt-out link of an erased send | Answers as an invalid link, because its recipient row is gone. The address stays suppressed if the person had opted out |
| A late delivery event for an erased send | Finds no recipient and changes nothing |
| The unlimited value in a limit | Prints "Unlimited" in the version's language |
| A line left with no features or limits | Allowed only if it has a complement; otherwise 422 `PROPOSAL_KEY_NOT_ALLOWED` |
| Sender without an email on the account | Existing `DIRECT_EMAIL_SENDER_EMAIL_MISSING`; download still works |
| Stored bytes do not match their hash | Send and download fail with a logged 500; nothing is sent |
| Issue pressed twice | The second gets 409 `PROPOSAL_NO_DRAFT`, and the screen reloads |
| Issue succeeds but the send fails in "Issue and send" | The version stays issued, and the dialog stays open to retry |
| The proposal expires with the dialog open | 409 `PROPOSAL_EXPIRED`, with a "Renew" button |

## 22. Risks

| Risk | Mitigation |
|---|---|
| A change to shared email code breaks other emails | The field is optional; a test compares the exact body without attachments |
| A proposal promises what an agreement cannot express | Same rules as HOS-2211 D39 on lines and complements; free items cover the rest |
| Staff types a comparison or a plan name in a free text field or in the email | The system cannot detect it; a hint beside the fields states the rule |
| PDFs grow the database | Small files and few proposals; size is stored and can be measured |
| HOS-2211 changes before phase 5 | Phase 5 lands last in the umbrella and is revalidated against its code |
| The conditions allow a price review every 6 months, but HOS-2211 V1 cannot raise the price of a live agreement, and nothing reminds staff of the review date | Raising means ending the agreement and creating a new one, which the customer must accept again. Staff tracks the date, and the 30 days' notice, by hand. An automatic reminder is V2 |
| The erasure is irreversible | 24 months, conditions checked again under the lock, a dry run, and a trigger that limits what can change |
| The proposal email lands in spam | Same sender and domain as direct emails; checked in the smoke |

## 23. Open questions

Each has a default already written into this spec, so none blocks phase 1.

| # | Question | Default in this spec | Recommendation |
|---|---|---|---|
| OQ-2 | Can a proposal have only free items and no vertical? | No, at least one vertical | Keep. It could not be converted |
| OQ-4 | Block a card amount above MercadoPago's limit (ARS 2,000,000 per charge)? | Warn here, block at conversion | Keep |
| OQ-6 | Can the email go to more than one address or in copy? | One address, editable when sending | Keep for the first version |
| OQ-8 | Keep the "no more emails" link in proposal emails? | Yes, and the suppression list applies | Keep |
| OQ-9 | Close HOS-3250 after phase 4b and track conversion in another issue? | Closed 2026-12-26: no. The conversion is part of the MVP of HOS-3258 and HOS-3250 closes with it | - |

## 24. Linear

Tracking issue: HOS-3250. Parent epic: HOS-3258, umbrella branch
`epic/HOS-3258-acuerdos-comerciales`. Related: HOS-2211 (agreements; blocks phase 5 only) and HOS-2685 (direct
emails, reused). Only the PR that completes the issue carries `Closes HOS-3250`.

## 25. Revision history

| Date | Change |
|---|---|
| 2026-12-25 | First version. |
| 2026-12-26 | Parent epic HOS-3258 and its umbrella branch. Access by permission, not by role (P16, AC-5.4). Customer resolved at conversion, account created only by the agreement's offer (P17, AC-6.1, AC-6.7, AC-6.8). Suggested Partner line in a new proposal (P18, AC-1.11). V2 items listed. Migration numbers taken at implementation. |
| 2026-12-26 | AC-5.4 split by target: a user grant works from the next request; a role grant works after the role-permissions cache is refreshed, and any future role-grant screen or endpoint must invalidate it. |
| 2026-12-27 | The conversion columns land after the permission and agreement migrations (current identifier `0352`, after the 2026-12-30 staging integration). Section 14 names the register of panel changes. |
| 2026-12-27 | The account of a converted proposal cannot be linked or unlinked (section 11, section 12): it is refused like every other change to a converted proposal. The subject and the message of an email reject text the database cannot store. |
| 2026-12-29 | P16: only a superadministrator grants the permission, and the account of its holder is protected (HOS-4498). Current structural identifiers after the 2026-12-30 staging integration are 0347, 0348 and 0352; extras 076 are unchanged. The historical seed references were 0263 and 0264. The admin screens live under `/clientes/propuestas`; API routes are unchanged. |
| 2026-12-29 | Staging took seed 0263 (HOS-3690), so the seed migrations of this spec are 0264 and 0265; they replace the numbers of the row above. |
