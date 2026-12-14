# @repo/payments

The payments package: the only way the billing domain talks to a payment
gateway (DEC-ARCH-004, HOS-1352 unit B1).

## What is here

- **`PaymentProvider`**, the interface of the **eight capabilities** the domain
  needs, and nothing more (`B/06` §1): authorize, charge, change the amount,
  pause and resume, cancel, refund, read, notify. Prorating, scheduling a
  cancellation, applying a discount, granting a trial and ordering events are
  never asked of a provider (`NOT_ASKED_OF_THE_PROVIDER`).
- **No provider concept in the interface.** `PaymentProviderNamesNoProviderConcept`
  (`src/provider/provider-concepts.ts`) walks the whole interface at compile time
  and fails the build if any name in it carries a provider term
  (`PROVIDER_CONCEPT_TERMS`). `DetectorCatchesNestedConcepts` keeps that check
  from going vacuous.
- **Two implementations**:
  - `FakePaymentProvider`, in memory, all eight capabilities, and it **lies
    like the real one** (see "The fake lies, from a closed list" below). It is
    exported only from `@repo/payments/fake`, for tests.
  - `MercadoPagoPaymentProvider`: `authorize`, `cancel`, `changeAmount`,
    `pause`, `resume`, `refund`, authorization and charge reads, charge listing,
    authorization search, one-time payment pages
    (`requestOneTimePayment`, `readOneTimePayment`, `closeOneTimePayment`) and
    the charge search by reference (`searchCharges`) call Mercado Pago over native
    `fetch`. `charge` is deliberately rejected because recurring charges run
    on Mercado Pago's schedule. `decodeNotice` reads Mercado Pago Webhooks
    (`subscription_preapproval`, `payment` and, since HOS-2748,
    `subscription_authorized_payment`; other types are `INVALID_NOTICE`). An
    authorized-payment notice names only the charge record, so the decoder reads
    `GET /authorized_payments/{id}` and answers a `charge` notice for the payment
    the record names: the same notice the `payment` delivery decodes to, so the
    payment row is written once whichever arrives first. A record that names no
    payment yet is `INVALID_NOTICE`.
    The API route verifies the Webhooks signature. No SDK is installed.
  - **A charge's authorization link is the OR of every source** (HOS-2748):
    1. `metadata.preapproval_id`; 2. `point_of_interaction.transaction_data.subscription_id`
    (1 and 2 must agree, or the read fails closed); 3 + 4. the payment's
    `external_reference` is one of OUR subscriptions with a provider link
    (`authorizationForReference`, injected by the composition root) AND that
    preapproval's charge records (`/authorized_payments/search`) list the payment.
    3 + 4 run only when 1 and 2 name nothing and the payment does not say it is
    something else (`point_of_interaction.type` `CHECKOUT`, `operation_type`
    `card_validation`, or a zero amount). A reference that is not ours stays
    unlinked (a one-time page purchase routes as before). Our reference whose
    records do not list the payment fails the read with `incompleteRead`, so the
    notice is answered `DEFERRED` and redelivered instead of being dropped, but
    only while the payment is younger than `REFERENCE_LINK_DEFERRAL_WINDOW_MS`
    (24 h, by the injected clock). Past it the payment reads unlinked, as before
    HOS-2748, and the adapter raises a `warn` with the payment and subscription ids.
    When 1 or 2 name a link and the reference is one of ours holding a DIFFERENT
    authorization, the read fails closed exactly like 1 and 2 disagreeing.
- **Capability support, declared per provider** (`capabilitySupport`): for each
  capability, `full`, `partial` with every gap and whether our side emulates,
  degrades or blocks it, or `none`. Mercado Pago's three half-capabilities
  (pause and resume, read, notify) are declared as such, never as parity.
- **Rules every caller inherits**: an acknowledgement is not a confirmation, so
  every mutation is confirmed by re-reading by id (INV:D5); a notice carries only
  kind, id and version, never state (GUARD:G17).
- **Confirm by re-reading** (AC:B1:3): `confirmAuthorizationMutation({ provider,
  acknowledgement, sent })` re-reads the authorization by id and compares every
  field the mutation sent. A field that did not land makes it `notApplied`
  (a failed mutation), naming each such field; a field that did land is not
  hidden by one that did not.
- **Confirm creation** (AC:B3:42): `confirmAuthorizationCreation({ provider,
  authorizationId, sent })` reads the created authorization by id and compares
  its reference, amount, cadence and requested first charge instant. The
  provider's added free period is never treated as our trial state.
  `AuthorizeInput.paymentToken` carries a single-use payment token; RP1 rejects
  reuse on a second authorization.
- **A read by id carries its instant** (AC:B1:4, INV:D17): `readAuthorization`
  and `readCharge` return a `ProviderRead<T>` (`snapshot` + `readAt`). Only an
  implementation builds one (its builder is not exported, and the brand is a
  module-private symbol), stamped with the **injected** `Clock`
  (`@repo/billing-verticals-contract`): both implementations take
  `{ clock }` in their constructor and never read the system time. A decision
  takes the state through `assertFreshForAct({ read, act })`, which refuses a
  read older than the act's start (`STALE_READ`) so the act re-reads. The
  start is the decision on that subject, not the run; for an administrative
  action, its confirmation (`{ kind: 'adminAction', confirmedAt }`).

## The fake lies, from a closed list

The fake does not simulate a reasonable provider: it reproduces what the real
one was MEASURED doing (DEC-TEST-003). `src/fake/fake-lists.json` holds two
closed lists and one apart, validated at load (`FAKE_LISTS`):

- **`lies`, M1..M13 and M15**: each row has its name, the matrix rows it comes from
  (date and account) and the test that proves our code resists it
  (`defenseTest`).
- **`rules`, RP1..RP12 and RP17..RP23**: provider rules and measured behaviour.
  Rules stay on; measured behaviour can be turned off by name with a reason.
  RP21 (HOS-2728) is the one measured refusal answer of an authorization creation
  (400 plus an exact message), measured only with test credentials. The adapter maps it to
  `PaymentProviderError.authorizationRefusal` (`mercadopago-authorization-refusal.ts`):
  `PAYER_EMAIL_NOT_ACCEPTED` with `credentialMode: 'sandbox'`, and only `NOT_CREATED` with
  production credentials (the default), where it may mean the collector's configuration.
  Any other refusal stays unclassified. The in-memory fake does not tell it.
  RP22 and RP23 (HOS-3021) are measured with production credentials: `POST /preapproval`
  answers 400 `User bad request` for a payer email containing `+` (production meaning
  `PAYER_EMAIL_NOT_ACCEPTED`), and 400 `Payer is associated with a different site`
  (`code: guest_site_mismatch`, production meaning `PAYER_SITE_MISMATCH`) for an email of a
  provider account of another country. Under test credentials both read only `NOT_CREATED`.
  The fake HTTP server tells both (`payerEmailRefusal` in `fake-rules.ts`: an email with `+`,
  or at `foreign-site.invalid`), so the real adapter classifies them in tests.
  M14 and RP13..RP16 measured the Orders API and were retired with the order
  path (HOS-2179 T-7); their ids are not reused.
- **`simulations`**: network cases nobody measured (`lostResponse`,
  `networkCut`, `noticesOutOfOrder`). Not lies, never counted as such.

Four rules, held at runtime by the constructor and statically by GUARD:G15
(`scripts/check-fake-lies.ts`, `pnpm check:fake-lies`):

1. A lie not in the list cannot be told: each lie lives in ONE place of
   `src/fake/`, as `this.lying({ lie: 'M<n>' })`.
2. By default the fake tells every lie: `new FakePaymentProvider({ clock })`.
3. A test turns one off only by naming it and saying why, written in place:
    `new FakePaymentProvider({ clock, honestAbout: [{ lie: 'M8', why: '…' }] })`.
4. A measured behaviour turns off only by name and reason with
   `withoutBehaviour: [{ behaviour: 'RP7', why: '…' }]`; provider rules cannot
   be turned off. Simulations are off unless `simulate: [{ simulation, why }]`.

**What the fake tells today** (B1.4a and B3.1): the lies whose surface the
payment interface carries, M3 (a duplicate per equal request), M5 (no notice of
an amount change), M6 (notices late, repeated or never; a refund in three
deliveries and two formats; a charge once per channel), M8 (a charge lands at
minute :02 of the next hour), M10 (the broken link), M11 (an open link never
expires), M13 (the first partial refund refused as not refundable), M15 (over
HTTP only: the first charge of an authorization is served with `metadata: {}`,
no `point_of_interaction` and `operation_type: regular_payment`, as measured on
2026-12-01; renewals still name it; the domain `readCharge` keeps the link), M1 on
creation and M9 on a future first charge; and RP1 to RP9 and RP11 (RP7, RP8 and RP11 are switchable by name).
One-time payment pages (HOS-2179) follow RP18 (a page takes more than one
approved payment until it expires), RP19 (an expired page takes no payment, and
its read carries no expired flag) and, over HTTP, RP20 (the return carries the
payment, status, reference, merchant order and page ids, appended to the exact
back_url; the `/es/` seen in the EX-68 probe was Hospeda's own root redirect). The test handle
`payOnPage({ paymentPageId, outcome })` stands for the customer paying on the
page. Whether the provider honours the creation key is not measured (EX-61), so
the fake does not deduplicate by key: a repeated request opens another page.
The other rows (M2, M12; RP10, RP12) stay in the list and arrive with the units that add their surface to the interface. The fake implements M7 and RP7, RP8 and RP11.

Every delay of the fake runs on the injected clock: advance it to see a late
charge land, a late notice arrive (`FAKE_NOTICE_DELAY_MS`) or, with M11 off, an
open link expire. `takeDeliveries()` hands over the notices that are due.

## The fake as an HTTP server

Tests that need a provider-shaped HTTP boundary can import
`@repo/payments/fake-server`. `startFakeProviderServer({ provider, clock,
port?, host?, clockFile? })` accepts an already constructed
`FakePaymentProvider` and a structural clock (`now`, `advance`, `set`). The
fake's constructor remains in the test, with any `honestAbout` choice written
there as a literal with its reason. The returned server exposes its URL and
port, current provider, `useProvider`, `now`, `advanceClock`, `setClock`,
`requests`, `deliverDue` and `close`. When supplied, `clockFile` is written as
`{ "now": "<ISO>" }` at startup and after each clock change.

It also exposes `mercadoPagoDeliveries({ webhookSecret? })` to take due notices
as Mercado Pago-shaped deliveries without sending them, and
`deliverDueAsMercadoPago({ to, webhookSecret? })` to POST those deliveries to a
receiver. `deliverDue` continues to send the fake's original notice format.

| Fake delivery | Mercado Pago channel | Query | Body |
| --- | --- | --- | --- |
| `primary` authorization | Webhooks | `source_news=webhooks&data.id=<id>&type=subscription_preapproval` | Webhooks JSON with `data.id`, `version`, and measured metadata; signed with `x-signature` when a secret is supplied |
| `primary` charge | Webhooks | `source_news=webhooks&data.id=<id>&type=payment` | Webhooks JSON with `data.id`, `version`, and measured metadata; signed with `x-signature` when a secret is supplied |
| `secondary` charge | IPN | `topic=payment&id=<id>` | `{"resource":"<id>","topic":"payment"}`; unsigned |
| refund | skipped | — | — |

| Request | Fake operation | Response |
| --- | --- | --- |
| `POST /preapproval` | `authorize` then read by id | `201` resource with raw `init_point` |
| `GET /preapproval/{id}` | `readAuthorization` | serialized resource, including `free_trial` when present |
| `PUT /preapproval/{id}` with `{"status":"cancelled"}` | `cancel` then read by id | serialized resource |
| `POST /checkout/preferences` with the exact §5.1 body (strict: a `payer`, a `notification_url` or any unknown field is `400`) | `requestOneTimePayment` then read by id | `201` resource whose `init_point` is `{paymentScreenOrigin}/fake-checkout/{id}` |
| `GET /checkout/preferences/{id}` | `readOneTimePayment` | serialized resource, no expired flag (RP19) |
| `PUT /checkout/preferences/{id}` with `expiration_date_to` at or before now | `closeOneTimePayment` then read by id | serialized resource; any other update is `400` |
| `GET /fake-checkout/{id}` | the fake payment screen (no `Authorization` needed) | HTML with approve and reject buttons; fatal screen once expired |
| `POST /fake-checkout/{id}/pay?outcome=approved\|rejected` | `payOnPage` | approved: `302` to the return link with the RP20 parameters; rejected: the screen again, to retry |

Every route but the fake payment screen requires a non-empty `Authorization: Bearer …` header. This
subpath is test-only; it is not exported from the package root.

**Reaching the fake payment screen.** The approval link must be `https:` (`sanitizeApprovalUrl`
refuses anything else, and it is not loosened for tests), while this server speaks plain http. So
the `init_point` advertises an https origin, `paymentScreenOrigin`: a bare https origin passed to
`startFakeProviderServer`, `https://payments-fake.invalid` by default (any other value refuses to
start). The screen itself is served at the same path on `server.url`. A browser test reaches it in
one of two ways:

- pass a real https origin that proxies to `server.url`; or
- intercept the advertised origin and forward each request to `server.url` with the same path and
  query, without following redirects, so the `302` back to the site reaches the browser. With
  Playwright: `page.route(`${DEFAULT_FAKE_PAYMENT_SCREEN_ORIGIN}/**`, ...)`, rewriting the URL and
  calling `route.fetch({ url, maxRedirects: 0 })` before `route.fulfill({ response })`. The screen's
  forms post to relative paths, so the same interception covers approve and reject.

## The approval link is shown only sanitized

`authorize` returns `approvalUrl`, the provider-hosted page where the customer
grants the permission. The provider hands it back broken (EX-37: an
`activation=true` parameter opens a "page does not exist" screen), so outside
this package it is read ONLY through `sanitizeApprovalUrl(result)`, which
refuses anything that is not an absolute `https:` URL (`ApprovalUrlRejectedError`)
refuses a link carrying credentials (`https://trusted@other/…`), and removes
every `activation` parameter (name matched case-sensitively, as EX-37 measured
it), keeping the other query pairs byte for byte. Show its `url`, never the raw
field.

**The name `approvalUrl` is reserved outside this package.** GUARD:G10 fails on
the bare name anywhere outside `packages/payments` except inside the parentheses
of `sanitizeApprovalUrl(…)`: a member read, a destructuring, an object key, and
type positions too (an interface property, a Zod schema key, a response type).
Name your own field something else, e.g. `checkoutUrl`.

GUARD:G10 (`scripts/check-approval-url-sanitized.ts`) fails CI on any other
read outside `packages/payments`, and on any code outside it that names the
provider's own link field. Its siblings guard the rest of what an authorization
sends: GUARD:G9 (`check-reason-is-copy.ts`, the `reason` is customer copy, never
an identifier) and GUARD:G11 (`check-no-provider-trial.ts`, no trial-request
field where an authorization is built).

## The probe manifest

`src/probes/probes.json` is the versioned list of provider subject ids that
belong to a live measurement, which the cutover must leave alone. It is **pure
data**, born as `{ "ids": [] }`, and has two readers:

- production code imports `PROBE_MANIFEST` from this package; the module
  validates the file with `ProbeManifestSchema` at load, so a missing or
  malformed manifest fails the build or the start, never empties the list;
- the cutover script (U3) reads the JSON **by path**:
  `packages/payments/src/probes/probes.json` (`PROBE_MANIFEST_PATH`).

**Do not move or rename that file**: the second reader depends on the path.

## Boundaries

- No dependency on any app, nor on the verticals half (that direction is
  GUARD:G14's).
- No legacy billing library, anywhere in the repo: GUARD:G16
  (`scripts/check-payments-boundary.ts`, `pnpm check:payments-boundary`).
- The gateway's SDK (`mercadopago`, `@mercadopago/*`) is imported only under
  `src/adapters/` (never in the fake) and declared only in this package's own
  `package.json`: GUARD:G12 (`scripts/check-sdk-outside-adapter.ts`,
  `pnpm check:sdk-outside-adapter`).
- No decision comes out of a notice without re-reading by id: GUARD:G17
  (`scripts/check-decision-rereads-by-id.ts`, `pnpm check:decision-rereads-by-id`).
  (a) a notice receiver reads only kind, id and version; (b) a decision takes
  the provider's state only as a `ProviderRead` through `assertFreshForAct`;
  (c) nothing reads the notification table.
- Internal `@repo/*` packages are allowed when avoiding them is not simple.
- No table: the package declares no schema and depends on no database layer.
