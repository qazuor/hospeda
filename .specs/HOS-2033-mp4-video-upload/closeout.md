---
title: Closeout notes for HOS-2033 (own MP4 upload)
linear: HOS-2033
---

## Ops step outside the code (acceptance criterion 5)

Criterion 5 asks for per-upload and per-play credit inputs, alert thresholds and a pause at the cap.
None of that is implemented in code, by decision: it is an ops task on the media provider account.

- Cloudinary stays on the Free plan for the pilot (owner decision 4).
- Verify that Cloudinary's built-in 90% and 100% usage notices reach the pilot operator.
  [Custom thresholds are Enterprise-only](https://cloudinary.com/documentation/programmable_media_asset_usage_data),
  so Ops must configure and test separate monitoring for the required 80% alert on Free.
- Before widening the rollout, document and rehearse how Ops will pause only new hosted-video
  POSTs at the cap. There is no application switch yet; revoking shared credentials would also
  stop photo uploads and is not the pause procedure.
- Move to the Plus plan when 60% of the credits are used steadily.
- During the staging smoke, record the credit cost of one upload and of one full play, and
  check the thresholds against those numbers before any wider rollout.

## Known scope decisions

- No admin review screen: the queue and the moderation decision are API routes
  (`GET /api/v1/admin/accommodations/videos/review`, `PATCH .../{id}/videos/{assetId}/moderation`,
  both `LISTING_MODERATE`). A screen is a follow-up.
- The Basico add-on `accommodation-video-upload` ships without a priced `addon_product` row:
  the owner sets the price in the catalog, which is one later migration.
- The one-video-per-listing limit is a constant (`ACCOMMODATION_VIDEO_MAX_PER_LISTING`), not a
  plan limit key.

## Accepted residual risks

- A local request timeout does not bound the provider: a slow upload can still land at Cloudinary
  after our request gave up. Cleanup keeps issuing the destroy on the deterministic `public_id`
  until the 24 hour ceiling (plus the 5 minute grace after it), then treats a "not found" as final.
  An asset that lands later than that would be orphaned; accepted by decision.
- The post-upload re-check of duration and size by the provider is the second line behind the
  container preflight, which cannot see everything a crafted file may declare.
