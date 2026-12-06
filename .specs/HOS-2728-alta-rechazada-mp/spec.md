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
- What it means: the payer email is not an account the provider accepts for this collector. In
  sandbox it is a real email against test credentials. It is classified as **the payer email was
  not accepted**.

## 3. Design

### 3.1 Classification (fails closed)

- The adapter (`mercadopago-authorization-refusal.ts`) sets
  `PaymentProviderError.authorizationRefusal = 'PAYER_EMAIL_NOT_ACCEPTED'` only on an **exact**
  match of a measured message.
- Any other 4xx keeps `REJECTED` with no refusal. The service and the web read that as
  `CREATION_FAILED`, with a generic message that blames nothing.
- No cause is ever inferred from text that is not measured.

### 3.2 Storage and contract

- **Storage.** The rejected creation key stores
  `{outcome:'REJECTED_BY_PROVIDER', code:'REJECTED', refusal?:'PAYER_EMAIL_NOT_ACCEPTED'}`. Old rows
  without `refusal` still parse.
- **S1's 422.** It keeps `reason: PROVIDER_REJECTED` and adds
  `details.cause: PAYER_EMAIL_NOT_ACCEPTED | CREATION_FAILED`. This is documented in
  `apps/api/docs/error-contract.md`.
- **Own-subscriptions read.** `pendingAuthorization.rejection` gives `{cause, payerEmail,
  billingOptionId}`. It is present only when the newest creation was refused (or throttled) and
  the window is still open (`SignupRejectionCauseSchema`, `@repo/schemas`).

### 3.3 Cancelling a refused creation (S40)

- `resolvePendingAttemptCancellability` now accepts a row with no provider link when its newest
  creation key is complete and recreatable.
- `cancelPendingAttempt` abandons that row without reading or cancelling anything at the provider,
  because nothing exists there.
- Inside the row lock it re-reads the newest key. A retry (S1) mints its key under the same lock.
  If a retry got in first, the cancel loses with `409 PREVIOUS_ATTEMPT_IN_PROGRESS`.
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
  asks for one if none is stored) and «Cancelar este intento».
- **In both card cases.** WhatsApp stays as extra help. The pages stay session-blind: the state is
  read by the account island. i18n is complete for es, en and pt.

## 4. Out of scope

- Measuring other provider rejection messages. Each new one is a new `RP` row and a new
  `MEASURED_AUTHORIZATION_REFUSALS` entry.
- Asking the provider for a trial (G11): untouched.

## 5. Tests

| Test | What it proves |
|---|---|
| `TEST:2728:1/2` (payments) | Exact-match classification, unknown messages left unclassified |
| `TEST:2728:3` (service-core, integration) | The refusal is stored on the key |
| `TEST:2728:4` (service-core, integration) | S40 abandons a refused creation with zero provider calls, answers `ALREADY_ABANDONED` on repeat, and loses to a retry that minted a key |
| read-own-plan-state unit tests | `rejection` cause, payer email and option, and that the row is cancellable |
| `TEST:2728:5/6` (api) | `details.cause` on the 422, and `rejection` survives the response schema |
| `TEST:2728:7/8` (web) | The signup cause mapping, and the form coming back to the field |
| `TEST:2728:9/10/11` (web) | The card view and both card variants |

## 6. Smoke (staging)

This needs `status-needs-smoke-staging`, because the measured message only exists against the real
Mercado Pago sandbox. The script is in the implementation report and in the PR description.
