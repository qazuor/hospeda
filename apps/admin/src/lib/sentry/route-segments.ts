/**
 * The fixed words of the panel routes and of `/api/v1/admin`.
 *
 * An address sent to Sentry keeps only these (HOS-3918). Anything else can be a
 * name, an email or a token, so it is hidden without trying to guess what it is.
 *
 * `test/lib/sentry/route-segments.test.ts` fails when a panel route uses a word
 * that is not here. A missing API word only shows as `:x`.
 */

/** Alphabetical, separated by white space. */
const SEGMENTS = `
    accept access accommodation-amenities accommodation-features accommodations account
    ajustes-criticos cambiar-clave clientes consultas cuenta diagnostico enlaces estadisticas-publicas
    flags metricas moderacion notificaciones perfil permisos plataforma preferencias resumen roles seguridad
    terminos umbrales uso vistas
    accesos-permanentes actividad-mcp ajustes-de-cobro arreglos auditoria cobros codigos-promocionales complementos conciliacion
    aliados alojamientos contactos direcciones-repetidas excepciones-de-ubicacion postulaciones tipos vinculos-whatsapp
    calendarios corridas cotizaciones devoluciones integraciones migracion-de-planes planes plazos promociones referidos tareas
    billing-insights categorias charges conversion oficios pagos-manuales patrocinadores patrocinios pruebas suscripciones trials unpaid usos
    ajustes avisos bajas consumo conversaciones correo-saliente correos credenciales gasto-whatsapp ia outgoing-mail plantillas vista-previa
    activate activity acuerdos addon-catalog addons admin agreements ai alliance alliance-leads amenidades amenities nuevo reemplazar
    analytics ancestors anchors announcements api approve approve-and-provision-partner
    archive assign-owner attendees atracciones attractions audience-count audiences audit audit-log
    audit-logs auth authorization authorization-preview authorize autocomplete backfill ban
    batch batches billing billing-addon-products billing-deadlines billing-permanent-grants
    billing-prices billing-promo-codes billing-reconciliation billing-refunds billing-setup
    billing-subscription blog business business-lines by-beneficiary by-feature by-feature-model
    by-model by-preference by-provider by-user cache calendar callback campanas campaigns cancel
    cancel-wait cancellation caracteristicas catalogo categories change-password check-recipients children claim-link clients customer payment-link
    close close-on-request cloudinary cloudinary-usage codigos-qr comentarios comer-y-salir comments
    commercial-proposals comunicacion config configuration confirm contact content content-moderation contenido conversations convert cost-report courtesy credentials critical
    cron daily daily-series dashboard data deadlines debug declaration-suspension
    declare-unpaid decline deliveries departures descendants destination-attractions destinations destinos
    direct-email-suppressions direct-email-templates direct-emails disable download draft duplicate
    dynamic-sources edit effective-set email-previews emails empty-presence end entities
    entity errores errors etiquetas event-locations event-organizers eventos events exchange-rates experiencias experiences extend
    external external-charge external-reputation facets faqs feature-flags featured features
    fetch-now fix-requests footers forbidden forward fotos gallery geocoding gpt-action-schema grant
    grant-preview hard hashtag-sets hashtags health history host-trade-categories
    host-trade-category-groups host-trade-reviews host-trades impact import-stock integrations
    internal internal-account internas issue latest leads lifecycle-state lift link-reviews linked-user links
    listing-fix-requests location-duplicates location-exception location-exception-requests
    locations logs lugares make-webhook-schema manual manual-payments mark-applied mark-handled
    mark-ready marketing marks mcp-activity me media mentions mercadolibre-oauth messages
    metrics moderate moderation moderation-terms moderation-thresholds monthly new newsletter
    notifications occupancy open-refunds ops options organizadores organizers outcome override overview own
    owner-promotions partner-applications partner-types partners pause pause-preview payments
    pdf pendientes pending-count permanent-grants permissions plan-catalog plan-change plan-change-options
    plan-migration plan-migrations plans platform platform-formats platform-settings
    playground poi-categories points-of-interest post-generate post-sponsors post-tags posts
    preferences presence-moderation preview pricing profile program prometheus promo-codes
    promote-hashtag prompts proposals proposed propuestas protected provider-watch provision public public-stats
    publish-logs publish-now publish-state puntos-de-interes purge qr-code-tags qr-codes quarantined quota
    recent reconciliation recurrence recurrentes referrals refunds register register-late reject render
    reopen reorder replace-email replies request-changes requeue reset resolve-preview
    resolved restore resume retired-versions retirement retry retry-provider-calls revalidate
    revalidation reverse review review-benefit review-content reviews revocation revoke
    revoke-preview rewards role-grants roles rotate rotate-key rotate-secret runs schedule
    schedules search security security-logs send seo session-recording settings
    settle-remainder shapes signin signup-as-host simulate sistema skip-next skip-until social spend
    sponsors sponsorship sponsorship-levels sponsorship-packages sponsorships stats status
    stuck subscribers subscriptions summary suppressions suscriptores sync-models system tags templates
    terms test-send thresholds tickets toggle top translate trend trial-summary trials
    trusted-editor type umami unallocated unban unpause unread-count upload usage usages user
    user-moderation users usuarios v1 venues verify version-publication versions vertical-deadlines
    resenas videos views void whatsapp-assistant whatsapp-link-reviews whatsapp-spend
`;

/** Route words that are safe to send. See the file header. */
export const KNOWN_SEGMENTS: ReadonlySet<string> = new Set(SEGMENTS.trim().split(/\s+/));
