/**
 * Admin IA — Dashboard Configs (SPEC-155)
 *
 * Defines the per-role dashboard objects consumed by the config-driven IA
 * system (SPEC-154). Phase 5 (T-029..T-033) replaces the placeholder stubs
 * with the real widget definitions per the card set in
 * `.claude/audit/admin-redesign/proposals/03c-dashboards-redefinition.md`.
 *
 * ## Structure
 *
 * The ADMIN / SUPER_ADMIN shared model uses a "base + extension" pattern:
 *
 * - `adminBaseDashboard`     — 7 widgets (cards A–G), shared between ADMIN
 *                              and SUPER_ADMIN. ADMIN role points directly to
 *                              this dashboard and sees only cards A–G.
 * - `superAdminOnlySection`  — 1 widget (card H) with `onMissing: 'hide'`.
 *   (HOS-1416: card I, the billing-metrics widget, was removed.)
 *                              Never included in `adminBaseDashboard`. Exported
 *                              as a named object so the renderer can reference it.
 * - `superAdminDashboard`    — Assembled from `adminBaseDashboard.widgets` +
 *                              `superAdminOnlySection.widgets` (8 total).
 *                              SUPER_ADMIN role points to this dashboard.
 *
 * ## DeferredWidget contract
 *
 * Slots whose backend is deferred to a future spec use a phase-2 type (e.g.
 * `type: 'callout'`) with a special `config.deferred` object so the renderer
 * can delegate to `DeferredWidget`. Each deferred slot carries:
 *   - `config.deferred: true`
 *   - `config.phaseSpec`: the spec that will deliver the data (e.g. "SPEC-159")
 *   - `config.description` (optional): human-readable description of the slot
 *
 * @see apps/admin/src/config/ia/schema.ts  — Dashboard / Widget type contracts
 * @see .claude/audit/admin-redesign/proposals/03c-dashboards-redefinition.md
 * @see apps/admin/src/lib/dashboard-sources/admin.ts   — ADMIN source IDs
 * @see apps/admin/src/lib/dashboard-sources/super.ts   — SUPER source IDs
 */

import type { DashboardInput } from './schema';

// ============================================================================
// adminBaseDashboard — cards A–G (shared between ADMIN and SUPER_ADMIN)
// ============================================================================

/**
 * Base dashboard shared by both the ADMIN and SUPER_ADMIN roles — 7 cards A–G.
 *
 * Card set (SPEC-155 §3 / 03c ADMIN section):
 *   A — Estadísticas de entidades   (kpi,    source: admin.entities.counts — 6 KPIs)
 *   B — Alojamientos                (list,   source: admin.accommodations.latest)
 *   C — Editorial                   (list,   source: admin.editorial.summary)
 *   D — Crons                       (list,   source: admin.crons.list + DeferredWidget for failed/last-run)
 *   E — Estado del sistema          (status, source: admin.system.health + DeferredWidget for maintenance)
 *   F — Pendiente de moderación     (kpi,    source: admin.moderation.pending + DeferredWidget for reviews-pending)
 *   G — Usuarios                    (chart,  source: admin.users.stats)
 *
 * ADMIN role points directly to `adminBaseDashboard`.
 * SUPER_ADMIN role points to `superAdminDashboard`, which assembles this base
 * plus `superAdminOnlySection` (card H; card I removed by HOS-1416).
 *
 * @example
 * ```ts
 * import { dashboards } from '@/config/ia/dashboards';
 * dashboards.adminBaseDashboard.widgets.length; // 7
 * ```
 */
const adminBaseDashboard: DashboardInput = {
    widgets: [
        // Card A — Estadísticas de entidades
        // 6 content KPIs: accommodations, destinations, events, posts, attractions, users
        // source: admin.entities.counts (registered in dashboard-sources.ts T-017 built-in)
        {
            id: 'admin-card-a',
            type: 'kpi',
            label: {
                es: 'Estadísticas de entidades',
                en: 'Entity statistics',
                pt: 'Estatísticas de entidades'
            },
            scope: 'all',
            // Bento: full-width hero — 6 horizontal KPI tiles benefit from max width.
            gridSpan: { cols: 3 },
            config: { source: 'admin.entities.counts', accent: 'river', icon: 'chart' }
        },

        // Card B — Alojamientos
        // latest published accommodations (top 5 by published_desc)
        // source: admin.accommodations.latest
        {
            id: 'admin-card-b',
            type: 'list',
            label: {
                es: 'Últimos alojamientos',
                en: 'Latest accommodations',
                pt: 'Últimas hospedagens'
            },
            scope: 'all',
            // Bento: tall (1×2) — vertical list of 5 needs height to breathe.
            gridSpan: { rows: 2 },
            config: {
                source: 'admin.accommodations.latest',
                accent: 'river',
                icon: 'buildings',
                maxItems: 5,
                actionPerItem: {
                    label: { es: 'Ver', en: 'View', pt: 'Ver' },
                    hrefTemplate: '/accommodations/{id}'
                }
            }
        },

        // Card C — Editorial
        // featured upcoming events + recent draft posts + draft events + posts this month
        // source: admin.editorial.summary (fetches all 4 in parallel)
        {
            id: 'admin-card-c',
            type: 'kpi',
            label: {
                es: 'Editorial',
                en: 'Editorial',
                pt: 'Editorial'
            },
            scope: 'all',
            config: {
                source: 'admin.editorial.summary',
                accent: 'terracotta',
                icon: 'article'
            }
        },

        // Card D — Crons
        // cron job list + each job's last-run status (SPEC-161 run-history wired in)
        // source: admin.crons.list (jobs + GET /admin/cron/runs/summary, enriched)
        {
            id: 'admin-card-d',
            type: 'list',
            label: {
                es: 'Crons',
                en: 'Crons',
                pt: 'Crons'
            },
            scope: 'all',
            permissions: ['SYSTEM_MAINTENANCE_MODE'],
            onMissing: 'hide',
            // Bento: big square (2×2) — grouped list with categories + scrollable body.
            gridSpan: { cols: 2, rows: 2 },
            config: {
                source: 'admin.crons.list',
                accent: 'teal',
                icon: 'clock',
                // Categories render as collapsible panels (all collapsed by
                // default) with a per-category failure badge (SPEC-161 UX).
                collapsibleGroups: true
            }
        },

        // Card E — Estado del sistema
        // system health (db/redis/api status)
        // source: admin.system.health (30s stale time, not 60s)
        // type: 'status' — renders via StatusWidget with the health state badge
        // (up / degraded / down → success / warning / destructive).
        // DeferredWidget for maintenance-mode flag sub-slot (SPEC-161 — no spec yet).
        {
            id: 'admin-card-e',
            type: 'status',
            label: {
                es: 'Estado del sistema',
                en: 'System health',
                pt: 'Estado do sistema'
            },
            scope: 'all',
            permissions: ['SYSTEM_MAINTENANCE_MODE'],
            onMissing: 'hide',
            // Bento: wide (2×1) — 3 chips + 4 metric tiles row needs horizontal room.
            gridSpan: { cols: 2 },
            config: {
                source: 'admin.system.health',
                accent: 'forest',
                icon: 'activity',
                variantMap: {
                    up: 'success',
                    degraded: 'warning',
                    down: 'destructive'
                },
                deferredSlots: [
                    {
                        phaseSpec: 'SPEC-161',
                        description:
                            'Estado del modo mantenimiento — pendiente de confirmación de la flag SYSTEM_MAINTENANCE_MODE.'
                    }
                ]
            }
        },

        // Card F — Pendiente de moderación
        // unified pending-moderation count across accommodations/destinations/posts/events
        // source: admin.moderation.pending (new aggregator endpoint from Phase 1)
        // DeferredWidget for reviews-pending sub-slot (SPEC-166)
        {
            id: 'admin-card-f',
            type: 'kpi',
            label: {
                es: 'Pendiente de moderación',
                en: 'Pending moderation',
                pt: 'Pendente de moderação'
            },
            scope: 'all',
            permissions: ['ACCOMMODATION_MODERATION_CHANGE'],
            onMissing: 'hide',
            config: {
                source: 'admin.moderation.pending',
                accent: 'warning',
                icon: 'shield',
                deferredSlots: [
                    {
                        phaseSpec: 'SPEC-166',
                        description:
                            'Reseñas pendientes de moderación — disponible cuando se implemente el endpoint de conteo de reseñas en cola.'
                    }
                ]
            }
        },

        // Card G — Usuarios
        // users by role + new users registration trend
        // source: admin.users.stats (registered in dashboard-sources.ts T-017 built-in)
        {
            id: 'admin-card-g',
            type: 'chart',
            label: {
                es: 'Usuarios',
                en: 'Users',
                pt: 'Usuários'
            },
            scope: 'all',
            permissions: ['USER_READ_ALL'],
            onMissing: 'hide',
            // Bento: wide (2×1) — horizontal ranking bars need width to show role spread.
            gridSpan: { cols: 2 },
            config: {
                source: 'admin.users.stats',
                chartType: 'ranking',
                accent: 'purple',
                icon: 'users',
                // HOS-296 §7.3 (OQ-5): with multi-role a user contributes to
                // every bucket they hold, so Σ bars > total users is CORRECT.
                // Say so in the UI or the number reads as broken.
                noteKey: 'admin-dashboard.widgets.usersByRole.multiRoleNote'
            }
        },

        // Card VIEWS — Vistas de plataforma (SPEC-197 T-015)
        // Platform-wide view-count summary per entity type (ACCOMMODATION / POST / EVENT).
        // Source: admin.views.summary (requires ANALYTICS_VIEW — ADMIN + SUPER_ADMIN only).
        // Uses type 'views' → ViewsWidget (WindowToggle + 3-row admin summary).
        // The card is present ONLY in adminBaseDashboard (and therefore superAdminDashboard).
        {
            id: 'admin-card-views',
            type: 'views',
            label: {
                es: 'Vistas de plataforma',
                en: 'Platform views',
                pt: 'Visualizações da plataforma'
            },
            scope: 'all',
            permissions: ['ANALYTICS_VIEW'],
            onMissing: 'hide',
            // Bento: wide (2×1) — three entity-type rows read better with horizontal room.
            gridSpan: { cols: 2 },
            config: {
                source: 'admin.views.summary',
                accent: 'sky',
                icon: 'activity',
                emptyText: 'Sin vistas registradas',
                emptyDescription:
                    'Las vistas aparecerán a medida que los visitantes accedan al contenido.',
                errorText: 'No pudimos cargar las vistas',
                errorDescription: 'Probá actualizar el panel.'
            }
        }
    ]
};

// ============================================================================
// superAdminOnlySection — card H (SUPER_ADMIN-exclusive; card I removed by HOS-1416)
// ============================================================================

/**
 * SUPER_ADMIN-exclusive section — card H, gated by `onMissing: 'hide'`.
 *
 * These widgets are absent from `adminBaseDashboard` and present only in
 * `superAdminDashboard`. The `onMissing: 'hide'` on each widget acts as a
 * belt-and-suspenders guard: any renderer path that evaluates widgets against
 * permission gates will also hide them from non-SUPER_ADMIN users.
 *
 * Card set (SPEC-155 §3 / 03c SUPER_ADMIN section):
 *   H — Audit Logs             — ALL sub-slots deferred (SPEC-162/163/Sentry)
 *
 * (HOS-1416: card I "Estadísticas de billing" — source `super.billing.stats`
 * — was removed with the legacy billing surface.)
 *
 * SPEC-155 AC-7: every widget here MUST carry `onMissing: 'hide'`.
 * SPEC-155 AC-31: ADMIN never receives these cards — they are absent from
 * `adminBaseDashboard` by config (not by permission check).
 *
 * @example
 * ```ts
 * import { superAdminOnlySection } from '@/config/ia/dashboards';
 * superAdminOnlySection.widgets.every(w => w.onMissing === 'hide'); // true
 * ```
 */
export const superAdminOnlySection: DashboardInput = {
    widgets: [
        // Card H — Audit Logs (SUPER_ADMIN-only)
        // All three sub-slots are deferred — no queryable backend today:
        //   1. Admin actions audit log (SPEC-162 — logger-only, no queryable endpoint)
        //   2. Security log (SPEC-162 — same infrastructure gap)
        //   3. Sentry errors 24h (SPEC-163 — Sentry write-only, no API proxy)
        //
        // The entire card is a DeferredWidget cluster. `onMissing: 'hide'` means
        // it is invisible until the backend lands.
        {
            id: 'super-card-h',
            type: 'callout',
            label: {
                es: 'Audit Logs',
                en: 'Audit Logs',
                pt: 'Audit Logs'
            },
            scope: 'all',
            onMissing: 'hide',
            config: {
                // All three sub-slots use DeferredWidget — no source registered
                deferredSlots: [
                    {
                        phaseSpec: 'SPEC-162',
                        description:
                            'Registro de acciones de administración — disponible cuando se implemente el endpoint de auditoría.'
                    },
                    {
                        phaseSpec: 'SPEC-162',
                        description:
                            'Log de seguridad — disponible cuando se implemente el endpoint de log de seguridad.'
                    },
                    {
                        phaseSpec: 'SPEC-163',
                        description:
                            'Errores Sentry (últimas 24h) — disponible cuando se implemente la integración proxy con la API de Sentry.'
                    }
                ]
            }
        }

        // (HOS-1416: card I "Estadísticas de billing" — source
        // `super.billing.stats` — was removed with the legacy billing surface.)
    ]
};

// ============================================================================
// superAdminDashboard — assembled base (A–G) + super-only section (H–I)
// ============================================================================

/**
 * Assembled dashboard for the SUPER_ADMIN role — 8 cards.
 *
 * Built by spreading the widgets from `adminBaseDashboard` (cards A–G, shared)
 * and `superAdminOnlySection` (card H, `onMissing: 'hide'`).
 *
 * SUPER_ADMIN role config points to this key. ADMIN role config points to
 * `adminBaseDashboard` — it never sees cards H or I because they are absent
 * from that dashboard (SPEC-155 AC-31).
 *
 * The spread construction means editing the source constants automatically
 * updates this assembled dashboard — no manual duplication required.
 *
 * @example
 * ```ts
 * import { dashboards } from '@/config/ia/dashboards';
 * dashboards.superAdminDashboard.widgets.length; // 9 (7 base + 2 super-only)
 * ```
 */
// NOTE: superAdminDashboard (the original without whatsNew) is now replaced
// by superAdminDashboardWithWn below. It is kept here as a comment reference
// only: widgets: [...adminBaseDashboard.widgets, ...superAdminOnlySection.widgets]

// ============================================================================
// Registry export
// ============================================================================

/**
 * Registry of all admin dashboard definitions, keyed by canonical ID.
 *
 * Role configs reference these IDs in their `dashboard` field.
 * The renderer looks up the active dashboard from this registry.
 *
 * Named source objects (SPEC-155 AC-4):
 * - `adminBaseDashboard`     — ADMIN role + SUPER_ADMIN base section (7 cards)
 * - `superAdminOnlySection`  — SUPER_ADMIN-exclusive card H (`onMissing:'hide'`)
 *
 * Role-facing entries:
 * - `superAdminDashboard`    — SUPER_ADMIN role (assembled: 9 cards = base + super-only)
 *
 * @example
 * ```ts
 * import { dashboards } from '@/config/ia/dashboards';
 * const widgets = dashboards['adminBaseDashboard'].widgets;  // 7 widgets
 * const allWidgets = dashboards['superAdminDashboard'].widgets; // 9 widgets
 * ```
 */
// ============================================================================
// Shared What's New widget (SPEC-175 T-017)
// ============================================================================

/**
 * "Últimas novedades" list widget — present on both role dashboards.
 *
 * Source: `whats-new.recent` (registered in dashboard-sources/whats-new.ts).
 * Scope: `'all'` — the endpoint only requires an authenticated session;
 *   the role filter is applied server-side, not client-side.
 *
 * Footer 'Ver todas' → opens WhatsNewPanel (via `'whats-new-panel'` action key
 *   resolved by WhatsNewDashboardController via WidgetActionHandlersContext).
 * Per-item 'Ver' → opens WhatsNewModal for that entry (via `'whats-new-entry'`
 *   action key, same resolution path).
 *
 * Callbacks are NOT in this config (it is serializable TypeScript). They are
 * registered at runtime by WhatsNewDashboardController in AppLayout.tsx.
 */
const whatsNewWidget = {
    id: 'whats-new',
    type: 'list',
    label: {
        es: 'Últimas novedades',
        en: "What's New",
        pt: 'Novidades'
    },
    // Half-width (2 of 6 columns at lg) — wide enough for entry titles.
    gridSpan: { cols: 2 },
    scope: 'all',
    config: {
        source: 'whats-new.recent',
        maxItems: 4,
        accent: 'sky',
        icon: 'SparkleIcon',
        emptyText: 'Sin novedades',
        emptyDescription: 'No hay novedades para tu rol todavía.',
        errorText: 'No pudimos cargar las novedades',
        errorDescription: 'Probá actualizar el panel.',
        actionPerItem: {
            label: { es: 'Ver', en: 'View', pt: 'Ver' }
            // No hrefTemplate → renders as button, dispatched to 'whats-new-entry'.
        },
        footerLink: {
            label: { es: 'Ver todas', en: 'See all', pt: 'Ver todas' },
            action: 'whats-new-panel'
        }
    }
} as const satisfies import('./schema').DashboardInput['widgets'][number];

// Append the widget to each role dashboard.
// The spread is necessary because the dashboards are const objects.
const adminBaseDashboardWithWn: DashboardInput = {
    widgets: [...adminBaseDashboard.widgets, whatsNewWidget]
};

// Built from the WithWn base so the structural invariant holds:
// superAdminDashboard.widgets === adminBaseDashboard(.registry).widgets + superAdminOnlySection.widgets
// (t039-super-gating.test.ts asserts this concatenation by id order).
const superAdminDashboardWithWn: DashboardInput = {
    widgets: [...adminBaseDashboardWithWn.widgets, ...superAdminOnlySection.widgets]
};

export const dashboards: Record<string, DashboardInput> = {
    adminBaseDashboard: adminBaseDashboardWithWn,
    superAdminOnlySection,
    superAdminDashboard: superAdminDashboardWithWn
};
