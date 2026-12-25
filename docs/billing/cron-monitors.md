# Billing cron monitors: Sentry Crons and Healthchecks.io

Owner-only operational checklist for the monitors on the billing crons. It moved here from
`scripts/cutover/README.md` when HOS-2804 (T-3.8) retired the HOS-1352 cutover tooling; the
monitors outlive the cutover. `docs/billing/smoke-checklist.md` links here.

## Sentry Crons

Checklist for the owner. No agent runs any part of it, there are no new environment variables and
nothing here needs a redeploy.

1. **Plan.** Confirm the Sentry plan includes Crons (not verified).
2. **Sweep monitor, `billing-reconciliation-sweep`.** From `apps/api/src/utils/cron-monitor-ping.ts`:
   `crontab 10 2 * * *`, check-in margin 170 minutes. The job has three slices at 02:10,
   03:10 and 04:10 (`10 2,3,4 * * *`, zone `America/Argentina/Buenos_Aires`). The monitor does not exist until the first
   check-in of a COMPLETE sweep in that environment creates it (Sentry upserts the monitor from the
   check-in config), and the sweep pings only after a complete run.
   - **Staging, during the rehearsal**, after the first complete sweep: the monitor exists with that
     schedule and margin, under the staging `HOSPEDA_SENTRY_ENVIRONMENT`, and has an `ok` check-in.
     If it does not appear, the sweep did not finish or there is no DSN (the check-in fails silently).
3. **The alert arrives.** A missed check-in must open an issue and notify the owner. Channel: the
   monitor's own notification to the owner's email unless the owner decides otherwise (not decided).
   To force it without waiting 26 h, lower the staging monitor by hand to `interval 1 hour` with a
   1 minute margin and wait for the "missed"; the next check-in restores the code's configuration.
   Not measured.
4. **Second monitor, `listing-coverage-reconciler`.** From `apps/api/src/utils/cron-heartbeat.ts`:
   slug equal to the job name, `crontab 0 5 * * *`, same timezone, and NO `checkinMargin` (Sentry's
   default applies). Run the same checks as in step 2. Whether a run longer than that default margin
   would be flagged "missed" every day is not measured; if it happens, the fix is in
   `cron-heartbeat.ts` (not U3): tell the coordinator.
5. **Production**, the day after step 5 of the cutover (crons on): repeat steps 2 to 4 with the
   production environment.
6. Sign off on HOS-1352.

## Healthchecks.io (free plan, owner only)

HOS-1742 replaces the paid Sentry Crons slots for these three jobs with Healthchecks.io's free
plan. No agent runs any part of this; the API only sends the pings once the two env vars below
exist. Sentry check-ins (`cron-monitor-ping.ts`, `cron-heartbeat.ts`) stay exactly as they are.

1. **One project.** Create a single project on the Healthchecks.io free plan. The free plan allows
   one project, so staging and prod share it. Copy its **Ping Key** (Project Settings → Ping Key);
   this is the value of `HOSPEDA_HEALTHCHECKS_PING_KEY` in both environments.
2. **Six checks, by slug.** Create one check per slug: `staging-<job>` and `prod-<job>` for the
   three monitored jobs. Use the schedule from `apps/api/src/cron/schedules.manifest.ts`:
   - `listing-coverage-reconciler` → `0 5 * * *`
   - `listing-remote-deletion-retry` → `45 5 * * *`
   - `billing-reconciliation-sweep` → `10 2,3,4 * * *`

   HOS-3015 adds seven more jobs (`subscription-window-expiry` `7-59/15 * * * *`,
   `payment-window-expiry` `23 * * * *`, `billing-creations-sweep` `1-59/5 * * * *`,
   `trial-machine-expiry` `*/15 * * * *`, `integration-relay` `* * * * *`,
   `calendar-sync-google` `0 */6 * * *`, `newsletter-schedule-tick` `*/5 * * * *`), 10 jobs and
   20 checks in total; create `prod-<job>` and `staging-<job>` for each BEFORE deploying.

   HOS-3020 adds one prod check, `prod-whatsapp-spend-alert` (`41 * * * *`, suggested grace 1 h).
   Per the HOS-3015 owner decision no `staging-` check is created for it (free plan limit). Create
   it BEFORE deploying.

   Time zone for all checks: `America/Argentina/Buenos_Aires`. Pick a grace period you are
   comfortable with; suggested: **1 h** for `billing-reconciliation-sweep` and the other two.
   Sentry's monitor remains `10 2 * * *` with its 170-minute margin.
3. **Notification.** Add your email as the project's integration so a late ping, a `/fail`, or a
   missed check-in reaches you.
4. **Env vars per environment.** On the VPS, set both vars for the API resource — the same ping
   key in both, and the matching prefix — then redeploy:
   - staging: `hops --target=staging env-set api HOSPEDA_HEALTHCHECKS_PING_KEY --secret` (masked
     prompt) and `hops --target=staging env-set api HOSPEDA_HEALTHCHECKS_SLUG_PREFIX staging`,
     then `hops --target=staging redeploy api`.
   - prod: the same commands with `--target=prod` and `HOSPEDA_HEALTHCHECKS_SLUG_PREFIX=prod`.

The ping URL always carries `?create=0`, so a slug that does not exist is **not** created:
Healthchecks answers `404 not found` and the helper only logs a warning. Create the six checks
**before** setting the env vars, or the first pings are lost (the checks stay "new" until their
first ping). With either env var missing the helper is a deliberate no-op: no prefix, no ping, so
staging can never feed the prod checks.
