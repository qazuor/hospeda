---
title: A signup Mercado Pago refuses to create offers the fix in place
linear: HOS-2728
statusSource: linear
created: 2026-12-06
type: fix
areas:
  - api
  - web
  - billing
smoke:
  - status-needs-smoke-staging
---

# A signup Mercado Pago refuses to create offers the fix in place

## 1. Summary

When Mercado Pago answers a 4xx to the creation of a signup's authorization (S1, `POST /preapproval`),
Hospeda now keeps why, and both the signup screen and the Mi suscripción card offer the fix where
the person already is. Before this change, the signup said something vague, and the card offered
only WhatsApp.

## 2. Findings (verified before writing)

### 2.1 What happened before this change

- **Signup.** A 4xx from the provider becomes `422 PROVIDER_REJECTED`
  (`apps/api/src/routes/billing-subscription/index.ts`). The web shows
  `billing.checkout.signup.rejection.providerRejected` and «Intentar de nuevo». It blames the email
  whatever the cause.
- **A retry with another email already works on the same row.** S1 stores the refused creation in
  the idempotency key as `{outcome:'REJECTED_BY_PROVIDER', code:'REJECTED'}`.
  `isRecreatableCreationResult` lets the next start mint a new key on the SAME row
  (`mintKeyAfterRejectedCreation`, HOS-1732) and update `declaredPayerEmail`. No second
  subscription appears.
- **Mi suscripción.** The row stays `PENDING_AUTHORIZATION` with no provider link.
  `buildPendingAuthorization` answers `unavailable`, and `resolvePendingAttemptCancellability`
  refused a row without a link (`PREVIOUS_ATTEMPT_IN_PROGRESS`). So the card was not cancellable
  and showed only the WhatsApp line. The person was stuck until the window expired.

### 2.2 Measured provider messages

- Only one rejection message is measured. It is `HTTP 400`
  `{"message":"Both payer and collector must be real or test users","status":400}`.
- It was seen in the api-staging logs:
  - on 2026-11-30, in the HOS-2726 diagnosis;
  - again on 2026-12-06 at 00:22 and 00:24 UTC (subscription `58c4d4ac…`, `POST` answered 422).
    A later 201 came after the person changed the email.
- Production logs only start on 2026-12-04 and hold no rejection.
- The message is recorded as rule `RP21` in `packages/payments/src/fake/fake-lists.json` (measured
  rows EX-75, watched by hand). It is also row `EX-75` of
  `.specs/HOS-1352-billing-verticals-redesign/docs/06-mp-validation-matrix.md`.
- What it means: it was measured ONLY with test credentials, where the payer was a real email
  and not a test user. There it means **the payer email was not accepted**. With production
  credentials it was never measured, and the same message may mean the collector's own
  configuration, so there it only means **nothing was created**.

## 3. Design

### 3.1 Classification (fails closed)

- The adapter (`mercadopago-authorization-refusal.ts`) classifies only a **measured answer**:
  the measured HTTP status (400) AND the exact message.
- What it sets depends on the credentials the adapter runs with (`credentialMode`, set at the
  composition root from `HOSPEDA_MERCADO_PAGO_SANDBOX`; omitted, `production`):
  - `sandbox`: `authorizationRefusal = 'PAYER_EMAIL_NOT_ACCEPTED'`;
  - `production`: `authorizationRefusal = 'NOT_CREATED'`. It is a definitive "nothing was
    created", but the payer is told only the generic message.
- Any other 4xx (a 409 included) keeps `REJECTED` with no refusal. The service and the web read
  that as `CREATION_FAILED`, with a generic message that blames nothing.
- No cause is ever inferred from an answer that is not measured, nor in a mode it was not
  measured in.

### 3.2 Storage and contract

- **Storage.** The rejected creation key stores
  `{outcome:'REJECTED_BY_PROVIDER', code:'REJECTED', refusal?:'PAYER_EMAIL_NOT_ACCEPTED'|'NOT_CREATED'}`.
  Old rows without `refusal` still parse.
- **S1's 422.** It keeps `reason: PROVIDER_REJECTED` and adds
  `details.cause: PAYER_EMAIL_NOT_ACCEPTED | CREATION_FAILED`. This is documented in
  `apps/api/docs/error-contract.md`.
- **Own-subscriptions read.** `pendingAuthorization.rejection` gives `{cause, payerEmail,
  billingOptionId}`. It is present only when the newest creation was refused (or throttled) and
  the window is still open (`SignupRejectionCauseSchema`, `@repo/schemas`).

### 3.3 Cancelling a refused creation (S40)

- `resolvePendingAttemptCancellability` now accepts a row with no provider link only when its
  newest creation was refused with a **measured** answer (`refusal` stored, either value): a
  definitive "nothing was created".
- `cancelPendingAttempt` abandons that row without reading or cancelling anything at the provider,
  because nothing exists there.
- An **ambiguous** refusal (an unmeasured 4xx such as a 409, or a 429) may have left something at
  the provider under our reference. S40 refuses it with `409 PREVIOUS_ATTEMPT_IN_PROGRESS` and
  makes no provider call; the person retries instead (S1 recreates on the same row). Searching
  the provider was not chosen: `searchAuthorizations` is not a source of truth and its only
  declared caller is the creations sweep (G17).
- The ambiguity belongs to the ROW, not to one key. When a measured refusal is stored after an
  earlier creation on the same row was refused ambiguously (409, then a retry answered RP21), the
  new result carries `ambiguousEarlier: true` (`hasEarlierAmbiguousCreation` scans every
  `PREAPPROVAL_CREATE` key of the row). `isDefinitiveCreationRefusal` treats it as not definitive,
  so S40 and the card's `cancellable` flag read the same state and both keep refusing until
  reconciliation (the creations sweep) settles the row.
- **Lookup inputs.** Every refused or throttled creation also stores the `payerEmail` it was sent
  with. A same-row retry overwrites the row's declared email, so this is the only place an
  earlier creation's email survives. It is a search input only, never the payer's identity. The
  external reference needs no copy: it is always the subscription id.
- **The creations sweep** searches the current email plus the stored email of every unresolved
  creation (an unmeasured rejection or a throttle; a measured refusal created nothing and is not
  searched). Each search settles on its own, so a failed one never discards a hit from another. It
  merges the hits by provider id and still re-reads the winner by id before it links (G17). With no
  verified candidate and a failed search, the row fails and stays due: it is never read as absence
  and never recreated.
- **Logs.** A failed write of a creation key's result is replaced by an `INTERNAL_ERROR` that keeps
  the operation and the SQLSTATE only, because the driver error carries the bound result and its
  payer email.
- **Window expiry** still abandons an unlinked card row locally: there is no provider id to read or
  cancel. An empty search is not proof of absence, so when the row has an unresolved creation, the
  abandonment is captured to Sentry (`logger.error` with `capture: true`, which is how billing
  escalates what needs a person). A provider object that surfaces later still enters through the
  existing unknown-authorization path (`handleUnknownAuthorization`), which links it to the row by
  reference. A reconciliation mark was not used: its reasons are the closed MOT catalog, and adding
  one is an owner decision.
- Inside the row lock it re-reads the newest key BEFORE comparing the link. A retry (S1) mints
  its key under the same lock. If a retry got in first (still running, or already finished with
  its link attached), the cancel loses with `409 PREVIOUS_ATTEMPT_IN_PROGRESS`.
- A row WITH a link is unchanged: it still reads the provider and refuses `COMMITMENT_TAKEN`
  unless the read is `pending` or `cancelled` (HOS-2767 AC-4).

### 3.4 Web

- **Signup, email case.** The form comes back with the email field open, focused and described by
  a note. «Continuar» starts the same option again, so S1 recreates the row.
- **Signup, other case.** The rejection uses the generic message and «Intentar de nuevo».
- **Mi suscripción, email case.** The card names the refused email and offers a field plus
  «Probar de nuevo». The retry calls `retryCheckout` with the stored `billingOptionId` and the
  typed email, then redirects to Mercado Pago.
- **Mi suscripción, other case.** The card offers «Probar de nuevo» with the declared email (it
  asks for one if none is stored), and «Cancelar este intento» only when S40 accepts it (a
  measured refusal under production credentials); for an ambiguous refusal it offers the retry
  and WhatsApp, with its own copy (`failedBodySupport`) that never mentions cancelling.
- **In both card cases.** WhatsApp stays as extra help. The pages stay session-blind: the state is
  read by the account island. i18n is complete for es, en and pt.

## 4. Out of scope

- Measuring other provider rejection messages. Each new one is a new `RP` row and a new
  `MEASURED_AUTHORIZATION_REFUSALS` entry.
- Asking the provider for a trial (G11): untouched.

## 5. Tests

| Test | What it proves |
|---|---|
| `TEST:2728:1/2` (payments) | Status plus exact-message classification per credential mode; unknown answers and 409s left unclassified |
| `TEST:2728:12` (api) | The composition root passes the credential mode from `HOSPEDA_MERCADO_PAGO_SANDBOX` |
| `TEST:2728:13` (service-core, integration) | An ambiguous refusal is refused by S40 with no provider call |
| `TEST:2728:14` (service-core, integration) | 409 then RP21 on the same row: the result keeps `ambiguousEarlier` and S40 still refuses with no provider call |
| creations sweep (service-core, integration) | 409 under email A, then RP21 under email B: both emails searched, the preapproval under A re-read by id and linked; a measured refusal's email is not searched |
| window expiry (service-core, integration) | An unlinked row with an unresolved creation is abandoned and captured; a measured refusal is abandoned without capture |
| `TEST:2728:3` (service-core, integration) | The refusal is stored on the key |
| `TEST:2728:4` (service-core, integration) | S40 abandons a measured refusal with zero provider calls, answers `ALREADY_ABANDONED` on repeat, and loses to a retry that minted a key (before the gate, between gate and lock, and finished with its link) |
| read-own-plan-state unit tests | `rejection` cause, payer email and option, that the row is cancellable, and that `ambiguousEarlier` makes both the gate and the card non-cancellable |
| `TEST:2728:5/6` (api) | `details.cause` on the 422, and `rejection` survives the response schema |
| `TEST:2728:7/8` (web) | The signup cause mapping, and the form coming back to the field |
| `TEST:2728:9/10/11` (web) | The card view and both card variants |

## 6. Smoke (staging)

This needs `status-needs-smoke-staging`, because the measured message only exists against the real
Mercado Pago sandbox. The script is in the implementation report and in the PR description.
