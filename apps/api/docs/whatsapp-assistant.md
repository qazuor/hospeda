# WhatsApp assistant (HOS-2185)

The WhatsApp assistant lets a Hospeda owner ask about their listings and act on
them from a WhatsApp chat. It is a second channel over the same tool layer as the
[MCP server](mcp-server.md): the model runs with the linked owner's own actor and
the same tools, and every write waits for the owner's tap on an Enviar / Cancelar
button.

- Spec: `.specs/HOS-2185-whatsapp-assistant/spec.md`.
- Routes: [route-architecture.md](route-architecture.md#whatsapp-assistant-routes-hos-2185).
- Crons: `whatsapp-inbound-recovery` and `whatsapp-message-retention` in
  [cron-system.md](cron-system.md).
- Code: `apps/api/src/whatsapp/` (channel, linking, gate, agent, processing,
  reporting), `apps/api/src/routes/whatsapp-assistant/` and
  `apps/api/src/routes/webhooks/whatsapp.ts`.

## Contents

- [Pipeline](#pipeline)
- [Design decisions](#design-decisions)
- [Linking a phone](#linking-a-phone)
- [Number linked to another account](#number-linked-to-another-account)
- [Confirmation flow](#confirmation-flow)
- [Environment variables](#environment-variables)
- [Pilot allowlist](#pilot-allowlist)
- [Quotas and metering](#quotas-and-metering)
- [Security properties](#security-properties)
- [Meta setup](#meta-setup)
- [Still unverified against real Meta](#still-unverified-against-real-meta)
- [Runbook](#runbook)
- [Staff cost report](#staff-cost-report)

## Pipeline

```text
Meta Cloud API
  -> POST /api/v1/webhooks/whatsapp      verify X-Hub-Signature-256 over the RAW body
  -> ingest (channel/ingest.ts)          idempotent insert on wamid, delivery-status callbacks
  -> whatsapp_inbound_message            status pending
  -> processor (processing/inbound-processor.ts)
       claim under a 5 minute lease, mark as read
       non-text, non-button message  -> fixed "only text" reply
       linking (linking/)            -> link code or unlinked sender, answered here
       conversation (agent/)
         button tap                  -> resolve Enviar / Cancelar, NO model, NOT counted
         text                        -> gate (pilot, plan, quota)
                                     -> agent with history and tools (every step metered)
                                     -> write tool call -> preview + Enviar / Cancelar buttons
                                     -> reply sent, turn stored, ONE interaction counted
  -> whatsapp_outbound_message           ledger; status callbacks update it
```

Steps in order, with where each lives:

1. **Webhook.** The handshake `GET` answers regardless of the flag. The `POST` reads
   the raw body, verifies the HMAC and only then hands the body to ingestion.
2. **Ingest.** A verified body is parsed and each message is inserted idempotently on
   `wamid`, so a Meta redelivery is a no-op. Delivery-status callbacks update the
   outbound rows. The ids of the NEWLY inserted rows are dispatched fire-and-forget.
   With the flag off nothing is parsed or stored.
3. **Processor.** Takes a lease on the row (5 minutes), marks the message as read and
   dispatches it. It never throws: a lost claim does nothing, and a thrown port error
   leaves the row `processing` so the lease expires and the recovery cron retries it.
4. **Linking.** Handles a link code and answers an unlinked sender (see below). When
   it did not handle the message, the conversation port takes over.
5. **Buttons.** A button reply goes to the confirmation resolver. The model is never
   called for it and its text is never given to the model, not even when the payload
   is missing.
6. **Gate.** For a text of a linked user: pilot allowlist, then entitlement and quota
   (see [Quotas and metering](#quotas-and-metering)).
7. **Agent.** Runs with the last 20 stored messages and the tools the user may use,
   up to 8 model steps. Every step is metered under `whatsapp_assistant_step`.
8. **Preview and confirm.** A write tool call stores a pending action and sends the
   preview with its buttons; nothing executes yet.
9. **Reply.** The answer is sent, the turn is stored and the 80% warning, when the
   gate asked for it, goes last.
10. **Meter.** ONE `ai_usage` row (feature `whatsapp_assistant`, zero tokens) counts
    the interaction. It is written only after the answer left.

Failure model:

- The agent failing, hitting a cost ceiling, ending with no text, or being blocked by
  the injection guard is ANSWERED with a friendly text and is not an interaction.
- Once the agent ran, nothing is thrown: its steps are metered and a write tool may
  already have stored a pending action and sent its confirmation buttons, so a
  recovery pass would repeat them. A final reply that cannot be delivered (any
  reason) is logged and finishes the row uncounted and unstored. Only a failure
  BEFORE the agent (gate, actor, history) leaves the row for the recovery cron. A
  delivered `confirmation` counts as the answer to its inbound row.
- A banned or soft-deleted user keeps a live link, but gets silence: the actor is
  resolved through the same active-account check as the MCP bearer token, and no gate,
  model or tool runs.
- A recovered turn whose 24 hour window already closed finishes uncounted, with no
  model call.
- **One turn is bounded.** The row lease has no renewal, so the agent run has a global
  timeout (90 seconds) and the lease is 5 minutes (at least 3x the timeout, leaving the
  margin for the gate, sends and storage). Past the timeout the loop stops at its next
  step boundary (no further model step or tool call) and the user gets the failure
  copy. This is what keeps the recovery cron from starting a parallel turn on a row
  that is still running.
- After the answer left, a failure to store the history or to count is logged and
  never thrown: a retry would send the answer twice.
- The recovery cron retries `pending` rows and rows stuck under an expired lease, up
  to 5 attempts. Past the cap the row is marked `failed` and ONE apology is sent if
  the 24 hour window is still open.
- Logs carry ids and counts only, never message bodies or phone numbers.

## Design decisions

How the spec's open questions were resolved in the implementation:

| Question | Resolution |
|---|---|
| OQ-1: where the agent's tool calls are stored | On the assistant row of `ai_messages` (`tool_calls` column, `channel = 'whatsapp'`). One rolling `ai_conversations` row per linked user with `feature = 'whatsapp_assistant'`. |
| OQ-3: pending actions and link codes | Postgres tables (`whatsapp_pending_action`, `whatsapp_link_code`), pruned by the retention cron. Redis holds only the link-attempt counter and the once-per-window reply gates, and both fall back to a per-process map without Redis. |
| OQ-4: Meta service-message price | Not stored anywhere: staff pass it as the `metaMessagePriceMicroUsd` query parameter of the cost report. |
| OQ-5: `reply_inquiry` confirmation token | The WhatsApp channel uses the fixed client id `channel:whatsapp`. The pending action stores the step-1 token, so Enviar runs step 2 without weakening the MCP contract. |
| OQ-6: durable inbound processing | Fire-and-forget from the webhook plus the `whatsapp-inbound-recovery` cron. It does not ride on the `integration_event` relay. |

Other decisions worth knowing:

- Flag off stores nothing: a disabled feature does not accumulate phone numbers and
  message text.
- A body that does not parse is logged and swallowed. Only a storage failure answers
  500, which makes Meta redeliver.
- Linking never writes `users.contact_info`.

## Linking a phone

The owner asks for a code in the panel (`POST .../link-code`), then sends it from the
phone they want to link. The webhook binds the sender number to that user.

- Code format `HOS-XXXX-XXXX` over an alphabet with no look-alike characters (no `0`,
  `O`, `1`, `I`, `L`). The code travels prefilled in the `wa.me` link, so its length
  costs the user nothing.
- Valid 15 minutes, single use. Asking for a new code invalidates the earlier pending
  one. Only the sha256 hash of a code is stored, and the lookup is an atomic
  conditional update in the database.
- An unlinked sender may try 5 codes per hour. The attempt is counted BEFORE the lookup
  so concurrent messages cannot all slip past the cap.
- A stranger (an unlinked number, or a sender over the attempt cap) is answered at most
  once per window (24 hours for the unlinked notice, 1 hour for the cap notice), so the
  channel cannot be used to farm replies or to probe the linking flow.
- Phone numbers are normalised to E.164 before comparing. Argentine mobiles written as
  `+54 9 11 ...`, `011 15 ...` or `54 11 15 ...` all become `+549<area><number>`, where
  area plus number is always 10 digits.
- Unlinking (`DELETE .../link`) sets `revoked_at` and keeps the row as history. A link
  is the user's consent record: the retention cron never deletes it.
  Since HOS-2939 the unlink also records the user in `revoked_by` (`revoked_kind =
  'USER'`) and closes any open review request for that number as `SUPERSEDED`.

## Number linked to another account

HOS-2939. A link conflict gets one of two answers, and neither names the other account:

- **The number is linked to another account** (`conflictsOn: 'phone'`). The bot
  answers `linkPhoneConflict` with one reply button, «Pedir revisión»
  (`wa_link_review:request`). This also happens when an ALREADY linked number sends a
  valid code of a DIFFERENT account. The code is read with `findPendingByHash`, which
  does not consume it. Any other message from a linked number still goes to the
  conversation.
- **The account already has a number** (`conflictsOn: 'user'`). The bot answers the
  text `linkUserConflict` with no button. The fix is to unlink from the panel.

The tap opens a request (`whatsapp_link_review_request`, keyed by the NUMBER, the
sender of the tap). The server revalidates everything and the visible answer is the
same in every case, so it is no oracle:

- one open request per number (partial unique index on `PENDING`);
- at most 3 requests per number in 30 days;
- no new request for 7 days after a rejection;
- if the number is no longer linked, the bot says to send a new code instead.

The request stores the requester's account when the conflicting code was still valid
(D-6). The conflict step remembers the code hash per number in Redis (or memory) for
the code's TTL, and the tap reads it back. The tap acknowledgement goes out at most
once per number every 10 minutes. Extra taps still run the rules but get no reply,
so taps cannot be used to farm outbound messages.

An admin with `whatsapp.linkReview.manage` (SUPER_ADMIN and ADMIN, HOS-4498) resolves it in
the panel (AI → WhatsApp link reviews), always with a reason of 10 to 500 characters:

- **Revoke.** In one transaction under a row lock, the number's CURRENT active link is
  revoked (`revoked_by`, `revoked_reason`, `revoked_kind = 'ADMIN'`) and the request
  becomes `REVOKED`. If the owner already unlinked, the request becomes `SUPERSEDED`
  and the call answers 409 `LINK_REVIEW_NOT_PENDING`.
- **Reject.** The link stays and the request becomes `REJECTED`.

After the commit:

- the number is told on WhatsApp if its 24 h window is open
  (`requester_notified_at` is set);
- otherwise the notice stays owed and the bot delivers it once, on the number's next
  message;
- the requester's account gets an email when known;
- on revoke, the old account gets an informative email with no requester data;
- an audit entry `whatsapp.link_review.resolved` records the ids, never the number.

The admin's reason is internal. Neither the bot nor the emails ever show it.

## Confirmation flow

A write tool call from the model NEVER runs the tool.

1. The tool adapter validates the input and the preview builder
   (`agent/write-preview-builders.ts`) builds the preview text from that exact
   validated input, never paraphrased.
2. A pending action (10 minute TTL) stores the input, and for the two-step tools
   (`reply_inquiry`, `reply_review`, `create_listing`, the benefit-usage answers) also the single-use
   step-1 token. The preview step makes the only handler call a preview ever makes,
   and only for those tools.
3. The preview goes out with Enviar / Cancelar buttons that reference the pending
   action. If the buttons cannot be delivered the pending action is discarded, so
   nothing can be confirmed unseen.
4. A tap is resolved by `agent/confirmation-resolver.ts` without the model. The action
   is claimed with one conditional update, so a double tap or a redelivery cannot
   execute twice. Another user's tap, an unknown id and an expired one all read as
   "venció" and leak nothing. Cancelar claims the action as cancelled and stops. Enviar
   runs the STORED input, and content rules run again inside the tool. The success
   text is `actionSent`, except for the tools in `agent/success-copy.ts`: a
   `reply_review` the content filter held says it is under review, not "ya está hecho".

A rejected preview (content rules, target not found, a write tool with no builder)
stores nothing and sends no buttons.

## Environment variables

The assistant has eight variables. All are optional in the schema and registered in
`packages/config` (features category, `api` only). The assistant needs the first six to
work.

| Variable | Secret | Purpose |
|---|---|---|
| `HOSPEDA_WHATSAPP_ASSISTANT_ENABLED` | no | Master switch, default `false`. Off: protected routes answer 404, the webhook still answers the handshake and 200 to POSTs, nothing is stored, processed or sent. |
| `HOSPEDA_WHATSAPP_ACCESS_TOKEN` | yes | Permanent System User token used to send messages. Never the 24 hour temporary token. |
| `HOSPEDA_WHATSAPP_PHONE_NUMBER_ID` | no | Phone number ID (not the phone number) of the number that sends and receives. |
| `HOSPEDA_WHATSAPP_APP_SECRET` | yes | Meta app secret that verifies `X-Hub-Signature-256`. Unset makes every webhook POST answer 500. |
| `HOSPEDA_WHATSAPP_VERIFY_TOKEN` | yes | Token Meta echoes in the handshake `GET`; the API answers the challenge only when it matches. |
| `HOSPEDA_WHATSAPP_GRAPH_API_VERSION` | no | Graph API version, format `vNN.N`, default `v27.0`. Pinned so a Meta bump is deliberate. |
| `HOSPEDA_WHATSAPP_DISPLAY_PHONE` | no | Public number in E.164 (`+<country><number>`), used to build the `wa.me` link and, formatted for people, the `assistantPhone` that the link-code and link-status endpoints answer so the panel shows the number as text (HOS-3236). Optional: without it the link endpoint still answers the code, with `waMeUrl: null` and `assistantPhone: null`, and the panel shows no number. |
| `HOSPEDA_WHATSAPP_PILOT_USER_IDS` | no | Comma-separated user UUIDs of the pilot. See [Pilot allowlist](#pilot-allowlist). |

`PUBLIC_HOSPEDA_WHATSAPP_CHANNEL_URL` (web) is the invite URL of the public broadcast
channel and has nothing to do with the assistant.

Operational rules:

- **A blank WhatsApp variable is read as unset.** `HOSPEDA_WHATSAPP_ACCESS_TOKEN`,
  `_PHONE_NUMBER_ID`, `_APP_SECRET`, `_VERIFY_TOKEN`, `_DISPLAY_PHONE` and
  `_PILOT_USER_IDS` accept an empty value (Coolify keeps the key), so a cleared variable
  never breaks API boot, with the flag on or off. A blank `_GRAPH_API_VERSION` falls back
  to the default (`v27.0`). A NON-blank value is still validated (E.164, `vNN.N`, UUIDs).
- Every pilot id must be a UUID or boot validation fails.
- Set them with `hops env-set <kind> KEY VALUE` (add `--secret` for a masked prompt) or
  the Coolify UI, then redeploy. A restart does NOT pick up a new env var. A redeploy
  needs the owner's approval and a heads-up to other agents.
- New variables follow the repo workflow: registry entry, schema, `.env.example`.

## Pilot allowlist

`HOSPEDA_WHATSAPP_PILOT_USER_IDS` narrows who the assistant answers.

- Set and non-empty: only the listed users are answered. Everyone else gets silence
  (the gate decision is `silent`, reason `not_in_pilot`).
- Unset or empty: every user with the `whatsapp_assistant_access` entitlement is
  answered.
- It only NARROWS. A listed user without the entitlement still gets the not-in-plan
  reply. The allowlist never grants access.

## Quotas and metering

Entitlement and limit keys (catalog, migration `0268`):

- `whatsapp_assistant_access`: global boolean entitlement.
- `max_whatsapp_interactions_per_month`: vertical-scoped limit, aggregated with SUM.

Who has it:

- **Premium plans** of accommodation, venue and experience: the entitlement plus a
  limit of **300** interactions a month, granted to EVERY version of those plans by seed
  data-migration `0202-hos-2185-whatsapp-assistant-grant`, so subscribers pinned to an
  older version receive it too.
- **Add-on `whatsapp-assistant`** (migration `0269`): user-scoped, grants the entitlement
  and **300** interactions a month. It ships WITHOUT an `addon_product` row on purpose
  (owner decision 2026-12-05), so it cannot be bought until it is priced; pricing it is
  one later migration that adds the product row.

How the quota is computed (`gate/whatsapp-quota-resolver.ts`, pure rules in
`gate/whatsapp-quota-terms.ts`, HOS-2783):

- The quota is a list of TERMS, each a limit with its own counting window:
  - the **monthly** term: the SUM of `max_whatsapp_interactions_per_month` over every
    vertical (accommodation, venue, experience) where the person holds the entitlement,
    counted over the Argentina calendar month;
  - one **trial** term per vertical whose effective set carries
    `max_whatsapp_interactions_per_trial` (50 on the trial plans, seed data-migration
    `0207-hos-2783-whatsapp-trial-limit`) while that trial is `TRIAL_ACTIVE` and
    `now < endsAt`. Its window is `[startedAt, endsAt)`: a month boundary resets
    nothing and an extension keeps what was used.
- A limit in a vertical without access never counts. Any unlimited term makes the whole
  quota unlimited.
- Terms are consumed in a FIXED order: trials by `endsAt` (ties: accommodation, venue,
  experience), then monthly. Each term's balance is `max(0, limit - used)` and the total
  is their sum, so an overdrawn term never eats another.
- **Attribution.** After an answer is recorded (one `ai_usage` row of feature
  `whatsapp_assistant`), `gate/whatsapp-quota-attribution.ts` assigns it to the first
  term with room, recounted under a per-user advisory lock, and writes one
  `whatsapp_quota_consumption` row naming that term and its window (unique per inbound
  message, so a retry is a no-op). A trial term counts its attribution rows; the
  monthly term counts the `ai_usage` rows NOT attributed to a trial, so an attribution
  that fails (logged as `error`) leaves the interaction counted as monthly.
- A trial past `endsAt` that the `trial-machine-expiry` cron has not closed yet (AC-13)
  gives no trial term. The resolver logs it at `warn` once per (user, vertical, trial)
  per process, and at `debug` after that.
- An interaction is ONE completed answer. Button taps, notices, failed runs and model
  steps are not interactions. Model steps are recorded separately under
  `whatsapp_assistant_step` so their cost can be reported and ceiling-checked.

Gate order (`gate/whatsapp-assistant-gate.ts`):

1. Pilot allowlist. Not listed: silence.
2. No access: ONE not-in-plan reply per 24 hours, silence after.
3. Unlimited: allowed, no notices.
4. Total balance 0: ONE cut-off notice per quota set, silence after. With a trial term
   the cut-off uses the trial wording and links to the plans of the trial's vertical;
   for a trial past `endsAt` before the cron, the same trial cut-off goes out once per
   that trial window (never the monthly "until next month" text).
5. `(limit - remaining + 1) / limit >= 80%`: ONE warning per quota set rides along the
   answer, worded for a monthly, trial or mixed quota.

**Notice deduplication.** The notice period has a `key`: the ids and window starts of
the terms that formed it (for example
`trial:venue@2026-11-10T03:00:00.000Z|monthly@2026-12-01T03:00:00.000Z`). Each quota
notice stores it in `whatsapp_outbound_message.quota_key` (migration `0274`), and the
gate counts only notices with the same key inside the period's range. A new month, a
new trial, or a paid plan arriving after a trial changes the key, so its notices go
out even when the new period started before the earlier ones. A trial extension keeps
the key. Failed sends do not count, so a notice that never left is retried. Notices
sent before migration `0274` have no key and may repeat once. Two concurrent messages
of one user can both send the same notice; this is accepted.

The panel (`gate/whatsapp-usage-status.ts`) reads the same resolver. Its `count` is
what the VISIBLE terms consumed (`limit - remaining`), so a hidden 0-limit monthly term
never inflates it. `remaining`, `period` and `terms` are required in the response.

## Security properties

- **Webhook authenticity.** HMAC-SHA256 over the raw body, constant-time comparison;
  unset secret is a 500, bad signature a 401, nothing stored in either case.
- **Fail-closed metering.** The agent cannot run without a metering block
  (`AiMeteringRequiredError`). A ceiling check runs per step, and a ceiling hit or a kill
  switch is answered with a friendly text and is not counted. An interaction is counted
  only after the answer was delivered.
- **Previews are exact, identifiable and fail closed.** A preview is built from the
  validated input that will run, shows catalog ids as names and collections as their
  members (capped), and names a target the owner can identify. A write tool with no
  builder, or a builder that cannot name its target, is refused: no pending action, no
  buttons. A registry test fails when a new write tool has neither a builder nor an entry
  in `REFUSED_WRITE_TOOLS`.
- **Untrusted text is sanitised.** Third-party text shown inside a preview (guest and
  provider names, usage notes) arrives in an `<untrusted_data>` envelope meant for the
  model; the builders unwrap it and pass it through `sanitizeDisplayText`, which collapses
  it to one short plain line (no quotes closing the frame, fake lines, bidi overrides or
  zero-width characters). The EXACT text an action will send is shown unchanged, alone in
  its own message, so nothing in it can pose as part of the frame.
- **Buttons are resolved without the model.** The button id names the pending action and
  nothing else in the payload is read. Ownership is checked, the claim is atomic and at
  most once, and Cancelar never executes.
- **`undo_benefit_rejection` is refused on WhatsApp.** It takes only a usage id, so no
  preview could show what is being undone (`REFUSED_WRITE_TOOLS`).
- **Writes never run from a model step.** The handler runs only after the owner's tap.
- **Link codes** are hashed at rest, single use, short lived and attempt-capped.
- **Retention.** Messages are deleted after 30 days, and so is the conversation history:
  the `whatsapp_assistant` `ai_messages` of the WhatsApp channel, then the
  `ai_conversations` that were left empty (listing chat is never touched). Links are
  kept until revoked. All of it is done by `whatsapp-message-retention`, in batches;
  a dry run deletes nothing. A user who comes back after 30 days of silence simply
  gets a fresh conversation.
- **Logs** never carry message bodies or phone numbers.

## Meta setup

Owner prerequisites outside the code (spec section 12): a Meta Business account
(verification recommended); a dedicated number not registered on the WhatsApp app, with
an approved display name; a payment method on the WhatsApp Business account; and a read
of the "AI Providers" section of the WhatsApp Business Solution Terms.

1. **Create the Meta app** with the WhatsApp product. Note the app secret (App settings,
   Basic) and the phone number ID (WhatsApp, API Setup).
2. **Test number versus own number.**
   - Meta's test number is fine to wire everything up: it only sends to a small list of
     verified recipients, and it comes with a 24 hour temporary token. Use it for the
     first webhook round trip, never for the pilot.
   - Switch to your own number for the pilot: register it on the Cloud API, get the
     display name approved, and use its phone number ID. Set the public number in
     `HOSPEDA_WHATSAPP_DISPLAY_PHONE` too (see the swap runbook).
3. **Permanent token.** Meta Business Settings, System users: create a system user with
   access to the app and the WhatsApp account, and generate a token with
   `whatsapp_business_messaging` and `whatsapp_business_management`. Put it in
   `HOSPEDA_WHATSAPP_ACCESS_TOKEN`.
4. **Verify token.** Generate a long random string (for example `openssl rand -hex 32`).
   Set it as `HOSPEDA_WHATSAPP_VERIFY_TOKEN` and redeploy BEFORE saving it in Meta, since
   Meta calls the handshake as soon as you save.
5. **Webhook.** In WhatsApp, Configuration, set the callback URL to
   `https://<api host>/api/v1/webhooks/whatsapp` and paste the same verify token.
   Subscribe the app to the `messages` webhook field, which carries both inbound
   messages and delivery statuses.
6. **Graph API version.** The client calls the version in
   `HOSPEDA_WHATSAPP_GRAPH_API_VERSION` (default `v27.0`). To bump it, check the Graph
   API changelog, set the new `vNN.N`, redeploy and smoke a send and a webhook round
   trip. Error code handling lives in `channel/whatsapp-client.ts`, see below.
7. **Flip the flag** (`HOSPEDA_WHATSAPP_ASSISTANT_ENABLED=true`) only after the handshake
   succeeded and the pilot users are set.

Meta bills per delivered service message and gives a monthly free tier per phone number.
The report below shows the volume so staff can price it.

## Still unverified against real Meta

These items were written from Meta's documentation and have NOT been exercised against
the real Cloud API. Check each against the first real traffic on staging.

- **Error codes in `channel/whatsapp-client.ts`.** The rate limit codes (`4`, `80007`,
  `130429`, `131048`, `131056`), the closed 24 hour window code (`131047`) and the
  invalid recipient codes (`131026`, `131030`, `131021`) are taken from the "Error
  codes" reference. A code in the wrong set changes behaviour: a rate limit is retried
  (3 attempts, 4 s then 16 s backoff), a closed window is a final failure that finishes
  the row uncounted, an invalid recipient is not retried. The sets are isolated in that
  file so a correction touches one place.
- **Mark-as-read payload.** `markAsRead` posts `{ messaging_product: 'whatsapp',
  status: 'read', message_id }`. Confirm Meta accepts it and that a failure there does
  not block the answer.
- **`wa_id` format for Argentine numbers.** The exact `wa_id` Meta sends, and the form it
  accepts as a send recipient, are unverified. `toGraphRecipient` in `channel/phone.ts`
  is the single place to adjust. A mismatch shows up as a valid link code that never
  binds, or as a send to a linked user that fails with an invalid recipient error.

## Runbook

Every change of an env var needs a redeploy to take effect, which needs the owner's
approval first.

### Turn the assistant off

Set `HOSPEDA_WHATSAPP_ASSISTANT_ENABLED=false` (or remove it) and redeploy. Effects:
protected routes answer 404, the webhook still answers the handshake and acknowledges
POSTs with 200 so Meta does not disable the subscription, nothing new is stored, the
processor marks rows it already holds as `ignored`, and the recovery cron does nothing.
Existing links and the retention cron are untouched. Turning it back on resumes with
new messages only.

### Rotate tokens

- **Access token.** Generate a new system-user token, set `HOSPEDA_WHATSAPP_ACCESS_TOKEN`,
  redeploy, send a test message, then revoke the old token in Meta.
- **Verify token.** Set the new value and redeploy first, then update it in Meta (the
  handshake needs both to match).
- **App secret.** Rotating it in Meta makes webhook POSTs fail verification until the new
  value is deployed, answering 401. Prepare the new value, rotate in Meta and redeploy
  together. Meta retries failed deliveries and inserts are idempotent on `wamid`.

### Swap the number

Change `HOSPEDA_WHATSAPP_PHONE_NUMBER_ID` and `HOSPEDA_WHATSAPP_DISPLAY_PHONE` TOGETHER,
in the same deploy. Changing only the ID makes the bot send from the new number while the
panel's `wa.me` link still opens a chat with the old one. The access token must have
access to the new number, and the webhook subscription must cover it. Existing links
(user phone to account) stay valid, but a user must message the new number first before
it can reply to them.

### Add pilot users

Append the user's id to `HOSPEDA_WHATSAPP_PILOT_USER_IDS` (comma-separated UUIDs, taken
from the admin panel users list) and redeploy. The user must also hold the entitlement
(a Premium plan, the add-on or a grant) and must link their phone from the panel. To
open the assistant to everyone with access, unset the variable.

### Diagnose a stuck message

Look at `whatsapp_inbound_message.status` and `attempts`. `pending` or `processing` rows
are retried every minute by the recovery cron up to 5 attempts, then marked `failed` with
one apology. Logs carry ids only, so correlate by inbound id.

## Staff cost report

`GET /api/v1/admin/whatsapp-assistant/cost-report?month=YYYY-MM` shows, per person for an
Argentina calendar month, the interactions, the LLM cost, the delivered service messages,
the person's name and email, and the Meta cost when the price is given. Its `summary`
carries the month total of delivered service messages over the whole number and flags the
Meta cost as an upper bound, because the free tier is per number and is not applied. Full
contract in [route-architecture.md](route-architecture.md#whatsapp-assistant-routes-hos-2185).
