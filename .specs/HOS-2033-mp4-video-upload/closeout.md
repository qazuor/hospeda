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
