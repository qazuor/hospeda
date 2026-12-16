# Addendum HOS-3101 + HOS-3102: referral program visibility and WhatsApp share

Implemented together in one branch and one PR (owner decision). This addendum only records design and decisions; `spec.md` is untouched.

## Scope

- HOS-3101: an invitation where the customer already is (Mi Cuenta home, confirmed-payment screen, credited-payment mail).
- HOS-3102: a «Compartir por WhatsApp» link on the referrals page.

## Design

### `GET /referrals/me` now carries `enabled`

- Schema (`my-referrals.schema.ts`): `{ eligible: false, enabled: boolean }` and `{ eligible: true, enabled: true, ... }`. An eligible answer is always `enabled: true`, because a disabled program has no eligible users; the schema rejects `eligible: true, enabled: false`.
- Service (`getMyReferrals`): a missing or disabled program answers `{ eligible: false, enabled: false }`. A user without a paying title or running trial, with the program on, answers `{ eligible: false, enabled: true }`.
- No route change: no new route, so the route manifest does not change. No migration, no seed change.
- The existing referrals page keeps its locked state for any `eligible: false`.

### One island, two mounts: `ReferralInviteCard`

`apps/web/src/components/account/referrals/ReferralInviteCard.client.tsx`, built on `ContentCard` + `LinkButton` of the Mi Cuenta UI kit.

- Reads `referralsApi.getMine()` in the browser, so the pages stay session-blind.
- Renders **nothing** while loading, on a failed or thrown read, for `eligible: false`, and for `enabled: false`. It is an invitation, not a state, so there is no skeleton or error (no layout jump for the many users who never see it).
- Shows only when `enabled && eligible`. It checks both although the schema already implies it.
- Headline `account.referrals.invite.title_one|_other`; the month count comes from `program.rewardMonths` in the response (G7). The `_one` form reads «un mes gratis» as the owner worded it.
- Variants: `home` (mounted in `mi-cuenta/index.astro`, `client:idle`, under «Para atender») and `afterPayment` (a different supporting sentence).

### After the first credited payment

The page the payer lands on after MercadoPago is `/mi-cuenta/suscripcion/`, whose `SubscriptionReturn` island owns the return screen. The card is mounted inside its `confirmed` view with `variant="afterPayment"`. It is hidden while the server card is a stale snapshot (`staleCard`), so it never competes with the one automatic page reload.

It shows on every confirmed return, not only the very first payment. The eligibility read decides who sees it; a "first payment only" rule would need server state the session-blind page cannot read. Decision: accept this, as the card is a single quiet block.

### Billing email

The mail sent on a successful charge is `billing.payment-credited` (`PaymentCredited`, rendered by the outbox renderer). `payment-success.tsx` is the legacy direct-send template and was left alone.

- `PaymentCredited` takes an optional `referralCta: { baseUrl, rewardMonths }` and renders one line linking to the literal `` `${baseUrl}/es/mi-cuenta/referidos/` `` (the email-link-targets guard matches this shape).
- Locale: this mail is Spanish-only today and its payload has no locale, like its sibling receipt link (`/es/mi-cuenta/recibos/...`). So the literal is `/es/`, not `/${locale}/`. When the mail gets a locale, the segment follows it.
- Program disabled: the renderer receives a `readReferralProgram` port (`ReferralProgramReader`) that resolves `null` while the program is disabled, so the line is skipped. The API composition root injects a `@repo/db` reader (`referralProgramModel.getProgram()`); the admin email preview injects a fake so it never reads the database.
- A failing reader drops the line and still sends the receipt.
- Only subscription receipts carry it; add-on receipts do not (the invitation is about the plan, one extra line per mail is enough).
- The month count is read from the program row (G7), not written in the template.

### WhatsApp share (HOS-3102)

- `lib/referrals/whatsapp-share.ts`: `buildWhatsAppShareUrl({ message, link })` returns `https://wa.me/?text=` + `encodeURIComponent(message + ' ' + link)`.
- `ReferralsPanel` renders a `LinkButton` with `external` (so `target="_blank"` and `rel="noopener noreferrer"`) next to Copy and the `navigator.share` button. The WhatsApp link shows with and without `navigator.share`; the system share button keeps its feature check.
- Icon: `WhatsappIcon` from `@repo/icons` (already existed). No inline SVG.
- Copy: `account.referrals.whatsapp` and `account.referrals.whatsappMessage`, es/en/pt.

## i18n

New keys in `account.referrals` (es, en, pt): `whatsapp`, `whatsappMessage`, `invite.title_one|_other`, `invite.description`, `invite.descriptionAfterPayment`, `invite.cta`.

## Decisions

1. `enabled` added to the schema and service instead of a new endpoint (the issue asked for it if missing).
2. Card shows on every confirmed return, not only the first payment (see above).
3. Email invitation on `billing.payment-credited` for subscription receipts only, `/es/` literal, program read through an injected port.
4. No new help article: the change adds no page. The referrals page keeps its existing help anchors.

## Tests

- Schema: `enabled` required on the ineligible answer, never `eligible: true` with `enabled: false`.
- Service: `enabled: false` for a missing or disabled program; `enabled: true` for an ineligible payer.
- API route: payload with `enabled`.
- Island: eligible, not eligible, program disabled, loading, failed read, thrown read, month count from the API, afterPayment copy, en link.
- `SubscriptionReturn`: the card mounts only in the confirmed view and not on a stale snapshot.
- Panel: WhatsApp link with and without `navigator.share`, target and rel, the built URL and its encoding (es/en/pt); util test for reserved characters.
- Mail: line present when enabled, month count from the program, absent when disabled, when the reader throws, when no reader is given, and on add-on receipts.
