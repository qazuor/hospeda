---
title: Upload an MP4 video to an accommodation
linear: HOS-2033
statusSource: linear
---

## Approved decisions (owner, 2026-12-06)

The owner approved the recommended option for every open decision:

1. Key `can_upload_accommodation_video`; Básico add-on per listing, valid while the subscription lives, price set by the owner in the catalog.
2. Max 50 MiB per upload (plus the owner's 60 s and 720p).
3. Manual approval before publishing.
4. Cloudinary: stay on Free with alerts at 80% and 100% and pause uploads at the cap; move to Plus at 60% sustained use.
5. Free trial does NOT include MP4 upload.

The "Decisions needed" section below is kept as the record of the options considered.

# Upload an MP4 video to an accommodation

## Context

- The host Videos editor saves link entries via accommodation `PATCH` as `media.videos`; the public section is a click-to-load YouTube/Vimeo/Dailymotion facade (`apps/web/src/components/host/editor/VideoSection.client.tsx:7-38`, `apps/web/src/components/listing/ListingVideoSection.astro:7-22`, `:114-175`). Videos are stored separately from photos, and the public filter uses the owner's `CAN_EMBED_VIDEO` capability (`apps/api/src/utils/entitlement-filter.ts:45-50`, `:158-166`).
- The protected photo route checks ownership, listing access and file validity before provider upload; it returns `APPROVED`, not a pre-publication review (`apps/api/src/routes/media/protected/upload-entity.ts:13-30`, `:395-418`, `:478-499`). Photo upload shows progress (`apps/web/src/components/host/editor/PhotoSection.client.tsx:377-383`). Linked videos also get server-stamped `APPROVED` (`packages/schemas/src/common/listing-video-input.schema.ts:11-15`, `:36-41`).
- `@repo/media` already accepts `resourceType: video` and returns duration; the social pipeline has a duration enforcement and cleanup precedent (`packages/media/src/server/cloudinary.provider.ts:239-285`, `:310-322`, `packages/service-core/src/services/social/social-image-pipeline.service.ts:635-651`). The image deletion route's ownership pattern is reusable, but listing video must use the correct provider resource and delivery type (`apps/api/src/routes/media/protected/delete-entity.ts:339-376`). The provider `delete` calls `destroy(publicId, { invalidate: true })` with no `resource_type`, so a video would NOT be removed as it stands (`packages/media/src/server/cloudinary.provider.ts:310-322`).

## Goal

An eligible accommodation owner can upload and remove an MP4 from Videos. A visitor sees a poster and plays it by choice, with no autoplay.

## Scope / Out of scope

- In: owned accommodation, upload progress, validation, one hosted rendition and poster, review policy, playback and provider cleanup. Existing links continue to work.
- Out: venue/experience uploads, non-MP4 inputs, livestreaming, user-supplied posters, editing/transcoding options and automatic conversion of existing links.

## Owner decisions already taken (Linear comments, binding)

- 2026-11-04, pilot: upload from the Professional plan, at most 1 video per listing, at most 60 seconds, served at 720p, bytes downloaded only on play (poster until then). It needs a NEW entitlement in Professional and Premium (new plan versions and migration of current subscribers, reusing the helper built by HOS-2037, PR #4114, already merged). So `CAN_EMBED_VIDEO` is NOT reused: HOS-2037 (Done) grants the link to every accommodation plan, including Basic and the trial, and upload stays a separate right.
- 2026-11-30: in Accommodations the own MP4 is also sold as an add-on for Basic; it stays included in Professional and Premium.
- Cloudinary is on the Free plan: 25 credits per month, 8.05 used in the last 30 days; a full view of a 60 s video costs about 10 MB, so roughly 1,600 views per month in total. Past the cap Cloudinary stops serving photos too. Move to the Plus plan when traffic asks for it.

## Decisions needed

### Decision needed — Entitlement key name and add-on terms

- New entitlement key (proposed `can_upload_accommodation_video`, added to `packages/schemas/src/catalog/key-enums.ts` and the key catalog, with G3/G18 checks) granted in Professional and Premium plan versions by catalog migration, plus an add-on that grants the same key for Basic. Add-on shape (validity `WHILE_SUBSCRIPTION_ALIVE` vs `FIXED_DAYS`, scope `LISTING` vs `VERTICAL_SUBSCRIPTION`, price) lives in `addon-catalog.dbschema.ts` and `addon_product`; price/validity are commercial values, never constants in code (G7).
- **Recommendation:** key name as proposed; add-on scope LISTING (the video belongs to one listing), validity while the subscription lives; price set by the owner in the catalog row, not in this spec.

### Decision needed — Upload byte cap

- The owner fixed 1 video, 60 s, 720p, but not a byte cap. 50 MiB: covers a 60 s phone clip at 1080p; 25 MiB: cheaper but rejects many real 60 s clips.
- **Recommendation:** 50 MiB as a server constant (not a plan key), 60 s and 720p rendition as decided.

### Decision needed — Moderation before publication

- The Linear issue asks "same as photos?". Auto-approve validated uploads like photos, with staff takedown: fast; harmful content or audio can go live first.
- Manual approval before public playback: reduces exposure; needs a queue, reviewer time and private preview.
- **Recommendation:** manual approval for uploaded video; reuse moderation states but not the photo auto-approval.

### Decision needed — Cloudinary budget and plan

- Stay on Free for the pilot with alerts at 80% and 100% of credits and pause of new uploads at the cap: no cost; a viral listing can take photos offline.
- Move to Plus before launch: safe; monthly cost.
- **Recommendation:** pilot on Free with the alerts and the upload pause, and move to Plus when 60% of credits are used steadily. Needs ops to wire the alert.

### Decision needed — Trial access

- Does the free trial get the upload right (HOS-2037 gave the trial the link)? Yes: showcases the feature, uses credits; no: only paying plans, simpler cost.
- **Recommendation:** no, only Professional, Premium and the add-on.

## Design

- **Data:** add singular `accommodation_video_asset` with listing ID, reserved slot, provider asset ID/type, duration/bytes, playback/poster metadata and processing, moderation and deletion state. Return an additive hosted-video projection beside existing link entries; do not accept provider identifiers or hosted entries in the legacy link PATCH. Reserve the slot atomically before calling the provider, including pending assets. Structural carril for table/FK/index; no legacy video or fixture backfill (`CLAUDE.md:779-780`).
- **Protected:** `POST /api/v1/protected/accommodations/{id}/videos/uploads` (bounded multipart; returns asset and processing state), `GET` at that path (owner status), `DELETE /api/v1/protected/accommodations/{id}/videos/uploads/{assetId}` (authoritative listing/asset lookup; owner can delete even after downgrade). Upload requires ownership, editing permission, the new upload entitlement (from plan version or add-on, resolved by `listingAccess`) and the 1-video quota through listing authorization before provider cost; recheck eligibility before making it visible. Set private/no-store. Return typed size/type/duration/quota errors and map provider failure to retryable UI state without automatically duplicating a provider upload.
- **Media:** use the `@repo/media` facade and extend its video contract for processing, poster and type-aware deletion; don't build provider URLs in UI. Limit request bytes while reading, verify actual MP4 container/streams and trustworthy duration server-side; missing duration fails closed. Keep originals and pending assets access-controlled; only approved, ready assets get public playback/poster URLs. Use a bounded async worker to check/complete provider processing and retry idempotent cleanup; no public callback assumed. If a provider upload succeeds but later validation, persistence or publish fails, retain durable cleanup work for orphan and rejected assets. Use distinct environment prefixes.
- **Admin:** for manual review, add a permission-gated pending queue and `PATCH /api/v1/admin/accommodations/{id}/videos/{assetId}/moderation` (approve/reject or remove approval). Admin previews are private. Approval and deletion trigger listing cache revalidation. Delete hides immediately and queues provider removal of original and derivatives, with delivery invalidation; report cleanup complete only after provider acknowledgement (including already absent). Listing hard-delete uses the same cleanup path.
- **Public:** reuse the listing response and its publication/owner entitlement filters, adding an owner-derived gate on the new upload key in `entitlement-filter.ts` (the existing `CAN_EMBED_VIDEO` gate no longer separates uploads from links; the payload is shared-cached, so the gate must be owner-derived, never viewer-derived); no public upload/manage route. Render poster-first native video with controls, inline playback and no autoplay. Do not fetch video bytes before play; verify anonymous playback and all public detail variants. The owner Videos editor uses a client island with transfer progress, then processing/review status; `src/pages` stays session-blind (`CLAUDE.md:307-310`).
- **Configuration:** reuse media credentials. The upload key is a new catalog key, so plan versions and the add-on go through the plan-catalog release path with a data migration for live plan versions and subscribers (HOS-2037 helper). Any new setting that needs an env var follows registry, consumer schema, `.env.example`, docs, registry check and Coolify rollout (`CLAUDE.md:703-719`). The new key needs the code key/catalog checks (G3, G18) and baseline plus numbered data migration (`CLAUDE.md:246-254`, `:779-780`).

## Acceptance criteria

1. On an eligible listing, a valid MP4 shows upload progress followed by status. When ready and approved, its poster is visible and the video plays only after interaction; link playback still works.
2. Limits are enforced server-side at and above the byte/duration boundaries. Spoofed MIME, corrupt MP4, absent duration, foreign listing, ineligible plan and concurrent over-quota uploads cannot produce a published asset.
3. Anonymous payloads contain no pending, rejected or ineligible asset URLs, and a visitor cannot access a private original. Owner and moderator see only their authorized states/actions.
4. Deleting hides the video immediately and removes provider original and derivatives. After transient provider failure, retry completes without affecting another listing's assets; retries do not resurrect deleted media.
5. Staging records per-upload and per-play credit inputs and validates the budget/alert thresholds before wider rollout.

## Test plan

- API/provider fake: valid/boundary MP4s, spoofed content, quota races, ownership and gate matrix, process failure, provider success followed by DB failure, moderation, idempotent delete and in-flight approval/delete race.
- Browser: visible progress and error/reset states; keyboard playback on desktop/mobile; poster and no pre-play transfer/audio; legacy embeds; entitlement downgrade and cache purge.

## Risks

- Storage (including originals), transformations and delivery bandwidth scale differently. Track each separately; avoid multiple renditions and orphan buildup. A bounded file size alone does not constrain decode cost, so bound dimensions and processing resources as well.
- Provider invalidation and host caches can lag; do not promise deletion of copies already downloaded. A moderation backlog delays publication; show pending status clearly.

## Smoke needed

- **Local:** fake-provider upload/playback UI states, caps, approval and deletion/retry.
- **Staging:** isolated provider assets; upload from a phone on a slow connection, verify poster/playback and review, measure usage, delete and verify provider/CDN convergence.
- **Prod:** gated rollout; verify playback and cleanup on an approved test listing, check usage alarms and absence of regressions for linked videos.

## Estimate

- Entitlement key, plan-version grants, add-on catalog row and data migration — 1 day.
- Asset schema, reservation and auth — 1 day.
- Bounded upload validation and progress contract — 1 day.
- Provider video processing and poster adapter — 1 day.
- Cleanup lifecycle and retry integration — 1 day.
- Review queue and route — 1 day.
- Owner editor and public playback — 1 day each.
- Browser regression and staging budget smoke — 1 day.
