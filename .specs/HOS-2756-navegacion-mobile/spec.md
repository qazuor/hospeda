---
title: Mobile navigation redesign (one Menú, account bottom bar, listing hub)
linear: HOS-2756
statusSource: linear
created: 2026-12-04
type: feature
areas:
  - web
  - api
---

# Mobile navigation redesign (one Menú, account bottom bar, listing hub)

## 1. Summary

This spec replaces the two overlapping mobile menus (the header avatar sheet and the hamburger) with one **«Menú»** button. The button carries a red counter of pending items. Inside `/mi-cuenta` it adds a **fixed bottom tab bar** with four groups: Inicio, Mis negocios, Mis viajes and Mi perfil. It also turns the per-listing editor hub into a single template: **Para atender / Editar la ficha / Herramientas**.

The audience is older and non-technical, so the design is deliberately plain: big targets, an icon plus a word, no accordions, one way to get anywhere.

The approved design (option C, polished) lives in the design canvas:
<https://claude.ai/artifact/GQhnr8FSqhRT3hjVSQTKEn>, rows «Opción C (pulida)». Every screen below refers to a board there by id (`C-host-2`, `C-subs-3`, …).

Delivery: **one spec, four phases, one PR per phase** (owner decision, 2026-12-04).

## 2. Problem

Measured on prod (smoke `prod-2026-12-01`, R-01, 390 px) and verified against `origin/staging`:

1. **Two menus with overlapping content.**
   - The hamburger (`MobileMenu`) holds the site sections, an account card, language and theme.
   - The avatar (`AccountSheet`) holds the full permission-driven account tree (`buildFullAccountMenu`).
   - A user has to guess which one has what.
2. **Business areas are hard to find.** «Mensajes de huéspedes» is reachable only through avatar → «Área anfitrión», a collapsed `<details>`. The hamburger and the desktop dropdown do not have it.
3. **Nothing tells the user something is waiting.**
   - The unread-count endpoints for both inboxes exist (`protected/conversations/unread-count` and `protected/conversations/owner/unread-count`), and both have client wrappers (`apps/web/src/lib/api/endpoints-protected.ts:871`, `:998`).
   - **No caller uses them.**
4. **Labels drift across menus.** Examples: «Inicio» vs «Mi cuenta», «Suscripción» vs «Mi suscripción», «Mis locales» vs «Administrar Comer y salir».
5. **Bug: the general dashboard sends the `messages` row to `mi-cuenta/consultas`** (the guest inbox) even for owners (`apps/web/src/lib/account/general-dashboard.ts:122-126`). Only the description changes.
6. **The listing hub is a flat list.** `editar/index.astro` renders `EditorHub.astro` (one row per section, 13-18 rows). It does not separate «what needs me now» from «edit» and «tools».
7. **Novedades and Ayuda** are tiny icons in the account header only.
8. **Dead code.** `openAccountSheet()` (`apps/web/src/lib/account-sheet-events.ts:5`) is only called from tests.

## 3. Goals

- **G-1** One entry point on mobile: a «Menú» button in every header, with a pending counter.
- **G-2** Inside the account, a fixed bottom bar whose four buttons **never change** by context. The parent tab stays highlighted deep inside its section (owner decision, 2026-12-04).
- **G-3** A single extensible «pending items» source of truth. It feeds both the Menú counter and Inicio › Para atender. Adding a new kind of pending item (overdue plan, draft missing data, …) is an API-only change.
- **G-4** One «Mis negocios» page listing every owned listing, whatever its vertical.
- **G-5** One listing-hub template for accommodation, venue and experience.
- **G-6** Language and theme leave the menu for signed-in users. They live in Mi perfil › Preferencias, which already has them.

## 4. Non-goals

- **NG-1** Desktop (≥1025 px public header, ≥64rem account header) stays as is. Desktop gets only the shared label fixes from §8.6.
- **NG-2** Public pages keep `MobileDock` (the listing contact bar, Filtros, Lista/Mapa, AI FAB, compare bar) **unchanged**. The account bottom bar never renders on public pages.
- **NG-3** No inbox for venues or experiences. `conversations` links only to accommodations, which is a separate product decision.
- **NG-4** The billing UX fixes found during design go to separate linked issues (see §13):
  - confirm before sign-out, and always land on home with a toast;
  - a button on CHARGE_DECLINED;
  - own screens for change plan, pause and cancel.
- **NG-5** The subscription screens keep today's content. This spec only changes how you reach them, via Mi perfil.
- **NG-6** Only the four MVP pending sources ship (§7.1). The others are listed as planned and must fit without a contract change.

## 5. Current baseline

All paths are under `apps/web/src/` unless they say otherwise. They are verified on `origin/staging` (2026-12-04).

### 5.1 Headers

- **Public header: `layouts/Header.astro`.**
  - Below 1025 px it shows the logo, `PublishMenu`, `AccountSheet` (avatar, signed in only) and the hamburger (`[data-mobile-toggle]`, `:226-235`). `UserMenu` is `display:none` below 1025 px (`:443-451`).
  - `MobileMenuIsland` mounts after the header (`:240-249`).
  - Session reaches it only as an SSR **hint** (`Astro.locals.user ?? null`, `:93-112`), which is null on cacheable routes. The islands are `client:load`, and they refine that hint from `/api/v1/public/auth/me`, cached 60 s in sessionStorage as `authMeSnapshot` (`lib/auth-cache.ts:29-32`).
- **Account header: `layouts/AccountHeader.astro`.**
  - It uses the same islands, plus `WhatsNewCountPill` and a help icon at every width (`:114-140`).
  - The avatar (`AccountSheet`) shows below 64rem. The hamburger (`[data-account-mobile-toggle]`, wired by `lib/account-menu-toggle.ts`) hides from 80rem.
  - «Publicar» is hidden below 48rem.
  - The header is 4rem tall, sticky, at `--z-nav`.
- **`components/shared/navigation/AccountSheet.client.tsx`** reads `useAccountPermissions` and renders a bottom `Drawer` with `AccountSidebar(buildFullAccountMenu(...))`, the admin link and sign-out. It renders `null` for guests and refuses to open at ≥1025 px (`:51`, `:69`).
- **`MobileMenu.client.tsx` and `MobileMenuAccountSection.client.tsx`**:
  - site sections;
  - the «Publicar» accordion;
  - the account card (Editar perfil, Favoritos, Suscripción, Cerrar sesión);
  - Idioma and Tema.

### 5.2 Account layout

- **Layout chain.** `layouts/AccountLayout.astro` (reads the session, builds `navModel`, `:52-91`) → `layouts/AccountShell.astro` (session-blind, receives `navModel`) → `BaseLayout`.
- **Chrome slots.** `AccountShell` fills BaseLayout's `chrome-header`, `chrome-footer` and `chrome-toasts`. Its `chrome-footer` slot holds `AccountFooter`, so **no dock renders on account pages** (`AccountShell.astro:75-83`).
- **`AccountBar`** is a sticky breadcrumb: top 4rem, z 10, below 63.99rem.
- **Editors** use `EditorSectionLayout`, `ListingEditorSectionLayout` and `EditorShellLayout`. `StickySaveBar` is `position:fixed; bottom:0; z-index:20` below 64rem, with safe-area padding.
- **Cookie banner.** `CookieConsentBanner` is fixed at the bottom, `--z-cookie-banner` (9000). It publishes `--bottom-safe-inset`.
- **Z scale** (from `packages/design-tokens`):

  | Token | Value |
  |---|---|
  | content | 10 |
  | nav | 50 |
  | floating-dock | 55 |
  | dropdown | 60 |
  | popover | 70 |
  | modal | 100 |
  | toast | 200 |
  | cookie-banner | 9000 |
  | mobile-menu | 9100 |

### 5.3 Nav model

- **`lib/account-nav-model.ts`** exports `buildAccountNavModel(input)` (`:156`).
  - Input: `roles`, `permissions`, `ownsHostTradeListing`, `ownsPartner`, `mcpEnabled`, `billingPresence`, `activeSection`.
  - Returns `{groups, doors, activeLabelKey, shell}`.
- **`lib/account-nav-shell.ts`**:
  - `buildShellNavModel` (`:296`);
  - `buildFullAccountMenu` (`:339`) returns home, then the business groups, then personal;
  - `BUSINESS_SECTION_KEYS`.
- **`config/navigation.ts`**:
  - `ACCOUNT_NAV_GROUPS` (`:160`) with group ids `cuenta`, `anfitrion`, `comercio-venue`, `comercio-experience`, `editorial`, `turista` and `proveedor`;
  - `getNavForSurface({surface, visibility})` (`:567`), where `surface` is `sidebar | avatar | mobile`.
- **Tests:**
  - `test/lib/account-nav-model.test.ts` (35)
  - `account-nav-shell.test.ts` (10)
  - `test/config/navigation.test.ts` (23)
  - `navigation-gating.test.ts` (9)
  - `nav-avatar.test.ts` (8)
  - `account-nav-listing-areas` (7)
  - `account-nav-promotions-per-vertical` (7)

### 5.4 Pending signals available today

| Signal | API | Web wrapper | Callers |
|---|---|---|---|
| Guest unread conversations | `GET /api/v1/protected/conversations/unread-count` (`apps/api/src/routes/conversations/protected/unread-count.ts`) | `conversationsApi.getUnreadCount()` | none |
| Owner unread conversations (accommodation only) | `GET /api/v1/protected/conversations/owner/unread-count` | `ownerConversationsApi.getUnreadCount()` | none |
| Pending benefit usages | host-trade `/usages/pending` count | `hostTradesApi.countPendingUsages()` (`endpoints-protected.ts:1914`) | `BenefitUsagesCountPill` |
| Unanswered received reviews | **no count endpoint**. `GET /api/v1/protected/me/received-reviews?unanswered=true` lists them through `AccommodationReviewReplyService.listReceived` (`apps/api/src/routes/user/protected/received-reviews.ts`) | — | `ReceivedReviewsPanel` |

### 5.5 Pages that the new navigation points to

All live under `pages/[lang]/mi-cuenta/`.

- **Inicio:** `index.astro` (`activeSection="mi-cuenta"`), built by `lib/account/general-dashboard.ts`.
- **Per-area dashboards:** `host-dashboard.astro`, `tablero-locales.astro`, `tablero-experiencias.astro`.
- **Lists:**
  - `propiedades/index.astro` (accommodations);
  - `comercio/index.astro` (venues and experiences, through `ownerListPath({vertical})`).
- **Listing hub (exists):** `propiedades/[id]/editar/index.astro` and `comercio/[vertical]/[id]/editar/index.astro`. Both render `EditorHub.astro`.
- **Sections:** each section is its own route, listed in `lib/editor/accommodation-editor-sections.ts` and `lib/editor/listing-section-presentation.ts`.
- **QR:** `…/[id]/codigo-qr.astro`.
- **Inboxes and reviews:** `consultas`, `consultas-propietario`, `resenas-recibidas`, `usos-de-beneficio`.
- **Personal pages:** `preferencias` (`PreferenceToggles.client.tsx` already has theme and language), `suscripcion`, `complementos`, `recibos`, `favoritos`, `historial-busquedas`, `alertas`, `resenas`, `recomendaciones`, `ofertas-exclusivas`, `newsletter.astro`, `asistentes-ia`, `novedades`, `ayuda`, `editar` (profile).

### 5.6 Sign-out today (two behaviours)

- `lib/sign-out.ts` `signOutAndClearClientState()` returns `{ok}`. `AccountSheet` then **reloads the same URL**.
- `lib/navigation/sign-out.ts` `signOutFromNavigation({locale})` **always redirects to `/{lang}/`**. It is used by `UserMenu` and `MobileMenuAccountSection`.

## 6. Proposed design

### 6.1 Phase map

| Phase | PR | Ships | Canvas boards |
|---|---|---|---|
| **P1** | `[HOS-2756] feat: pending items API + mobile Menú` | `GET /protected/me/pending` with the 4 MVP sources; the «Menú» button with counter replaces the avatar and hamburger below 1025 px (public) and below 64rem (account); the menu content for anonymous and signed-in users; the `general-dashboard` messages bug fix | `C-anon-*`, `C-tur-1`, `C-host-1` |
| **P2** | `[HOS-2756] feat(web): account bottom bar + Inicio/Mis viajes/Mi perfil` | The `AccountTabBar`; the Inicio «Para atender» block fed by the same API; the hub pages for Mis viajes and Mi perfil; the bar hides in editors | `C-*-inicio`, `C-tur-*`, `C-*-perfil`, `C-out-1` |
| **P3** | `[HOS-2756] feat(web): Mis negocios` | The `/mi-cuenta/negocios` page: one row per owned listing across verticals, the shared tools, editorial content, the admin panel link; «Mi contenido» naming for editor-only accounts | `C-host-3`, `C-hv-2`, `C-ed-2`, `C-multi-2`, `C-sa-2` |
| **P4** | `[HOS-2756] feat(web): listing hub template` | `EditorHub` regrouped into Para atender / Editar la ficha / Herramientas, plus «Ver la ficha como la ven los turistas»; same template for the three verticals; partner page aligned | `C-host-4`, `C-hv-3`, `C-multi-3` |

Each phase is shippable alone and leaves the app coherent. P1 must not leave a page with both the old and the new entry points. Only the last PR (P4) carries `Closes HOS-2756`, and intermediate PRs never carry a magic word.

### 6.2 Pending items (P1, API + service)

**Contract** (Zod, in `@repo/schemas`, new file `packages/schemas/src/api/user/pending-items.schema.ts`):

```ts
/** Every kind of pending item the platform can report. Append-only. */
export const PendingItemKindSchema = z.enum([
    'guest_unread_messages',
    'owner_unread_messages',
    'benefit_usages_to_confirm',
    'reviews_to_answer',
    // planned (NG-6), declared now so the web can already map labels/icons:
    'plan_payment_overdue',
    'draft_missing_publish_data'
]);

export const PendingItemSchema = z.object({
    kind: PendingItemKindSchema,
    count: z.number().int().positive(),      // a source with 0 is omitted, never sent as 0
    href: z.string().startsWith('/'),        // locale-less path, the web prefixes /{lang}
    severity: z.enum(['info', 'warning', 'critical'])
});

export const PendingItemsResponseSchema = z.object({
    total: z.number().int().nonnegative(),   // sum of items[].count
    items: z.array(PendingItemSchema).readonly(),
    partial: z.boolean()                      // true if any source failed (see 6.2.3)
});
```

**Service** (`packages/service-core/src/services/pending-items/`):

- `pending-source.ts` defines the port:

  ```ts
  export interface PendingSource {
      readonly kind: PendingItemKind;
      /** Cheap eligibility check from the actor alone (permissions, owned verticals). No I/O when false. */
      appliesTo(input: { actor: Actor }): boolean;
      /** Returns the count (0 = nothing pending). Must not throw for "no data". */
      count(input: { actor: Actor }): Promise<{ count: number }>;
      readonly href: string;
      readonly severity: 'info' | 'warning' | 'critical';
  }
  ```

- `pending-items.service.ts` exports `PendingItemsService.listForActor({ actor })`:
  - It runs every source whose `appliesTo` is true, **in parallel**, each one with a 1 500 ms timeout.
  - It drops zero counts and sorts the rest by severity, then by registry order.
  - It returns `{ total, items, partial }`.
- `sources/*.ts`: one file per source. `sources/index.ts` exports the **registry** (an ordered `readonly PendingSource[]`). **Adding a source means one new file plus one line in the registry**, and nothing else changes. A test asserts that every non-planned `PendingItemKind` has exactly one registered source.

**MVP sources:**

| kind | appliesTo | count implementation | href | severity |
|---|---|---|---|---|
| `guest_unread_messages` | every signed-in non-guest actor | reuse the logic behind `conversations/protected/unread-count.ts` (`ConversationService`) | `/mi-cuenta/consultas` | info |
| `owner_unread_messages` | actor owns ≥1 accommodation | reuse the logic behind `conversations/protected/owner/unread-count.ts` | `/mi-cuenta/consultas-propietario` | warning |
| `benefit_usages_to_confirm` | actor is the counterpart of host-trade usages (same rule as the `/usages/pending` route) | reuse the host-trade pending-usages count | `/mi-cuenta/usos-de-beneficio` | warning |
| `reviews_to_answer` | actor owns ≥1 accommodation **and** the effective set grants `respond_reviews` (otherwise they cannot reply, so the item would only be noise) | **new** `AccommodationReviewReplyService.countUnansweredReceived({ actor })`, the same filter as `listReceived({ unanswered: true })`, as one `count(*)` query | `/mi-cuenta/resenas-recibidas?filtro=sin-responder` | info |

Today `ReceivedReviewsPanel.client.tsx` keeps its filter in component state (`Filter = 'all' | 'unanswered'`, `:51`). In P1 it reads `?filtro=sin-responder` from the URL as its initial filter, with a unit test, so the link opens straight on the unanswered list.

**Planned sources** are not built in this spec. They must fit the contract unchanged:

- `plan_payment_overdue`: a subscription in `GRACE_PERIOD` or `CHARGE_DECLINED`. Severity critical, href `/mi-cuenta/suscripcion`.
- `draft_missing_publish_data`: a listing in draft whose publication preconditions fail. Severity warning, href to that listing's hub.

**6.2.3 Failure policy.**

- A source that throws or times out is logged with `@repo/logger` (warn, with its `kind`), and the request continues. The service then excludes that source and returns `partial: true`.
- The endpoint never returns 5xx because one source failed.
- If **every** source fails, it returns 200 with `{ total: 0, items: [], partial: true }`.

**Route** (`apps/api/src/routes/user/protected/pending-items.ts`, mounted in `user/protected/index.ts`):

- `createProtectedRoute`, `GET /me/pending`, no query params. It answers with `PendingItemsResponseSchema` through `ResponseFactory`.
- It follows the error contract (`apps/api/docs/error-contract.md`): a guest actor gets 401 (`isGuestActor(actor)`, never `!actor?.id`). It declares no `requiredPermissions`, because every source decides by itself through `appliesTo`.
- Response header: `Cache-Control: private, no-store`.

**Web client** (`lib/api/endpoints-protected.ts`): `pendingItemsApi.get()`.

**Client cache** (`lib/pending-items-cache.ts`):

- It is a sessionStorage snapshot under `pendingItemsSnapshot`, with a 60 s TTL, the same pattern as `authMeSnapshot`.
- It is invalidated on sign-out (added to `signOutAndClearClientState` and `signOutFromNavigation`) and when the user lands on any `href` page of an item. Visiting the inbox should make the counter catch up on the next navigation.
- **No polling.**

### 6.3 Menú button and menu sheet (P1)

- **New island:** `components/shared/navigation/MainMenu.client.tsx`.
  - The trigger is the word «Menú» plus an icon, ≥48×48 px, with a red badge showing `total` (`99+` cap).
  - It sits in `Header.astro` below 1025 px and in `AccountHeader.astro` below 64rem, in the slot where the avatar and hamburger were.
  - It renders the sheet with the kit `Drawer` (side `right`, full height, focus-trapped, `--z-mobile-menu`).
- **Badge rules.**
  - Shown only when `total > 0`.
  - `aria-label` = `nav.mainMenu.openWithCount` («Abrir menú, tenés {{count}} cosas para atender»), or `nav.mainMenu.open` when there are none.
  - With `partial: true` and `total: 0` it shows nothing. A failure is never shown as a scary state.
- **Session.** The island takes the existing SSR hint plus `/auth/me` refinement (the same as `MobileMenuIsland` today), so pages stay session-blind. `pendingItemsApi` is called only once the island knows the user is signed in.
- **Sheet content, anonymous** (board `C-anon-1`):
  1. «Bienvenido», then the big buttons «Iniciar sesión» and «Crear cuenta».
  2. «El sitio»: Alojamientos, Destinos, Eventos, Comer y salir (Gastronomía, Noche), Experiencias, Blog, Contacto. These are today's `navItems`.
  3. «Publicar»: today's three entries, shown as plain rows, not an accordion.
  4. Idioma and Tema, with today's controls from `MobileMenu.preferences`.
- **Sheet content, signed in** (boards `C-tur-1`, `C-host-1`):
  1. Avatar, name, and «Tenés N cosas para atender» (or «Todo al día»).
  2. A big blue button «Ir a mi cuenta», with the same badge, to `/mi-cuenta`.
  3. «El sitio» sections, as above.
  4. «Publicar» rows, as above.
  5. **No Idioma or Tema** (G-6), and **no sign-out**. Sign-out lives in Mi perfil (§6.4).
- **Removed below the breakpoints:**
  - the avatar trigger (`AccountSheet`);
  - both hamburgers (`[data-mobile-toggle]`, `[data-account-mobile-toggle]`);
  - `MobileMenuIsland`.
  - On desktop, `UserMenu` stays.
  - Once nothing mounts them, delete these files with their tests: `AccountSheet.client.tsx`, `lib/account-sheet-events.ts` (dead `openAccountSheet`), `MobileMenu*.tsx`, `MobileMenuIsland.astro`, `lib/account-menu-toggle.ts`.
- **Account header** keeps the What's New and help icons at every width (unchanged).
- **Bug fix in P1:** in `lib/account/general-dashboard.ts`, the `messages` row points to `mi-cuenta/consultas-propietario` when `isOwner` and the actor owns ≥1 accommodation. Otherwise it points to `mi-cuenta/consultas`. This ships with a regression test.

### 6.4 Account bottom bar and personal hubs (P2)

- **New component:** `components/account/AccountTabBar.astro`.
  - It is static `<nav>` markup: the tabs are links, so it needs no island. The badge on Inicio is a tiny island, `AccountTabBarBadge.client.tsx`, that reads the same `pendingItemsApi` cache.
  - It mounts from `AccountShell.astro` (which stays session-blind) and receives `tabs` and `activeTab` from `AccountLayout` through `navModel`.
  - It shows below 64rem only, `position: fixed; bottom: var(--bottom-safe-inset, 0)` plus the safe-area inset, at `--z-nav`.
  - `AccountShell` adds bottom padding equal to the bar height (64 px + safe-area), so no content is hidden.
- **Tabs** come from a new pure function `buildAccountTabs({ groups, roles, permissions, ownsPartner })` in `lib/account-nav-tabs.ts`:

  | Tab | Shown when | href | Label key |
  |---|---|---|---|
  | Inicio | always | `/mi-cuenta` | `account.tabs.home` |
  | Mis negocios / Mi contenido | the actor has any business group (`anfitrion`, `comercio-venue`, `comercio-experience`, `proveedor`, partner) or `ACCESS_PANEL_ADMIN` → «Mis negocios»; only `editorial` → «Mi contenido» | `/mi-cuenta/negocios` | `account.tabs.business` / `account.tabs.content` |
  | Mis viajes | always | `/mi-cuenta/viajes` | `account.tabs.trips` |
  | Mi perfil | always | `/mi-cuenta/perfil` | `account.tabs.profile` |

  A pure tourist therefore sees 3 tabs. The decision is made from groups and permissions, **never from a role** (`check-role-never-decides`).
- **The active tab** comes from `activeSection` through a static map, `ACCOUNT_TAB_FOR_SECTION`, in the same file. Every existing section key maps to exactly one tab, and a test asserts the map is total over all section keys. Examples:
  - `consultas-propietario`, `propiedades`, editor pages → business;
  - `favoritos` → trips;
  - `suscripcion` → profile.
- **The bar never changes its buttons by context** (G-2). Sub-levels are page content: a big «Volver» link, the title, then the list or top tabs.
- **Hidden** on editor section pages (`ListingEditorSectionLayout`, `EditorSectionLayout`, `EditorShellLayout`), where `StickySaveBar` owns the bottom. Implementation: `AccountShell` gets a `hideTabBar` prop, which the editor layouts set.
- **Cookie banner.** The bar sits on `--bottom-safe-inset`, so it rises above the banner while the banner is shown. This is the same mechanism `MobileDock` uses.
- **Inicio** (`index.astro`), boards `C-host-2`, `C-tur-2`:
  - A new top block, «Para atender», is an island that renders `items` from the same API, one big row per item with its count and icon. Labels come from `account.pending.<kind>`.
  - With `total: 0` it shows «Todo al día».
  - The rest of the dashboard stays.
- **New page `/mi-cuenta/viajes`** (board `C-tur-3`) is a hub of big rows: Favoritos, Historial de búsquedas, Alertas de precio, Promociones, Sugerencias, Mis reseñas, Mis consultas. These are today's `turista` group items, with the same permission gating.
- **New page `/mi-cuenta/perfil`** (boards `C-host-5`, `C-out-1`):
  - **Mis datos:** Editar perfil, Suscripción (with the plan name when present), Preferencias («Idioma, tema y avisos»), Newsletter, Asistentes de IA (when `mcpEnabled`), Complementos (only with billing presence, as today).
  - **Ayuda:** Novedades (with the What's New count), Ayuda.
  - **Descubrí más:** today's discovery doors.
  - **Cerrar sesión:** a full-width red row at the bottom. It calls `signOutFromNavigation`, which always goes home (today's hamburger behaviour). The confirmation and toast come later (NG-4).

### 6.5 Mis negocios (P3)

New page `/mi-cuenta/negocios` (boards `C-host-3`, `C-hv-2`, `C-ed-2`, `C-multi-2`, `C-sa-2`). Its sections, in order, each shown only when it applies:

1. **Panel de administración**, only with `ACCESS_PANEL_ADMIN`. It is today's admin link.
2. **Mis fichas:** one row per owned listing across accommodation, venue, experience and partner. Each row shows the name, the vertical, the publication state and a pending badge, and links to that listing's hub. Data comes from the existing owner list endpoints; no new API in P3. If the per-listing pending breakdown is not available yet, the row shows no badge rather than a wrong one.
3. **Para anfitriones:** Directorio de proveedores, Usos del beneficio (today's `anfitrion` extras).
4. **Contenido:** Mis publicaciones, Mis eventos (the `editorial` group).
5. **Accesos de dueño**, only with `ACCESS_PANEL_ADMIN` and no owned listing (board `C-sa-2`). These are today's owner-area dashboards.

Today's per-area dashboards and lists stay reachable from here (no route is removed in this spec).

### 6.6 Listing hub template (P4)

`EditorHub.astro` is regrouped. The routes stay as they are: `propiedades/[id]/editar/` and `comercio/[vertical]/[id]/editar/`.

1. **Header card:** photo, name, vertical, publication state, and «Ver la ficha como la ven los turistas» (public URL, new tab).
2. **Para atender:** the pending items scoped to this listing (owner messages and reviews for accommodations, plus `ListingNotices`). Venue and experience have no inbox (NG-3), so they show only notices, plus the note in board `C-hv-3`.
3. **Editar la ficha:** the six most-used sections as big tiles, then «Ver todas las secciones (N)», which expands today's full list. The tile set per vertical is a static config in `lib/editor/listing-hub-tiles.ts`. N comes from the existing section lists.
4. **Herramientas:** Código QR (existing route), Promociones (where the vertical has them), and the area dashboard.

The partner page (`/mi-cuenta/partner`) gets the same header card and «Herramientas» layout, with no section tiles (board `C-multi-4`).

## 7. Data model / contracts

- **No DB migration.**
- **New schema:** `packages/schemas/src/api/user/pending-items.schema.ts` (§6.2), exported from the package index.
- **New endpoint:** `GET /api/v1/protected/me/pending`. Protected tier, consumed only by `apps/web`.
- **New service method:** `AccommodationReviewReplyService.countUnansweredReceived({ actor }): Promise<Result<{ count: number }>>`.
- **New i18n keys** (es, en, pt), in `packages/i18n/src/locales/<lang>/`:
  - `nav.json` → `nav.mainMenu.{label, open, openWithCount, close, welcome, goToAccount, pendingSummary, allClear, siteSection, publishSection}`
  - `account.json` → `account.tabs.{home, business, content, trips, profile}`, `account.pending.<kind>.{label, description}` for all six kinds, `account.pages.business.*`, `account.pages.trips.*`, `account.pages.profile.*`, `account.hub.{toAttend, editListing, allSections, tools, viewAsTourist}`

### 7.1 Example response

```json
{
  "success": true,
  "data": {
    "total": 4,
    "partial": false,
    "items": [
      { "kind": "owner_unread_messages", "count": 2, "href": "/mi-cuenta/consultas-propietario", "severity": "warning" },
      { "kind": "benefit_usages_to_confirm", "count": 1, "href": "/mi-cuenta/usos-de-beneficio", "severity": "warning" },
      { "kind": "reviews_to_answer", "count": 1, "href": "/mi-cuenta/resenas-recibidas?filtro=sin-responder", "severity": "info" }
    ]
  }
}
```

## 8. UX / UI behavior

### 8.1 Global rules (audience: older, non-technical)

- Body text ≥17 px. Touch targets ≥48×48 px, with ≥8 px between targets.
- Every navigation control shows an icon and a word. There are no icon-only controls in the new menu or bar.
- No accordions in the menu. Lists are flat and grouped by a heading.
- Counters are red with white text and are announced through `aria-label` (§6.3).
- Light and dark themes, through the design tokens. Web styling is CSS Modules (no Tailwind).

### 8.2 Breakpoints

| Surface | New mobile behaviour applies | Desktop (unchanged) |
|---|---|---|
| Public header | `< 1025px` | `≥ 1025px` |
| Account header and bottom bar | `< 64rem` | `≥ 64rem` (sidebar) |

### 8.3 States

- **Menú badge, loading:** no badge (no spinner on the trigger).
- **«Para atender», loading:** a skeleton of 2 rows.
- **Error or `partial`:** the items that arrived are shown. With no items: «Todo al día» if `partial` is false. If `partial` is true: «No pudimos revisar todo lo pendiente. Probá de nuevo en un rato.» with a «Reintentar» button.
- **Signed out mid-session** (the API returns 401): the island drops to the anonymous menu and clears the cache.

### 8.4 Accessibility

- The trigger has `aria-expanded` and `aria-controls`. Focus moves into the drawer, then back to the trigger on close. Esc closes it.
- The bottom bar is a `<nav aria-label="{account.tabs.navLabel}">` with `aria-current="page"` on the active tab.
- It is fully usable with VoiceOver and TalkBack at 200% zoom: the labels wrap and are never truncated.

### 8.5 Interactions with existing fixed elements

- Account pages have no `MobileDock` (unchanged). The bottom bar and `StickySaveBar` never coexist (§6.4).
- The cookie banner pushes the bar up through `--bottom-safe-inset`.
- Toasts (`--z-toast` 200) render above the bar.

### 8.6 Label normalization (also on desktop)

The same concept gets the same word everywhere, across the Menú sheet, the bar, the hubs, `UserMenu` and the sidebar:

| Concept | Label |
|---|---|
| The account home | «Inicio» |
| The subscription page | «Mi suscripción» |
| The owned-listings area | «Mis negocios» |

The `account.nav.*` keys are updated rather than duplicated.

## 9. Acceptance criteria

Each criterion maps to at least one automated test (§12.3).

**P1: pending items API**

- **AC-1** Given a host with 2 unread owner conversations, 1 pending benefit usage, 1 unanswered review and `respond_reviews` granted, when they call `GET /me/pending`, then the response is 200 with `total: 4` and three items ordered warning → info, as in §7.1.
- **AC-2** Given a pure tourist with no unread messages, when they call it, then the response is 200 with `{ total: 0, items: [], partial: false }`.
- **AC-3** Given an accommodation owner without `respond_reviews`, then `reviews_to_answer` is absent even when unanswered reviews exist.
- **AC-4** Given one source throws, when the endpoint is called, then the response is 200, `partial: true`, the other sources are present, and a warn log names the failing `kind`.
- **AC-5** Given a guest actor (no session), when it is called, then the response is 401 `UNAUTHORIZED` per the error contract.
- **AC-6** Given the registry, then every non-planned `PendingItemKind` has exactly one source (static test).
- **AC-7** Given a source returns 0, then its item is omitted, never sent with `count: 0`.

**P1: Menú**

- **AC-8** Given a viewport of 390 px on any public page, then the header shows the logo, «Publicar» and «Menú», and there is no avatar trigger or hamburger in the DOM.
- **AC-9** Given a viewport of 390 px on any `/mi-cuenta` page, then the same holds. The What's New and help icons are still present.
- **AC-10** Given a signed-in host with `total: 4`, then the Menú trigger shows a badge «4», with `aria-label` «Abrir menú, tenés 4 cosas para atender».
- **AC-11** Given an anonymous visitor opens Menú, then the sheet contains «Iniciar sesión», «Crear cuenta», the site sections, the Publicar rows, Idioma and Tema, and no accordion.
- **AC-12** Given a signed-in user opens Menú, then the sheet starts with «Ir a mi cuenta» and contains the site sections and Publicar rows, but **no** Idioma, Tema or «Cerrar sesión».
- **AC-13** Given a viewport ≥1025 px (public) or ≥64rem (account), then the desktop header renders exactly as before (snapshot or visual test unchanged).
- **AC-14** (regression) Given an accommodation owner, when Inicio's messages row is built, then its path is `mi-cuenta/consultas-propietario`. For a non-owner it is `mi-cuenta/consultas`.
- **AC-15** Given the user signs out, then the `pendingItemsSnapshot` sessionStorage key is removed.

**P2: bottom bar**

- **AC-16** Given a pure tourist on `/mi-cuenta` at 390 px, then the bar shows exactly Inicio, Mis viajes and Mi perfil.
- **AC-17** Given a host, the bar shows Inicio, Mis negocios, Mis viajes and Mi perfil. For an editor-only account the second tab reads «Mi contenido». For a SUPER_ADMIN without listings it reads «Mis negocios».
- **AC-18** Given the user is on `consultas-propietario` or any listing editor sub-page that shows the bar, then «Mis negocios» has `aria-current="page"`, and the bar's buttons are identical to those on `/mi-cuenta`.
- **AC-19** Given every existing account section key, then `ACCOUNT_TAB_FOR_SECTION` maps it to exactly one tab (static test, fails on a new unmapped key).
- **AC-20** Given an editor section page at 390 px, then the bar is not rendered and `StickySaveBar` is the only fixed bottom element.
- **AC-21** Given the cookie banner is visible, then the bar's bottom edge is above the banner (`--bottom-safe-inset` applied).
- **AC-22** Given a host with `total: 2`, then Inicio shows «Para atender» with 2 rows linking to their `href`s, and the Inicio tab shows badge «2».
- **AC-23** Given `/mi-cuenta/perfil`, then it lists Mis datos, Ayuda, Descubrí más and a «Cerrar sesión» row, and pressing «Cerrar sesión» ends the session and lands on `/{lang}/`.
- **AC-24** Given `/mi-cuenta/viajes`, then it lists exactly the `turista` group items the actor's permissions allow.

**P3: Mis negocios**

- **AC-25** Given a host who owns accommodations, venues, experiences and a partner page, then «Mis fichas» lists one row per listing with its vertical, and each row links to that listing's hub.
- **AC-26** Given an editor-only account, then the page title is «Mi contenido» and only the «Contenido» section renders.
- **AC-27** Given an actor without `ACCESS_PANEL_ADMIN`, then «Panel de administración» is absent.

**P4: listing hub**

- **AC-28** Given any accommodation, venue or experience hub, then the three blocks render in order (Para atender, Editar la ficha, Herramientas) plus «Ver la ficha como la ven los turistas».
- **AC-29** Given «Ver todas las secciones (N)» is pressed, then N equals the vertical's section count, and every section route is listed.
- **AC-30** Given a venue hub, then «Para atender» shows no inbox row (NG-3).

**Cross-cutting**

- **AC-31** Pages under `src/pages` stay session-blind: `cacheable-pages-are-session-blind.guard.test.ts` stays green, and no new `Astro.locals.user` read appears outside `AccountLayout` and the header hint.
- **AC-32** The flows pass in real Chrome at 375, 390 and 768 px, light and dark, for these accounts: tourist-free, host-basico, host-venue, editor and a super admin (manual smoke, staging).

## 10. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| **R-1** `/me/pending` runs on every page view of every signed-in user | API load | The 60 s client cache; sources only run when `appliesTo` holds; each source is one indexed `count(*)`; the 1.5 s per-source timeout |
| **R-2** P1 deletes the avatar and hamburger, and many tests assert them (`Header.test.ts`, `base-layout-chrome.test.ts`, `AccountSheet.test.tsx`, `MobileMenu*.test.tsx`, e2e `venue-nav-collections-home-tile.spec.ts:68`, visual `account-shell.visual.spec.ts:92`) | Red CI | The P1 task list rewrites or deletes them explicitly; visual baselines are regenerated in the same PR |
| **R-3** A wrong badge (stale or partial) erodes trust | UX | The cache is invalidated when the user visits the item's page; `partial` never shows as an alarm |
| **R-4** The bottom bar collides with fixed UI on some account page that is not yet known | Overlap | The P2 task audits every `/mi-cuenta` page at 390 px; `hideTabBar` is an opt-out |
| **R-5** The tab-mapping drifts when a new section is added | A wrong active tab | AC-19's total-map test fails CI |
| **R-6** Removing language and theme from the signed-in menu hides them | Users cannot find them | Mi perfil › Preferencias says «Idioma, tema y avisos» in the row subtitle |

## 11. Open questions

None blocking. Resolved with the owner on 2026-12-04:

- option C;
- «Mis negocios» naming, with «Mi contenido» for editor-only accounts;
- a fixed bar whose buttons never change;
- the four MVP pending sources plus an extensible registry;
- one aggregated endpoint;
- one spec with four phase PRs.

## 12. Implementation notes

### 12.1 Conventions to respect

- **API:** `createProtectedRoute` and `ResponseFactory`; schemas from `@repo/schemas`; the `isGuestActor` guard; the error contract.
- **Service:** RO-RO, `Result<T>`, and permission checks via `PermissionEnum` only. Sources decide by permissions and ownership, never by role.
- **Web:**
  - Astro by default, React islands only for the Menú, the badges and «Para atender»;
  - CSS Modules;
  - i18n for all strings;
  - icons from `@repo/icons`;
  - pages session-blind.
- **No new dependencies.**

### 12.2 Worktree

Phase 2 of the spec workflow: `spec-hos-2756-navegacion-mobile`, branch `spec/HOS-2756-navegacion-mobile`. Each phase PR is cut from `staging`, or stacked on the previous phase if it has not merged yet.

### 12.3 Testing strategy

**Unit, API and service** (Vitest):

- `PendingItemsService`: ordering, zero-drop, parallel execution, timeout produces `partial`, every source fails, registry totality (AC-1…AC-7).
- Each source: `appliesTo` true and false cases; count delegation. For `reviews_to_answer`, the `respond_reviews` gate.
- `countUnansweredReceived`: integration against the test DB, with answered, unanswered, hidden and soft-deleted reviews. Exclude `deleted_at` rows.
- The route: 200 shape, 401 for a guest, `Cache-Control` header.

**Unit, web** (Vitest and testing-library):

- `buildAccountTabs` per persona: tourist, host, host+venue, editor-only, super admin, multi (AC-16, AC-17).
- `ACCOUNT_TAB_FOR_SECTION` totality (AC-19).
- `MainMenu`: anonymous vs signed-in content, badge and `aria-label`, `99+` cap, `partial` handling (AC-10…AC-12).
- `pending-items-cache`: TTL, invalidation on sign-out and on visiting an item's page (AC-15).
- `general-dashboard` messages path, as the regression test (AC-14).
- `AccountTabBar`: `aria-current`, hidden with `hideTabBar` (AC-18, AC-20).
- `listing-hub-tiles` config per vertical; the hub section count (AC-29).

**Static guards:**

- `cacheable-pages-are-session-blind` (AC-31);
- a new test that asserts no element with `[data-mobile-toggle]`, `[data-account-mobile-toggle]` or `[data-account-sheet-trigger]` remains in `src` (AC-8, AC-9).

**E2E** (Playwright, `apps/e2e`, mobile viewport 390×844):

- anonymous: open Menú, go to Alojamientos;
- signed-in host: the badge shows, Menú → «Ir a mi cuenta» → Inicio «Para atender» → the owner inbox;
- the bottom bar: navigate across the four tabs, enter an editor (the bar is hidden), go back;
- Mi perfil → Cerrar sesión lands on home, signed out.
- Update `venue-nav-collections-home-tile.spec.ts` and the `account-shell` visual spec.

**Manual smoke:** AC-32, with the `status-needs-smoke-staging` label applied before the P4 PR.

## 13. Linear

Canonical tracking: HOS-2756.

Follow-up issues to create and link (NG-4), not part of this spec:

- Sign-out: confirm, always home, «Cerraste sesión» toast (boards `C-out-2`…`C-out-5`).
- Subscription: an action button on CHARGE_DECLINED («Abrir Mercado Pago» / «Pedir ayuda»), board `C-subs-5`.
- Subscription: own screens for change plan, pause and cancel on mobile (boards `C-subs-7`…`C-subs-9`).
- Subscription: tourist-facing copy for the empty state (board `C-subs-1`).
- Pending sources: `plan_payment_overdue` and `draft_missing_publish_data` (NG-6).
