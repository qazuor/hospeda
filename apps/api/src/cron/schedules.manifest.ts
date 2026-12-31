/**
 * Pure-data manifest of cron jobs and their schedules.
 *
 * Exists alongside `registry.ts` so tooling that needs the
 * "(name, schedule)" pair can read it WITHOUT loading the job handlers.
 * The handlers transitively import workspace packages (`@repo/db`,
 * `@repo/billing`, …) whose CommonJS build artefacts use dynamic
 * `require()`, which is incompatible with the pure-ESM contexts where
 * a manifest is sometimes consumed (docs generators, validation
 * scripts, etc.).
 *
 * Single source of truth: this file. The cron registry imports it for
 * the `(name, schedule)` pair and tests assert that every entry here
 * matches a registered job and vice versa.
 *
 * Adding a job: append an entry below AND register the handler in
 * `registry.ts`. The sync test (`test/cron/schedules-manifest.test.ts`)
 * will fail loudly if either side is missing.
 *
 * @module cron/schedules.manifest
 */

import type { CronCategory } from '@repo/schemas';
import { LISTING_VIDEO_CLEANUP_SCHEDULE } from './schedules/listing-video.schedule';

/**
 * Metadata describing a single scheduled cron job.
 */
export interface CronScheduleEntry {
    /** Stable kebab-case identifier; matches `name` on the job definition. */
    readonly name: string;
    /** Friendly, human-facing name shown in the admin UI. */
    readonly displayName: string;
    /** Functional category used to group jobs in the admin UI. */
    readonly category: CronCategory;
    /** 5-field cron expression interpreted by the in-process node-cron scheduler. */
    readonly schedule: string;
    /** Human-readable summary used in admin dashboards and audit reports. */
    readonly description: string;
    /**
     * `false`: the job exists and can be triggered by hand, but the scheduler does not tick it.
     * Defaults to `true`. Must match the job definition (checked by the manifest sync test).
     */
    readonly scheduled?: boolean;
}

/**
 * Every cron job that should be provisioned at the external scheduler.
 * Order is irrelevant; the manifest is treated as a set keyed by `name`.
 */
export const CRON_SCHEDULES: ReadonlyArray<CronScheduleEntry> = [
    {
        name: 'subscription-grace-reminder',
        displayName: 'Recordatorios del grace',
        category: 'billing',
        schedule: '0 9 * * *',
        description: 'Enqueue configured reminders before the end of a subscription grace period.'
    },
    {
        name: 'listing-inactivity-archive',
        displayName: 'Archivado de fichas por inactividad',
        category: 'system',
        schedule: '30 5 * * *',
        description: 'Archive inactive listings through PB4 and PB5 once per day.'
    },
    {
        name: 'listing-coverage-reconciler',
        displayName: 'Reconciliador diario de cobertura de fichas',
        category: 'system',
        schedule: '0 5 * * *',
        description:
            'Reconcile listing publication coverage and Partner presence cache once per day.'
    },
    {
        name: 'listing-remote-deletion-retry',
        displayName: 'Reintento de borrados remotos de fichas',
        category: 'system',
        schedule: '45 5 * * *',
        description:
            'Retry the pending remote deletions of purged listings (photos and calendar tokens) once per day.'
    },
    {
        name: 'accommodation-video-cleanup',
        displayName: 'Limpieza de videos propios en el proveedor',
        category: 'system',
        schedule: '15 * * * *',
        description:
            'Remove deleted, failed and abandoned accommodation videos from the media provider, retrying until it acknowledges.'
    },
    LISTING_VIDEO_CLEANUP_SCHEDULE,
    {
        name: 'listing-retention-pass',
        displayName: 'Avisos de retención y borrado del día 180',
        category: 'system',
        schedule: '0 6 * * *',
        description:
            'Send the two retention pre-notices and run PB9 over expired archived listings once per day.'
    },
    {
        name: 'billing-reconciliation-sweep',
        displayName: 'Barrido de conciliación de cobros',
        category: 'billing',
        schedule: '10 2,3,4 * * *',
        description:
            'Read owned billing inventory by provider id and open marks for divergences (HOS-1602, AC:B11:1).'
    },
    {
        name: 'billing-creations-sweep',
        displayName: 'Barrido de creaciones de cobros',
        category: 'billing',
        schedule: '1-59/5 * * * *',
        description:
            'Recover unanswered subscription creations and cancel duplicates (HOS-1610, AC:B11:23).'
    },
    {
        name: 'billing-agreement-consistency-check',
        displayName: 'Control de consistencia de acuerdos',
        category: 'billing',
        schedule: '38 * * * *',
        description:
            'Compare agreement children with their payer, promote or mark stale APPLYING versions, and mark add-ons on agreement verticals (HOS-2211).'
    },
    {
        name: 'billing-deferred-cancellation-retry',
        displayName: 'Reintento de cancelaciones diferidas por el aviso',
        category: 'billing',
        schedule: '4-59/5 * * * *',
        description:
            'Retry, minutes after their before-cancel notice is sent, the provider cancellations our transitions deferred with NOTICE_PENDING (HOS-1955, AC:B11:6).'
    },
    {
        name: 'alerts-digest',
        displayName: 'Digest de alertas y ofertas',
        category: 'notifications',
        schedule: '0 8 * * *',
        description:
            'Send the daily price-drop and promo-offer digest email to subscribed tourists.'
    },
    {
        name: 'host-trade-usage-expiry',
        displayName: 'Vencimiento de usos del beneficio',
        category: 'content',
        schedule: '15 4 * * *',
        description:
            'Expire PENDING benefit usages whose 30-day confirmation window has run out. Notifies nobody: silence is not an accusation (HOS-376 §6.6).'
    },
    {
        name: 'experience-reservation-expiry',
        displayName: 'Vencimiento de solicitudes de salidas',
        category: 'content',
        schedule: '*/15 * * * *',
        description:
            'Expire unanswered departure reservation requests (min of 24h and 1h before start) and email the traveller once; idempotent (HOS-1040).'
    },
    {
        name: 'experience-reservation-retention',
        displayName: 'Anonimización de reservas de salidas',
        category: 'system',
        schedule: '40 4 * * *',
        description:
            'Anonymize name, phone and note of departure reservations 90 days after the departure date (HOS-1040).'
    },
    {
        name: 'venue-reservation-expiry',
        displayName: 'Vencimiento de solicitudes de reserva',
        category: 'content',
        schedule: '*/15 * * * *',
        description:
            'Expire REQUESTED venue reservations whose answer window ran out (min of 24h and 1h before arrival) and email the guest once; idempotent (HOS-2275).'
    },
    {
        name: 'venue-reservation-retention',
        displayName: 'Anonimización de reservas de locales',
        category: 'system',
        schedule: '30 4 * * *',
        description:
            'Anonymize name, phone and note of venue reservations 90 days after their service date; the row stays for statistics (HOS-2275, OQ-3).'
    },
    {
        name: 'commercial-proposal-retention',
        displayName: 'Borrado de datos de propuestas',
        category: 'system',
        schedule: '40 4 * * *',
        description:
            'Erase the personal data of commercial proposals whose last activity is 24 months behind (HOS-3323).'
    },
    {
        name: 'trial-machine-expiry',
        displayName: 'Vencimiento de trials',
        category: 'billing',
        schedule: '*/15 * * * *',
        description:
            'Expire running trials whose end date passed, re-reading it under the trial lock (HOS-1445, AC:V4:7).'
    },
    {
        name: 'subscription-window-expiry',
        displayName: 'Vencimiento de ventanas de autorización',
        category: 'billing',
        schedule: '7-59/15 * * * *',
        description:
            'Expire subscription authorization windows after provider re-read and prior notice (HOS-1521, AC:B3:9-10).'
    },
    {
        name: 'payment-window-expiry',
        displayName: 'Vencimiento de ventanas de cobro',
        category: 'billing',
        schedule: '23 * * * *',
        description:
            'Fail pending payments whose provider collection window closed without collection, re-read by id (HOS-1709, AC:B5:5).'
    },
    {
        name: 'manual-installment-open',
        displayName: 'Apertura de cuotas de pago manual',
        category: 'billing',
        schedule: '13 * * * *',
        description: 'Open due manual installments and apply S4 (HOS-1541, AC:B5:13, MP5).'
    },
    {
        name: 'manual-grace-expiry',
        displayName: 'Vencimiento del grace manual',
        category: 'billing',
        schedule: '43 * * * *',
        description: 'Suspend expired unpaid manual graces (HOS-1542, AC:B5:17, MP3).'
    },
    {
        name: 'subscription-pause-end',
        displayName: 'Fin de pausas de suscripción',
        category: 'billing',
        schedule: '47 * * * *',
        description: 'Resume due principal pauses (HOS-1573, AC:B8b:3).'
    },
    {
        name: 'subscription-scheduled-change',
        displayName: 'Aplicación de cambios programados',
        category: 'billing',
        schedule: '53 * * * *',
        description: 'Apply due scheduled subscription changes (HOS-1577, AC:B8b:15).'
    },
    {
        name: 'subscription-succession-reevaluation',
        displayName: 'Reevaluación de sucesiones',
        category: 'billing',
        schedule: '33 * * * *',
        description: 'Retry succession predecessor cancellation and deferred courtesy (HOS-1579).'
    },
    {
        name: 'subscription-service-end',
        displayName: 'Fin de servicio de bajas programadas',
        category: 'billing',
        schedule: '12-59/15 * * * *',
        description:
            'Run S12 on scheduled cancellations whose end of service passed (HOS-1569, AC:B8a:5-6).'
    },
    {
        name: 'billing-promo-ending-notice',
        displayName: 'Avisos de fin de promo',
        category: 'billing',
        schedule: '0 9 * * *',
        description:
            'Enqueue the configurable PLAZO:14 notice before the last discounted charge (HOS-1589, AC:B9b:5).'
    },
    {
        name: 'subscription-renewal-notice',
        displayName: 'Avisos de renovación',
        category: 'billing',
        schedule: '0 9 * * *',
        description:
            'Enqueue the renewal notice at the PLAZO:13 offsets before the next charge (HOS-1622, AC:B13a:13), and the access-ending reminder at the largest PLAZO:13 offset before a scheduled cancellation ends (HOS-2580).'
    },
    {
        name: 'plan-migration-notice',
        displayName: 'Avisos de migración de plan',
        category: 'billing',
        schedule: '17 9 * * *',
        description: 'Enqueue due retirement migration reminders for each customer (HOS-1613).'
    },
    {
        name: 'plan-migration-application',
        displayName: 'Aplicación de migraciones de plan',
        category: 'billing',
        schedule: '28 * * * *',
        description:
            'Run S37 on due retirement migration rows seven days before their application date (HOS-1614, AC:B12:4-5).'
    },
    {
        name: 'referral-qualification-sweep',
        displayName: 'Barrido de referidos y premios',
        category: 'billing',
        schedule: '43 * * * *',
        description:
            'Qualify referrals past the hold, grant referral rewards and retry banked months (HOS-3060).'
    },
    {
        name: 'billing-reconciliation-summary',
        displayName: 'Resumen de conciliación',
        category: 'billing',
        schedule: '*/5 * * * *',
        description:
            'Run one tick of the aggregated billing reconciliation summary window (HOS-1607).'
    },
    {
        name: 'host-trade-usage-reminder',
        displayName: 'Recordatorio de usos del beneficio',
        category: 'notifications',
        schedule: '30 4 * * *',
        description:
            'Send the single day-10 reminder for a benefit usage still awaiting an answer, then stamp it so it is never chased again (HOS-376 AC-8).'
    },
    {
        name: 'host-trade-stats-reconcile',
        displayName: 'Reconciliación de contadores de proveedores',
        category: 'content',
        schedule: '0 5 * * 1',
        description:
            'Recompute the five denormalised host-trade counters and report drift. A backstop: every write already recomputes them, so a run that corrects something is evidence of a hole (HOS-376 AC-29).'
    },
    {
        name: 'app-log-purge',
        displayName: 'Purga de logs de aplicación',
        category: 'system',
        schedule: '0 5 * * *',
        description: 'Purge app_log_entries older than 30 days (WARN/ERROR only).'
    },
    {
        name: 'archive-expired-promotions',
        displayName: 'Archivar promociones vencidas',
        category: 'billing',
        schedule: '0 * * * *',
        description: 'Archive accommodation promotions whose end date has passed.'
    },
    {
        name: 'cloudinary-e2e-cleanup',
        displayName: 'Limpieza de assets E2E',
        category: 'media',
        schedule: '0 2 * * 0',
        description: 'Weekly cleanup of E2E test assets uploaded to Cloudinary.'
    },
    {
        name: 'whatsapp-spend-alert',
        displayName: 'Vigilancia de gasto de WhatsApp',
        category: 'billing',
        schedule: '41 * * * *',
        description:
            'Hourly estimate of the monthly Meta WhatsApp spend; alerts by email and in the admin at each threshold of the whatsapp.spendAlert setting (HOS-3020).'
    },
    {
        name: 'cloudinary-usage-watch',
        displayName: 'Vigilancia de uso de Cloudinary',
        category: 'media',
        schedule: '17 * * * *',
        description:
            'Hourly Cloudinary credit usage check; alerts on the admin page, by email and in Sentry at HOSPEDA_CLOUDINARY_USAGE_ALERT_THRESHOLD_PCT (default 80) (HOS-2952).'
    },
    {
        name: 'conversation-notification',
        displayName: 'Aviso de mensajes',
        category: 'notifications',
        schedule: '*/5 * * * *',
        description: 'Notify hosts and guests of unread messages.'
    },
    {
        name: 'conversation-token-cleanup',
        displayName: 'Limpieza de tokens de chat',
        category: 'system',
        schedule: '0 3 * * *',
        description: 'Purge expired guest conversation access tokens.'
    },
    {
        name: 'unverified-inquiry-cleanup',
        displayName: 'Limpieza de consultas anónimas sin verificar',
        category: 'system',
        schedule: '15 3 * * *',
        description:
            'Hard-delete anonymous inquiries still in PENDING_VERIFICATION after 7 days (HOS-2571).'
    },
    {
        name: 'conversation-token-reminder',
        displayName: 'Recordatorio de tokens de chat',
        category: 'notifications',
        schedule: '0 9 * * *',
        description: 'Email guests with conversation access tokens nearing expiry.'
    },
    {
        name: 'db-timeouts-probe-budget',
        displayName: 'Sonda de timeouts de BD: presupuesto de statement',
        category: 'system',
        schedule: '0 0 1 1 *',
        scheduled: false,
        description:
            'Manual only (HOS-2950). Runs pg_sleep under a statement budget and expects SQLSTATE 57014, then an exhausted budget that refuses SQL. Touches no data.'
    },
    {
        name: 'db-timeouts-probe-idle',
        displayName: 'Sonda de timeouts de BD: idle en transacción',
        category: 'system',
        schedule: '0 0 1 1 *',
        scheduled: false,
        description:
            'Manual only (HOS-2950). Holds a transaction idle for 35s on the API pool and expects the server to terminate it (SQLSTATE 25P03). Touches no data.'
    },
    {
        name: 'cron-run-purge',
        displayName: 'Purga del historial de crons',
        category: 'system',
        schedule: '0 4 * * *',
        description: 'Purge old cron run history (60-day success / 180-day failure retention).'
    },
    {
        name: 'calendar-sync-google',
        displayName: 'Sync de Google Calendar',
        category: 'content',
        schedule: '0 */6 * * *',
        description:
            'Sync occupancy dates from every active Google Calendar connection (HOS-157 Phase 2).'
    },
    {
        name: 'calendar-sync-ical',
        displayName: 'Sync de calendarios iCal',
        category: 'content',
        schedule: '0 */6 * * *',
        description:
            'Sync occupancy dates from every active Airbnb/Booking/other iCal feed (HOS-162 Phase 3).'
    },
    {
        name: 'ai-listing-questions-retention',
        displayName: 'Purga de preguntas al chat de IA',
        category: 'system',
        schedule: '45 3 * * *',
        description:
            'Hard-delete AI chat questions and answers older than 12 months, then the chat conversations left empty (HOS-2101 owner retention decision).'
    },
    {
        name: 'mcp-audit-retention',
        displayName: 'Purga del historial de asistentes de IA',
        category: 'system',
        schedule: '20 4 * * *',
        description:
            'Hard-delete mcp.tool.call audit rows older than 12 months; every other audit and security row is untouched (HOS-2335 D-13 owner retention decision).'
    },
    {
        name: 'unclaimed-account-sweep',
        displayName: 'Cuentas sin reclamar',
        category: 'system',
        schedule: '20 10 * * *',
        description:
            'Remind the customer of an account created for them at 30 days without a claim, and remove it with its drafts at 60 (HOS-354).'
    },
    {
        name: 'account-write-audit-retention',
        displayName: 'Purga del registro de cambios en cuentas',
        category: 'system',
        schedule: '50 4 * * *',
        description:
            'Hard-delete account.write audit rows older than 12 months; every other family is untouched (HOS-354).'
    },
    {
        name: 'mail-delivery-event-retention',
        displayName: 'Purga de avisos de entrega de correos',
        category: 'notifications',
        schedule: '40 4 * * *',
        description:
            'Hard-delete the delivery notices (mail_delivery_event) received more than 180 days ago; email_outbox and every bounce of notification_log are untouched (HOS-3783).'
    },
    {
        name: 'admin-mutation-audit-retention',
        displayName: 'Purga del registro de cambios del panel',
        category: 'system',
        schedule: '40 4 * * *',
        description:
            'Hard-delete admin.mutation audit rows older than 12 months; every other family is untouched (HOS-3789).'
    },
    {
        name: 'public-stats-snapshot',
        displayName: 'Snapshot de estadísticas públicas',
        category: 'system',
        schedule: '50 2 * * *',
        description:
            'Write the daily snapshot behind the public sales stats page (4 scopes x 7 ranges from Umami and the DB, all or nothing; the previous one stays if Umami fails). Runs before entity-views-purge (HOS-3217).'
    },
    {
        name: 'session-recording-retention',
        displayName: 'Purga de grabaciones de sesión de Umami',
        category: 'system',
        schedule: '25 4 * * *',
        description:
            'Delete Umami session replays and heatmap events older than the configured retention (14, 30 or 60 days), even while recording is switched off (HOS-2347 owner retention decision).'
    },
    {
        name: 'whatsapp-message-retention',
        displayName: 'Purga de mensajes del asistente de WhatsApp',
        category: 'system',
        schedule: '35 4 * * *',
        description:
            'Hard-delete WhatsApp assistant messages older than 30 days and used or expired link codes and resolved or expired pending actions older than 1 day; links are never touched (HOS-2185).'
    },
    {
        name: 'whatsapp-inbound-recovery',
        displayName: 'Recuperación de mensajes del asistente de WhatsApp',
        category: 'system',
        schedule: '* * * * *',
        description:
            'Retry WhatsApp assistant inbound messages left pending or stuck under an expired lease, up to 5 attempts; past the cap mark them failed and send one apology if the 24 h window is open (HOS-2185).'
    },
    {
        name: 'venue-event-reminders',
        displayName: 'Recordatorios de eventos de locales',
        category: 'notifications',
        schedule: '5 * * * *',
        description:
            'Queue the "Avisame" reminder mail of venue events: 18:00 the day before for events starting before 15:00, 12:00 the same day otherwise, never with less than 2 hours of lead time (HOS-2267).'
    },
    {
        name: 'venue-event-change-notices',
        displayName: 'Avisos de cambio o suspensión de eventos de locales',
        category: 'notifications',
        schedule: '*/5 * * * *',
        description:
            'Queue the notice of a moved, suspended or resumed venue event for its "Avisame" subscribers after a 15 minute silence window; date and time changes wait 2 hours between notices, suspensions and resumptions never do (HOS-2269).'
    },
    {
        name: 'venue-events-past-cleanup',
        displayName: 'Limpieza de eventos pasados de locales',
        category: 'system',
        schedule: '15 4 * * *',
        description:
            'Hard-delete one-off venue agenda events whose end passed more than 60 days ago; weekly events are never touched (HOS-2254).'
    },
    {
        name: 'venue-guest-list-retention',
        displayName: 'Anonimización de listas de invitados de locales',
        category: 'system',
        schedule: '20 4 * * *',
        description:
            'Anonymize venue guest-list entries (name overwritten, anonymized_at set) once their occurrence date is more than 90 days behind; the rows stay for the venue headcount (HOS-2274).'
    },
    {
        name: 'venue-new-events-digest',
        displayName: 'Resumen diario de eventos nuevos de locales',
        category: 'notifications',
        schedule: '0 10 * * *',
        description:
            'Email each follower of a venue one daily digest with the venue events published in the last 72 h, through the email outbox; gated by the owner plan and capped per owner per month (HOS-2268).'
    },
    {
        name: 'ai-questions-weekly-digest',
        displayName: 'Resumen semanal de preguntas sin responder',
        category: 'notifications',
        schedule: '0 9 * * 1',
        description:
            "Email each listing owner the week's AI chat questions their listings could not answer, with a link to the listing's AI questions tab; skips empty weeks and opted-out owners (HOS-2101)."
    },
    {
        name: 'vip-promotions-weekly-digest',
        displayName: 'Resumen semanal de promociones para VIP',
        category: 'notifications',
        schedule: '0 10 * * 1',
        description:
            "Email each VIP tourist the previous week's newly activated promotions (both audiences), with a link to /{lang}/promociones/; skips empty weeks and opted-out tourists (HOS-2589)."
    },
    {
        name: 'vip-only-promotions-pause',
        displayName: 'Pausa de promociones Solo VIP sin plan',
        category: 'notifications',
        schedule: '20 * * * *',
        description:
            'Pause the «Solo VIP» promotions of owners whose plan no longer grants vip_only_promotions (never deleted nor converted) and email the owner once per pause (HOS-2589 D-8).'
    },
    {
        name: 'entity-views-purge',
        displayName: 'Purga de vistas de entidades',
        category: 'system',
        schedule: '30 3 * * *',
        description:
            'Hard-delete entity_views, partner_logo_clicks and entity_interactions telemetry rows older than 120 days (90d widest panel window + 30d buffer, GDPR-lite data minimisation, SPEC-159 T-011 / HOS-1063 A-3 / HOS-2256).'
    },
    {
        name: 'exchange-rate-fetch',
        displayName: 'Tipos de cambio',
        category: 'system',
        schedule: '0 */3 * * *',
        description: 'Refresh ARS / USD / EUR exchange rates from upstream APIs.'
    },
    {
        name: 'view-monthly-rollup',
        displayName: 'Consolidado mensual de vistas y clics',
        category: 'system',
        schedule: '10 4 * * *',
        description:
            'Aggregate entity_views, partner_logo_clicks and entity_interactions into their monthly rollups before the 120-day purge deletes them. Runs daily and rewrites the previous month plus the current month-to-date, so a single missed run cannot leave a permanent hole (HOS-1063 A-6).'
    },
    {
        name: 'destination-weather-fetch',
        displayName: 'Clima de destinos',
        category: 'content',
        schedule: '0 6,18 * * *',
        description:
            'Refresh cached Open-Meteo weather (current + 16-day forecast) for published destinations with coordinates.'
    },
    {
        name: 'lead-intake-backstop',
        displayName: 'Rescate de leads sin avisar',
        category: 'notifications',
        schedule: '20 */4 * * *',
        description:
            'Announce acquisition leads that are still unresolved and were never announced to ops, so a dropped intake alert does not leave a lead nobody hears about (H-62 / H-148).'
    },
    {
        name: 'media-orphan-cleanup',
        displayName: 'Limpieza de medios huérfanos',
        category: 'media',
        schedule: '0 0 * * 0',
        description: 'Weekly sweep of orphaned media assets (no parent entity).'
    },
    {
        name: 'newsletter-close-campaigns',
        displayName: 'Cierre de campañas',
        category: 'notifications',
        schedule: '*/5 * * * *',
        description:
            'Close newsletter campaigns whose deliveries have all resolved (status sending → sent).'
    },
    {
        name: 'newsletter-schedule-tick',
        displayName: 'Corridas de newsletters recurrentes',
        category: 'notifications',
        schedule: '*/5 * * * *',
        description: 'Process due recurring newsletter schedules and reconcile stale claims.'
    },
    {
        name: 'newsletter-signup-reconciliation',
        displayName: 'Conciliación de suscripciones de registro',
        category: 'notifications',
        schedule: '*/5 * * * *',
        description: 'Reconcile outstanding newsletter consent captured during signup.'
    },
    {
        name: 'notification-log-purge',
        displayName: 'Purga de logs de notificaciones',
        category: 'notifications',
        schedule: '0 3 * * *',
        description: 'Drop notification log rows older than the retention window.'
    },
    {
        name: 'email-outbox-sender',
        displayName: 'Envío de la cola de correos',
        category: 'notifications',
        schedule: '* * * * *',
        description:
            'Send queued email_outbox rows: release expired 5-minute leases, apply the suppression hierarchy, send, and record each attempt in notification_log; escalate undeliverable transactional mail (HOS-1423).'
    },
    {
        name: 'direct-email-group-sender',
        displayName: 'Envío de correos a un grupo',
        category: 'notifications',
        schedule: '* * * * *',
        description:
            'Send the active group email, at most 50 people per minute counted in the database, and apply the delivery notices that arrived before their email was saved (HOS-3827).'
    },
    {
        name: 'integration-event-retention',
        displayName: 'Retención de eventos de integraciones',
        category: 'system',
        schedule: '50 3 * * *',
        description:
            'Delete integration_event rows older than 400 days whose deliveries are all delivered or dead (deliveries cascade), under the app.integration_retention flag (HOS-2780).'
    },
    {
        name: 'integration-relay',
        displayName: 'Relay de integraciones salientes',
        category: 'system',
        schedule: '* * * * *',
        description:
            'Translate committed integration_fact rows into integration_event rows in commit-safe order under the relay advisory lock, then delete the facts; warn when the oldest untranslated fact is older than 10 minutes; then fan new events out to active subscribed clients and push signed webhook deliveries (claim with SKIP LOCKED and a lease, backoff 1m/5m/30m/2h/6h then 12h, dead after 7 days). HOSPEDA_INTEGRATIONS_RELAY_ENABLED=false stops fan-out and delivery only (HOS-2780).'
    },
    {
        name: 'notification-schedule',
        displayName: 'Envío de notificaciones programadas',
        category: 'notifications',
        schedule: '0 8 * * *',
        description: 'Retry queued notifications whose send-at has arrived.'
    },
    {
        name: 'page-revalidation',
        displayName: 'Revalidación de páginas (ISR)',
        category: 'search-cache',
        schedule: '0 * * * *',
        description: 'Force ISR revalidation of public pages on the web app.'
    },
    {
        name: 'search-index-refresh',
        displayName: 'Refresco del índice de búsqueda',
        category: 'search-cache',
        schedule: '0 */6 * * *',
        description: 'Rebuild the materialized search index used for fuzzy queries.'
    },
    {
        name: 'refresh-external-reputation',
        displayName: 'Refresco de reputación externa',
        category: 'content',
        schedule: '0 2 * * 1',
        description:
            'Weekly refresh of cached external platform reputation data (ratings, review counts, Google snippets) for accommodations with enabled external listings.'
    },
    {
        name: 'poll-apify-reputation-runs',
        displayName: 'Sondeo de runs de Apify (reputación)',
        category: 'content',
        schedule: '*/2 * * * *',
        description:
            'Checks the status of pending/running Apify actor runs for external reputation data and persists results when runs complete.'
    },
    {
        name: 'provider-notification-retention',
        displayName: 'Retención de entregas del proveedor',
        category: 'billing',
        schedule: '30 3 * * *',
        description: 'Purge provider delivery log entries beyond the retention window.'
    },
    {
        name: 'provider-watch-battery',
        displayName: 'Batería de vigilancia del proveedor',
        category: 'billing',
        schedule: '17 7 * * *',
        description:
            'Repeat the provider measurements, compare values and response shapes and mail the administrator what changed. Runs daily in both accounts (sandbox on staging, production on prod, which needs the month authorization) and moves no money; manual on either (HOS-1512, AC:B1:15).'
    }
];
