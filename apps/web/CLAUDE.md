# CLAUDE.md - Web Application

> **Main Documentation**: For project-wide guidelines, workflows, and standards, see [CLAUDE.md](../../CLAUDE.md) in the project root.
>
> **Visual Reference**: For all design decisions, tokens, colors, typography, and component patterns, see [STYLE_GUIDE.md](STYLE_GUIDE.md).

This file provides **prescriptive guidelines** for building the Hospeda Web application (`apps/web`). This app is under active development.. follow these rules for all new code.

## Overview

Astro 5 public-facing website for the Hospeda platform. SSR with the Astro Node adapter (running long-lived in a Docker container managed by Coolify), React islands for selective interactivity, semantic CSS with Astro scoped styles and CSS Modules (fully tokenized design system via CSS custom properties), and i18n support for Spanish (primary), English, and Portuguese.

It uses a warm palette and Geologica/Roboto/Caveat typography. Cards and images use uniform border-radius (`--radius-card`); do NOT use asymmetric/organic radius.

## Key Commands

```bash
pnpm dev              # Start dev server at http://localhost:4321
pnpm build            # Production build (SSR)
pnpm preview          # Preview production build locally
pnpm test             # Run all tests
pnpm test:watch       # Watch mode
pnpm test:coverage    # Coverage report
pnpm typecheck        # astro sync && astro check && tsc --noEmit (typechecks .astro too)
pnpm lint             # Biome linting
pnpm format           # Biome formatting
```

## Project Structure

```
src/
  components/
    accommodation/     # Accommodation cards, filters, galleries (islands)
    account/           # Auth-protected account pages (islands)
    auth/              # SignIn, SignUp, UserNav (islands via @repo/auth-ui)
    destination/       # Destination cards, filters, map
    event/             # Event cards, calendar, category filters
    feedback/          # Feedback FAB wrapper
    post/              # Blog/post cards, tag filters
    search/            # Search bar (island)
    sections/          # Homepage sections (Hero, Accommodations, etc.)
    seo/               # SEOHead, JSON-LD components
    shared/            # Reusable: SectionHeader, Pagination, cards, badges
    skeletons/         # Loading skeleton components
    subscriber/        # Pricing cards, owner landing components
    ui/                # Low-level primitives: Button, Toast, Modal, ThemeToggle
  layouts/
    BaseLayout.astro   # HTML shell: fonts, FOUC prevention, global styles
    Header.astro       # Site header with locale-aware navigation
    Footer.astro       # Site footer with newsletter
  lib/
    api/               # API client, endpoint wrappers, response transforms
    auth-client.ts     # Better Auth browser client
    cn.ts              # Conditional class joining (clsx)
    colors.ts          # Color mappings for categories, types, tags (tokenized)
    env.ts             # Zod-validated environment variables
    format-utils.ts    # Price, date, number formatting (wraps @repo/i18n)
    i18n.ts            # Translation helpers (wraps @repo/i18n)
    logger.ts          # Client-side logging wrapper
    media.ts           # Image/media URL extraction helpers
    middleware-helpers.ts  # Locale, auth, route detection helpers
    page-helpers.ts    # Shared page-level data fetching helpers
    pricing-plans.ts       # Pricing plan fetching + mapping logic
    routes.ts          # Route constants (protected paths, auth paths, static paths)
    sanitize-html.ts   # HTML sanitization for user content
    tiptap-renderer.ts # Tiptap JSON to HTML renderer
    urls.ts            # URL builder with locale prefix + trailing slash
    validation/        # Client-side field validation helpers
  middleware.ts        # Request middleware (locale, auth, CSP)
  pages/
    [lang]/            # Locale-prefixed routes (es, en, pt)
    api/               # Server endpoints (if needed)
    404.astro
    500.astro
    index.astro        # Redirects to /es/
  store/
    toast-store.ts     # Global toast notification store (pub/sub)
  styles/
    global.css         # ALL design tokens + dark mode + CSS reset + base styles
```

## Architecture

### Rendering Strategy

| Strategy | When to use | Example pages |
|----------|------------|---------------|
| **SSR** (default) | Dynamic content, auth-aware, fresh data | `/mi-cuenta/*`, `/auth/*`, `/feedback/*` |
| **SSG** (`prerender = true`) | Static content that rarely changes | `/nosotros/`, `/faq/`, `/legal/*`, `/contacto/` |
| **SSR + Cloudflare cache** | Content-heavy pages that change via CMS — pages re-render on demand and Cloudflare caches the response; the API triggers `/api/revalidate` to purge the cache when data changes | `/alojamientos/`, `/destinos/`, `/eventos/`, `/publicaciones/` |
| **Server Islands** (`server:defer`) | Auth-dependent fragments on otherwise static pages | FavoriteButton, UserNav, ReviewList |

```astro
---
// SSG page
export const prerender = true;
---

<!-- Server Island on an SSG page -->
<AuthSection server:defer>
  <Skeleton slot="fallback" />
</AuthSection>
```

### Islands Architecture

**Astro components are the default.** Use React islands ONLY when client-side interactivity is required (forms, state, event handlers).

```astro
---
// GOOD: static Astro component.. zero JavaScript shipped
import AccommodationCard from '@/components/shared/cards/AccommodationCard.astro';

// GOOD: interactive island.. hydrates only when visible
import FilterSidebar from '@/components/accommodation/FilterSidebar.client';
---

<AccommodationCard {...accommodation} />
<FilterSidebar client:visible filters={initialFilters} />
```

#### Client Directive Guide

| Directive | When to use |
|-----------|------------|
| `client:load` | Must be interactive immediately (search bar, auth nav, toast) |
| `client:visible` | Below the fold.. lazy hydrate on scroll (cards, filters) |
| `client:idle` | Low priority, defer until browser is idle (FeedbackFAB, ThemeToggle) |
| `client:media` | Responsive-only components (mobile menu) |
| `client:only="react"` | Cannot be server-rendered (map libraries) |

#### SSR-first principle for islands (HOS-117 US-2)

**An island's SSR output must already contain the final critical data it displays. Hydration only animates or adds interactivity — it must never be the first place a value appears.** Crawlers and LLM fetchers (Googlebot's initial fetch, GPTBot, ClaudeBot, PerplexityBot) read the raw SSR HTML without running JS or scrolling; whatever a value's "loading"/initial state renders is what they index.

Concretely:

- Seed React state from the SSR prop, not a placeholder literal. `useState(value)`, **never** `useState(0)` / `useState(null)` / `useState('loading')` when the real value is already available as a prop. (This was the "0+" counter bug: `AnimatedCounter` seeded `useState(0)` and only reached the real number after hydration → crawlers indexed "0+". Fixed in `AnimatedCounter.client.tsx`.)
- If an island genuinely needs a client-side fetch for live data (e.g. `DestinationWeatherIsland`), pass a **server-rendered fallback** so the SSR/loading state still shows real text (e.g. the seasonal average), then replace it after hydration. Never emit an empty skeleton as the only content of an indexable page.
- `client:only="react"` islands emit **no** SSR HTML at all — only use them on `noindex` pages, or when the indexable content lives in sibling Astro markup, never as the sole source of critical text.
- A stat that is legitimately `0`/`NaN`/absent must be **hidden** (see `home-guards.ts` `isMeaningfulStat` / `shouldShowSocialProof`), never rendered as a misleading "0+".

The CI guard `test/integration/json-ld-coverage.test.ts` and per-island regression tests assert on the **raw SSR HTML string** (no hydration) — add one when you touch an island that shows prices, counts, ratings, availability, or badges.

### API Integration

All API calls go through `src/lib/api/`. Three files, three tiers:

| File | API Tier | Auth | Used by |
|------|----------|------|---------|
| `endpoints.ts` | `/api/v1/public/*` | None | All public pages |
| `endpoints-protected.ts` | `/api/v1/protected/*` | User session | `/mi-cuenta/*`, pricing |
| `transforms.ts` | _(local)_ | N/A | Converts API responses to component props |

```astro
---
import { accommodationApi } from '@/lib/api/endpoints';
import { transformAccommodation } from '@/lib/api/transforms';

const result = await accommodationApi.getList({ page: 1, pageSize: 12, locale });
if (!result.success) return Astro.redirect('/404');

const cards = result.data.map(transformAccommodation);
---
```

**Rules:**

- NEVER call `fetch()` directly in pages or components.. always use `lib/api/`
- EVERY entity MUST have a transform function in `transforms.ts`
- API responses go through transforms BEFORE reaching components.. no raw API data in props
- Use `ApiResult<T>` type consistently (never `AuthApiResult` or custom result types)

### Response Transforms

`src/lib/api/transforms.ts` is the bridge between API responses and component props. It ensures components never depend on API structure directly.

```
API Response (raw)  →  transforms.ts  →  Component Props (clean)
```

**Rules:**

- ONE transform function per entity type (accommodation, destination, event, post)
- Transform functions handle missing fields, defaults, and fallbacks
- Components NEVER import from `@repo/schemas` directly.. they receive pre-transformed props
- When adding a new entity, ALWAYS add its transform function

### Pricing pages

**There is no hardcoded pricing fallback any more.** `pricing-fallbacks.ts` does
not exist anywhere under `src/` — this section used to say the pricing page was
"the only page with hardcoded fallback data" and rendered that file when the
billing API failed. Both halves are dead. `pricing-plans.ts` (the fetch + mapping
layer) is still there and is the real entry point.

The URLs moved too (HOS-1032): pricing now lives at
`/{lang}/planes/<vertical>/precios/` for the five verticals — `anfitriones`,
`turistas`, `comer-y-salir`, `experiencias`, `aliados`. The old
`/{lang}/suscriptores/planes/*` pages survive only as SSR 301 redirects to the
new locations.

NOT VERIFIED: what these pages actually render when the billing API fails.
Nobody has measured it since the fallback was removed — do not assume they
degrade gracefully.

All other pages depend entirely on the API. If the API fails, they show an error or redirect to 404.

## Styling Rules

> **Full token reference**: See [STYLE_GUIDE.md](STYLE_GUIDE.md)

### Approach

This app uses **semantic CSS** with three layers:

1. **`global.css`** .. CSS custom properties (design tokens) in `:root`, CSS reset, base styles
2. **`components.css`** .. Shared component classes (BEM-lite naming: `.section`, `.card`, `.btn-gradient`, `.search-bar*`, etc.)
3. **Scoped styles** .. Astro `<style>` blocks for component-specific rules; CSS Modules (`.module.css`) for React islands

**NO Tailwind CSS.** All styling uses plain CSS with CSS custom properties.

### Golden Rules

1. **NEVER hardcode colors, spacing, shadows, or radii.** Use CSS custom properties from `global.css` (e.g., `var(--accent)`, `var(--space-6)`)
2. **ALWAYS use uniform border-radius on cards/images.** Use `var(--radius-card)` (or `var(--radius-md)` for compact surfaces). Do NOT use `--radius-organic*` — it's deprecated.
3. **ALWAYS use semantic token names** (`var(--brand-primary)`, `var(--core-muted-foreground)`), never raw color values
4. **ALWAYS alternate section backgrounds** between `var(--core-background)` and `var(--surface-warm)`
5. **Dark mode must work automatically.** If you use tokens, it does. If you hardcode, it breaks
6. **Astro components**: Use scoped `<style>` with BEM-lite class names
7. **React islands**: Use CSS Modules (`.module.css`) co-located with the component

### Quick Token Reference

```css
/* Colors (use as var(--token-name)) */
/* IMPORTANT: prefixes are deliberate. Aliases like `--primary`, `--accent`,
 * `--background` etc. DO NOT exist — using them resolves to the CSS initial
 * value (transparent / inherited) and silently breaks dark mode. The full
 * list lives in `src/styles/global.css`. */
--core-background          /* Page background */
--core-foreground          /* Primary text */
--core-card                /* Card surfaces */
--core-muted-foreground    /* Secondary text */
--surface-warm             /* Peach-tinted sections */
--surface-dark             /* Dark sections, footer */
--brand-primary            /* Primary brand (blue) */
--brand-accent             /* CTA buttons, highlights (orange) */
--brand-secondary          /* Secondary brand surfaces */
--brand-tertiary           /* Tertiary brand surfaces (green tint) */
--primary-foreground       /* Text on brand-primary */
--accent-foreground        /* Text on brand-accent */

/* Shapes (uniform corners only — `--radius-organic*` is DEPRECATED, do not use) */
--radius-card          /* 24px - card outer container */
--radius-md            /* ~10px - smaller surfaces, inputs, sidebar items */
--radius-button        /* 8px - buttons */
--radius-pill          /* 9999px - badges, tags */

/* Spacing */
--space-section        /* 120px - standard section padding */
--space-card-gap       /* 30px - gap between cards */
--container-max        /* 1350px - main container */

/* Shadows */
--shadow-card          /* Default card elevation */
--shadow-card-hover    /* Hovered card elevation */
--shadow-search        /* Search form shadow */

/* Transitions */
--duration-normal      /* 0.4s - most hover effects */
--duration-slow        /* 0.5s - buttons */
--duration-reveal      /* 1.5s - scroll reveal */
```

### Fonts

| CSS custom property | Font | Usage |
|---------------------|------|-------|
| `var(--font-heading)` | Geologica | Section titles, card titles, hero |
| `var(--font-sans)` | Roboto | Body text, meta, UI elements |
| `var(--font-decorative)` | Caveat | Section taglines (handwritten accent) |

### CSS Modules for React Islands

React islands use CSS Modules for scoped styling:

```tsx
import styles from './MyComponent.module.css';
import { cn } from '@/lib/cn';

export function MyComponent({ className }: Props) {
  return <div className={cn(styles.root, className)}>...</div>;
}
```

- File naming: `ComponentName.module.css` co-located with the `.tsx` file
- Use camelCase class names in modules (e.g., `.cardTitle`, `.navButton`)
- Use CSS custom properties for ALL values
- Use `cn()` (from `@/lib/cn`) for conditional class joining

### Dialogs — never declare `max-height` yourself (HOS-958)

A dialog's height is decided in exactly one place: the `.dialog-panel` class in
`src/styles/components.css`. Compose it onto the surface, the same way
`.overlay-surface` is composed:

```tsx
<dialog className={`${styles.dialog} dialog-panel`}>
```

Three classes, and the markup tells you which you need:

| Class | Put it on |
|---|---|
| `dialog-panel` | The surface holding the content. Caps the height and scrolls itself. **The default** — a dialog with one flow of content needs only this. |
| `dialog-panel-scroll` | The region that scrolls _inside_ a panel keeping a fixed header/footer, so the header does not scroll away with the body. **Its parent must be `display: flex` or `grid`** — see below. |
| `dialog-viewport` | A `<dialog>` that is not the panel: a full-viewport overlay wrapping a centred card, or an edge-anchored drawer. Its use is count-pinned by the guard. |

For React modals prefer `shared/ui/Dialog.client.tsx`, which already composes
all of this (plus portal, focus trap, scroll lock and back-button handling).
Reach for a raw `<dialog>` only when you specifically want the browser's native
focus trap — and then it must carry one of the classes above.

Need a different cap for one panel? Set `--dialog-max-height` on it. Do **not**
re-declare `max-height`: a second declaration of the same property races the
shared class on source order (identical specificity), and five modules each
holding their own opinion is exactly how six dialogs ended up with no cap at
all.

The same goes for the scroll region: `dialog-panel-scroll` owns the
`overflow-y`, and a module re-declaring `overflow` on that element breaks the
body's scrolling while the panel still obeys its cap — which reaches the user
as the identical bug, buttons unreachable at the bottom.

`pnpm check:dialog-panel` enforces both halves in CI: it fails on a `<dialog>`
carrying none of the three markers, **and** on a CSS Module that declares
`max-height` / `max-block-size` / `overflow` / `overflow-y` on a class applied
to an element carrying `dialog-panel`, `dialog-viewport` or
`dialog-panel-scroll`. Only those classes are inspected — a `max-height` on a
popover, a drawer or a thumbnail is never looked at — and `--dialog-max-height`
stays legal, because tuning the cap is the point and competing with it is not.
A `className` expression it cannot resolve without guessing (a conditional, or
more than one `styles.X`) is skipped **and counted** in the guard's success
line, so the size of that blind spot is always on screen.

**`dialog-panel-scroll` needs a flex parent.** `.dialog-panel` deliberately does
not declare `display` — forcing `flex` on fifteen already-shipped dialogs would
move layout — so a `<dialog>` stays `block` unless its own module says
otherwise, and `flex: 1 1 auto` on a child of a block parent does nothing at
all. The region silently stops scrolling, the whole panel scrolls instead, and
the header the arrangement exists to pin goes with it. The guard resolves each
region's real JSX parent and requires that class to be `display: flex` (or
grid), so the dependency fails in CI instead of degrading in a browser.

**Dialogs from workspace packages.** `@repo/feedback` renders a `<dialog>` on
every page, and a shared package cannot use these classes — they live in this
app's global stylesheet and would not exist in another host. The guard still
covers it, with a weaker rule that needs no shared vocabulary: the dialog must
be bounded to the viewport (a `max-height` that is not `none`, or a
viewport-relative `height`) and the package stylesheet must declare an
`overflow-y: auto|scroll` somewhere. A floor, not a proof — but it will not
accept a dialog bounded by nothing.

### Adding a New Theme

Adding a theme is just a new CSS block. No code changes needed:

```css
[data-theme="high-contrast"] {
  --background: oklch(1 0 0);
  --foreground: oklch(0 0 0);
  --accent: oklch(0.55 0.22 45);
  /* ... override all color tokens ... */
}
```

## i18n

### Rules

- **ALL user-facing text MUST go through `t()`**. No hardcoded strings in components, ever
- **ALWAYS call `createTranslations(locale)` or `createT(locale)`**. Never access translation keys directly
- Primary locale is `es`. Other locales (`en`, `pt`) will be translated later
- Until translated, `en` and `pt` fall back to `es` strings
- URL structure: `/{locale}/rest/of/path/` with trailing slash enforced
- **Listing content translations (HOS-2658)**: the `en`/`pt` versions of a listing's name, summary, description, rich description and venue entry note are edited ONLY in the editor's translations section, through `GET`/`PUT /api/v1/protected/{vertical}/{id}/translations` and `POST .../translations/ai`. The owner PATCH of the save bar never carries `*I18n` keys: the schema strips them

```astro
---
import { createTranslations } from '@/lib/i18n';
import type { SupportedLocale } from '@/lib/i18n';

const locale = (Astro.params.lang ?? 'es') as SupportedLocale;
const { t, tPlural } = createTranslations(locale);
---

<h1>{t('home.hero.title')}</h1>
<p>{tPlural('review.totalReviews', count)}</p>
```

For React islands, receive `locale` as a prop:

```tsx
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';

interface Props {
  readonly locale: SupportedLocale;
}

export function MyIsland({ locale }: Props) {
  const { t } = createTranslations(locale);
  return <p>{t('some.key')}</p>;
}
```

### Locale Validation

Locale is extracted and validated in middleware. Access via `Astro.locals.locale` in pages:

```astro
---
const locale = Astro.locals.locale; // guaranteed valid: 'es' | 'en' | 'pt'
---
```

## Auth

### Protected Routes

Only `/mi-cuenta/*` routes require authentication. Middleware checks the session and redirects unauthenticated users to the login page.

All other routes (including `/suscriptores/*`) are public.

### Venue/experience owner self-service (`/mi-cuenta/comercio`, SPEC-249)

`VENUE_OWNER` / `EXPERIENCE_OWNER` users edit the **operational** fields of their own venue /
experience listings under `/[lang]/mi-cuenta/comercio`. Identity/core fields
(name, slug, type, destination, lifecycle/visibility) are read-only and
server-stripped — owners only maintain content (description, contact, hours,
media, amenities, price). **Owners create their own listings** since HOS-166 §7.2:
`POST /api/v1/protected/venues` / `POST /api/v1/protected/experiences`
(the protected create routes) declare NO
`requiredPermissions` (HOS-687), creates the listing for `actor.id`, and grants
`VENUE_OWNER` / `EXPERIENCE_OWNER` in the same transaction via `createForOwner`. The admin
create/provision path still exists in parallel — it is no longer the only way in.
Full reference:
[docs/listing-owner-self-service.md](docs/listing-owner-self-service.md).

**One photo editor for the three listing verticals (HOS-2495).** Accommodation
(`propiedades/[id]/editar/fotos.astro`) and venue/experience
(`comercio/[vertical]/[id]/editar/fotos.astro`) both render
`components/host/editor/PhotoSection.client.tsx` with `{ vertical, listingId }`.
The vertical picks the endpoints through `lib/api/listing-photo-api.ts`. The cap
is NOT computed on the client: `use-photo-allowance.ts` reads
`GET /api/v1/protected/{vertical}s/{id}/photo-allowance`, and
`photo-cap-view.ts` turns it into five states (loading, limited with its
breakdown, unlimited, no plan with a pricing link, failed read). A failed read
never says "no plan". Approved gallery photos beyond the cap stay editable and
carry «No se muestra: superás tu tope», computed with the same
`partitionGalleryByCap` the public projector uses. Every API error goes through
`translateApiError`. The venue/experience-only `MediaSection` was deleted;
rule `no-legacy-listing-media-section` of `scripts/check-web-retired-surfaces.ts` keeps it from
coming back.

### Auth UI

Auth components come from `@repo/auth-ui`. Do NOT build custom auth forms.

```astro
---
import { SignInForm } from '@repo/auth-ui';
---
<SignInForm locale={locale} client:load />
```

### Auth in Islands

Islands cannot access `Astro.locals` directly. Pass user data as props:

```astro
---
const user = Astro.locals.user;
---
<FavoriteButton entityId={id} user={user} locale={locale} client:visible />
```

## Middleware

Request processing order:

1. **Skip** static assets (`/_astro/`, images, fonts)
2. **Handle** Server Island requests (parse session, skip locale)
3. **Enforce** trailing slash (redirect `path` -> `path/`)
4. **Validate** locale from URL path (redirect invalid -> `/es/...`)
5. **Parse session** only for routes that need it (protected + auth)
6. **Protect** `/mi-cuenta/*` routes (redirect to login if no session)
7. **Rewrite** 404 responses to custom 404 page
8. **Set** Content-Security-Policy header on HTML responses

### Route Constants

Protected and auth route segments are defined in `src/lib/routes.ts`, NOT hardcoded in middleware:

```ts
// src/lib/routes.ts
export const PROTECTED_SEGMENTS = ['mi-cuenta'] as const;
export const AUTH_SEGMENTS = ['auth'] as const;
export const STATIC_PREFIXES = ['/_astro/', '/_server-islands/', '/favicon'] as const;
```

### Typed locals (`App.Locals`) — SPEC-218

`Astro.locals.locale` / `.user` / `.cspNonce` are typed by the `App.Locals`
augmentation in `src/env.d.ts`. That file MUST stay listed under `"files"` in
`apps/web/tsconfig.json` — TypeScript's `include` globs do NOT pull an
unreferenced ambient `.d.ts` into the program, so without the `files` entry the
augmentation silently stops loading and ~117 `Property '…' does not exist on
type 'Locals'` errors reappear. `src/types/app-locals.guard.ts` is a compile-time
guard that fails the typecheck if this regresses.

### `.astro` is typechecked in CI

`pnpm typecheck` runs `astro check`, which (unlike `tsc`) typechecks `.astro`
frontmatter. Wrong response shapes read in page logic (e.g. `result.data.total`
when the count lives at `result.data.pagination.total`) now fail the build
instead of shipping. Keep frontmatter type-clean; do not silence `astro check`
errors with `any` or `@ts-ignore`.

## Component Conventions

### File Naming

| Type | Pattern | Example |
|------|---------|---------|
| Astro component | `PascalCase.astro` | `AccommodationCard.astro` |
| React island | `PascalCase.client.tsx` | `FilterSidebar.client.tsx` |
| React UI primitive | `PascalCase.tsx` | `Button.tsx` |
| Utility | `kebab-case.ts` | `format-utils.ts` |
| Test | `*.test.ts` / `*.test.tsx` | `format-utils.test.ts` |

### Astro Components

```astro
---
/**
 * @file AccommodationCard.astro
 * @description Card displaying accommodation summary with image and details.
 */

interface Props {
  readonly title: string;
  readonly slug: string;
  readonly image: string;
  readonly price: string;
  readonly locale: import('@/lib/i18n').SupportedLocale;
}

const { title, slug, image, price, locale } = Astro.props;
---

<article class="card accommodation-card">
  <div class="accommodation-card__image-wrapper">
    <img
      src={image}
      alt={title}
      class="accommodation-card__img"
      loading="lazy"
    />
  </div>
  <div class="accommodation-card__content">
    <h3 class="accommodation-card__title">{title}</h3>
    <span class="accommodation-card__price">{price}</span>
  </div>
</article>

<style>
  .accommodation-card__image-wrapper {
    border-radius: var(--radius-card);
    overflow: hidden;
  }
  .accommodation-card__img {
    width: 100%;
    object-fit: cover;
    transition: transform var(--duration-normal) ease-in-out;
  }
  .accommodation-card:hover .accommodation-card__img {
    transform: scale(1.1);
  }
  .accommodation-card__content {
    background-color: var(--card);
    border-radius: var(--radius-card);
    padding: var(--space-5);
  }
  .accommodation-card__title {
    font-family: var(--font-heading);
    font-weight: 600;
    color: var(--foreground);
  }
  .accommodation-card__price {
    color: var(--accent);
    font-weight: 500;
  }
</style>
```

**Rules:**

- Props interface named `Props`, all props `readonly`
- BEM-lite class names (`.block__element--modifier`)
- Scoped `<style>` blocks for component-specific CSS
- CSS custom properties for ALL values (colors, spacing, fonts, etc.)
- JSDoc on the file
- `aria-hidden="true"` on decorative elements
- `loading="lazy"` on images below the fold

### React Island Components

```tsx
/**
 * @file FilterSidebar.client.tsx
 * @description Interactive filter sidebar for accommodation listing.
 */

import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';

interface FilterSidebarProps {
  readonly locale: SupportedLocale;
  readonly initialFilters: ReadonlyArray<string>;
  readonly onFilterChange?: (filters: ReadonlyArray<string>) => void;
}

export function FilterSidebar({ locale, initialFilters, onFilterChange }: FilterSidebarProps) {
  const { t } = createTranslations(locale);
  // ...
}
```

**Rules:**

- File suffix `.client.tsx` for islands, `.tsx` for pure UI primitives
- Named exports only (no default exports)
- RO-RO pattern for functions and hooks
- Always accept `locale: SupportedLocale` when rendering text
- `import type` for type-only imports

### Color Mappings

Use `src/lib/colors.ts` for mapping categories, types, and tags to CSS values (applied via inline `style`):

```ts
import { getEventCategoryColor, getAccommodationTypeColor } from '@/lib/colors';

const categoryColors = getEventCategoryColor('cultural');
// { bg: 'oklch(from var(--brand-accent) l c h / 0.15)', text: 'var(--brand-accent)', border: 'oklch(from var(--brand-accent) l c h / 0.30)' }

const typeColors = getAccommodationTypeColor('hotel');
// { bg: 'oklch(from var(--brand-primary) l c h / 0.15)', text: 'var(--brand-primary)', border: 'oklch(from var(--brand-primary) l c h / 0.30)' }
```

Apply via inline style: `style={\`background-color: ${colors.bg}; color: ${colors.text};\`}`

All color values MUST reference semantic CSS custom properties, never hardcoded values.

## SEO

### SEOHead Component

Every page MUST include SEOHead in the layout:

```astro
---
import SEOHead from '@/components/seo/SEOHead.astro';
---
<BaseLayout>
  <SEOHead
    slot="head"
    title="Page Title | Hospeda"
    description="Description for search engines"
    locale={locale}
    canonical={new URL(Astro.url.pathname, Astro.site).href}
  />
</BaseLayout>
```

### JSON-LD

Use entity-specific JSON-LD components for rich search results:

| Entity | Component | Schema |
|--------|-----------|--------|
| Accommodation | `LodgingBusinessJsonLd` | `LodgingBusiness` |
| Event | `EventJsonLd` | `Event` |
| Destination | `PlaceJsonLd` | `Place` |
| Post | `ArticleJsonLd` | `Article` |

## Animations

### Scroll Reveal

Elements animate into view using IntersectionObserver with the `data-reveal` attribute system:

```astro
<div data-reveal="up">This fades in from below</div>
<div data-reveal="left">This slides in from the left</div>
<div data-reveal="right">This slides in from the right</div>
<div data-reveal="scale">This fades in with scale</div>
```

The `data-reveal` system is initialized in `BaseLayout.astro` via `initScrollReveal()` from `src/lib/scroll-reveal.ts`. It uses IntersectionObserver to add a `.revealed` class when elements enter the viewport. CSS transitions in `components.css` handle the animation.

### Stagger Pattern

Repeated elements (cards in a grid) use incremental `transition-delay`:

```astro
{items.map((item, i) => (
  <div data-reveal="up" style={`transition-delay: ${i * 100}ms`}>
    <Card {...item} />
  </div>
))}
```

Max stagger: 700ms (7 visible items). All animations respect `prefers-reduced-motion`.

### View Transitions

Use Astro View Transitions for smooth page navigation:

```astro
---
import { ClientRouter } from 'astro:transitions';
---
<head>
  <ClientRouter />
</head>

<!-- Named transition for morphing between list and detail -->
<img transition:name={`accommodation-${slug}`} src={image} alt={name} />
```

## Sections

### Section Template

All content sections follow this structure:

```astro
<section class="section section--warm">
  <!-- Decoratives (hidden on mobile) -->
  <div class="section__decorative" aria-hidden="true">
    <img src="/images/decoratives/deco-compass.svg" alt="" />
  </div>

  <!-- Content -->
  <div class="section__container">
    <SectionHeader
      tagline={t('section.tagline')}
      title={t('section.title')}
      subtitle={t('section.subtitle')}
    />

    <div class="my-section__grid">
      {items.map((item, i) => (
        <div data-reveal="up" style={`transition-delay: ${i * 100}ms`}>
          <Card {...item} />
        </div>
      ))}
    </div>
  </div>
</section>

<style>
  .my-section__grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--space-card-gap);
  }
  @media (min-width: 768px) {
    .my-section__grid { grid-template-columns: repeat(3, 1fr); }
  }
</style>
```

### Section Background Alternation

Adjacent sections MUST alternate backgrounds using the shared classes from `components.css`:

```
.section (default bg) → .section--warm → .section (default) → .section--warm
```

Never place two same-background sections back-to-back.

## Testing

### Strategy

| Code type | Testing approach |
|-----------|-----------------|
| Astro components | Read source file, assert on content (no DOM renderer in Vitest) |
| React islands | `@testing-library/react` with render + assert |
| Utilities (`lib/`) | Standard unit tests with direct imports |
| API endpoints | Mock fetch, test transform pipeline |
| Middleware | Test helper functions directly |

### Patterns

```ts
// Astro component test
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = readFileSync(
  resolve(__dirname, '../../../src/components/shared/layout/SectionHeader.astro'),
  'utf8'
);

describe('SectionHeader.astro', () => {
  it('should use font-decorative for tagline', () => {
    expect(src).toContain('font-decorative');
  });

  it('should use font-heading for title', () => {
    expect(src).toContain('font-heading');
  });
});
```

```tsx
// React island test
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FilterChip } from '../FilterChip';

describe('FilterChip', () => {
  it('should render label', () => {
    render(<FilterChip label="Hotels" active={false} />);
    expect(screen.getByText('Hotels')).toBeInTheDocument();
  });
});
```

### Rules

- Test files live in `test/` at project root, mirroring `src/` structure
- AAA pattern: Arrange, Act, Assert
- Minimum 80% coverage (Astro limitation.. cannot render `.astro` in Vitest)
- `.only()` and hard-coded `.skip()` are forbidden in committed code
- Use `it.skipIf(condition)` for legitimate conditional test skipping
- Run `pnpm test` before committing

## Deployment (Coolify)

This app runs as two Coolify resources on the self-hosted VPS:

- `hospeda-web-prod` — production, serving `https://hospeda.com.ar` + `www.hospeda.com.ar`. The `apps/landing/` coming-soon Astro static site it used to build has been removed pre-launch (2026-07-01); the resource needs to be reconfigured to build this `apps/web/` Astro Node app instead before its next deploy (tracked as SPEC-103 T-087).
- `hospeda-web-staging` — staging, served at `https://staging.hospeda.com.ar`. Serves this `apps/web/` Astro Node app today with `noindex` via Traefik labels + dynamic `robots.txt`.

The operational toolkit (`scripts/server-tools/`, command `hops`) is target-aware via `--target=prod|staging` (defaults to prod). See [docs/migration/staging-prod-db-separation.md](../../docs/migration/staging-prod-db-separation.md) for the full split rationale.

## Environment Variables

Validated at startup by `src/lib/env.ts` (Zod schema). If a required variable is missing, the app fails fast with a clear error message.

```bash
# Server-side (HOSPEDA_ prefix.. not exposed to browser)
HOSPEDA_API_URL=http://localhost:3001
HOSPEDA_SITE_URL=http://localhost:1
HOSPEDA_BETTER_AUTH_URL=http://localhost:3001/api/auth

# Client-side (PUBLIC_ prefix.. exposed to browser by Astro)
PUBLIC_API_URL=http://localhost:3001
PUBLIC_SITE_URL=http://localhost:4321
PUBLIC_SENTRY_DSN=                    # omit to disable Sentry
PUBLIC_ENABLE_LOGGING=false           # set to true for console logging
```

NEVER use a `HOSPEDA_*` variable in client-side code. NEVER use `import.meta.env` directly.. access env values through `src/lib/env.ts`.

## Icons

All icons come from `@repo/icons`. NEVER add inline `<svg>` elements (exception: decorative illustrations on 404/500 pages).

```astro
---
import { SearchIcon, HeartIcon } from '@repo/icons';
---
<SearchIcon size={20} weight="regular" aria-hidden="true" />
```

## Dark Mode

Controlled by `data-theme="dark"` on `<html>`. FOUC prevention inline script in `BaseLayout.astro` reads `localStorage` before first paint. The `ThemeToggle` island (`client:idle`) persists the preference.

If you use semantic tokens everywhere, dark mode works automatically. If you hardcode a color, it breaks in dark mode.

## Pagination

URL-segment pattern.. page 1 has no segment, page 2+ adds `/page/[page]/`:

```
/es/alojamientos/        ← page 1
/es/alojamientos/page/2/ ← page 2
```

## Reusable Patterns

### FavoriteButton

Shared React island at `src/components/shared/favorite/FavoriteButton.client.tsx`. Used in: AccommodationCard, EventCard, ArticleCard, DestinationCard, LocationMap popup, and detail headers. Exposes `entityType` + `entityId` props for polymorphic use. Includes guest popover and optimistic toggle UX.

### MoveToCollectionModal

React island at `src/components/account/MoveToCollectionModal.client.tsx`. Wired into `UserFavoritesList.client.tsx` (favorites page) via a per-card "Mover" button. Controlled modal: parent owns `bookmarkToMove` state, pre-selects the bookmark's current collection, and exposes a radio list of the user's collections plus a "Sin colección" option. On confirm it calls `userBookmarkCollectionsApi.addBookmark` / `removeBookmark` and emits `onSaved({ newCollectionId, newCollectionName })` so the parent can update local state + show a success toast. Test selectors: `data-testid="move-bookmark-button-{bookmarkId}"`, `move-bookmark-modal`, `move-bookmark-collection-option-{id|uncollected}`, `move-bookmark-confirm`.

### CollectionDetailActions

React island at `src/components/account/CollectionDetailActions.client.tsx`. Mounted with `client:load` from `pages/[lang]/mi-cuenta/favoritos/colecciones/[id].astro` to power the Edit + Delete buttons in the collection detail header. Edit reuses `CreateEditCollectionModal` in EDIT mode and reloads the page on save so the header reflects the new name/color/icon. Delete uses `window.confirm()` (MVP) and calls `userBookmarkCollectionsApi.delete`; on success it shows a success toast and redirects to `/{lang}/mi-cuenta/favoritos/`. Test selectors: `data-testid="collection-actions-edit"`, `collection-actions-delete`.

### Accommodation editor: one section, one page (HOS-318)

`/{lang}/mi-cuenta/propiedades/{id}/editar/` is **eleven routes** — a hub plus
ten sections — not one page. Four things a future reader would otherwise
re-derive wrongly:

- **The registry is the single source of truth.**
  `src/lib/editor/accommodation-editor-sections.ts` declares every section's id,
  URL slug, group and label key. The route nav, the hub list and the breadcrumbs
  ALL derive from it. Adding a section means adding an entry plus its
  `.astro` file — never editing three lists.
- **One nav item = one page, no exceptions.** The rule exists because the
  audience is largely older, non-technical hosts: a nav where some items navigate
  and others scroll, with nothing on screen announcing the difference, is worse
  than a long page. For the same reason a "focus mode" that retracts the account
  sidebar inside the editor was evaluated and **rejected** — `AccountLayout` must
  look and behave identically inside the editor and outside it.
- **`/editar/` must never redirect to a section.** A redirect traps the back
  button (section → hub → forward again). The hub is a real page on both
  viewports; on mobile it IS the navigation, on desktop it doubles as a status
  summary.
- **Route nav is the shell's.** `EditorShellLayout` draws the kit
  `EditorSectionNav` (a column from a 60rem content area, container query) or
  the sticky `EditorSwitcher` below that, zero JS, active item from the URL
  (HOS-2486; `EditorRouteNav.astro` is gone). The scrollspy `EditorSectionNav.client.tsx`
  — the `IntersectionObserver` scrollspy — is still live and still correct for
  `EventEditor` and `PostEditor`, which remain single-page. When those migrate,
  they adopt the route nav and the scrollspy goes.

Saving is per page: five small forms on a shared
`useAccommodationSectionForm`, each sending a partial PATCH of **only its own
fields** (`ownFields`). Every page holds the whole entity for rendering, because
the section components take the complete object — so a diff that walked the
object instead of `ownFields` would ship stale data and clobber another
section. `test/pages/editor-routes.test.ts` guards the flip side: no page may
import a section component it does not own, which is what keeps the calendar
(the heaviest component in the editor) off the other ten routes.

### WaveHeader (detail + listing top band, HOS-84)

`src/components/shared/ui/WaveHeader.astro` renders the solid `--surface-header` band at
the top of detail and listing pages (the old "wave SVG" is gone — "band puro"). Scroll
behavior is a pure, unit-tested state machine in
`src/components/shared/ui/waveHeaderState.ts` (`nextWaveHeaderState`): detail runs the full
3-state model (`expanded` → `compact` → `hidden`) with an anti-jitter accumulator
dead-zone; listing compacts on scroll but never hides; the map (`mapa.astro`) is
locked-compact. Tuning lives in two places:

- **Thresholds** — `DEFAULT_WAVE_HEADER_CONFIG` in `waveHeaderState.ts`
  (`EXPAND_AT`, `COMPACT_AT`, `HIDE_DELTA`, `REVEAL_DELTA`). The compact-visible window
  widens by raising `HIDE_DELTA`. Tests derive from this config, so changing a value here
  does not break them.
- **Animation feel** — the heritable CSS vars `--wave-header-anim-duration` /
  `--wave-header-anim-ease` on `.wave-header`. The 6 entity headers render inside the slot
  and inherit them, so the band's motion is a one-line change. The deferred polish noted at
  HOS-84 close is done: those headers plus `ListingPageHeader.astro` no longer hardcode
  `0.3s` — every layout-collapse property (`max-height`, `padding`, `font-size`, `gap`,
  `margin`) reads the vars, so band and content collapse at one rate. Two things stay
  hardcoded on purpose: `opacity` fades (`0.2s`) and hover `color` (`0.15s`), which are
  meant to outrun the collapse. Consumers pass a `0.3s` / `ease` fallback, so a header
  rendered outside the band keeps its former standalone timing instead of losing the
  transition entirely.

The 8 consumers (6 entity `*DetailHeader`/`ExperienceHero`, `ListingPageHeader.astro`,
`mapa.astro`) opt into the shared compact contract via `wh-compact-row/title/badge/hide/demote`
utility classes; `wh-compact-hide`'s `max-height:0` collapse is defined once in `WaveHeader.astro`.

### Multi-select quick-filter facets (HOS-96)

The quick-filter chip rows on the listing pages (`/alojamientos/`, `/eventos/`,
`/publicaciones/`) are **multi-select**: clicking a chip accumulates its value in a
CSV array query param instead of navigating away or replacing a single value.

**Per-facet config model** — the single source of truth is
`src/lib/filters/facet-config.ts` (`FACET_CONFIG_BY_ID`). Each facet declares its own
`paramKey` (plural array param), `singularParamKey` (legacy scalar kept for
back-compat), `operator`, `enum`, and `dedicatedLandingPattern`. Accommodation `types`
is the blueprint (its multi-value backend + sidebar already existed); events and blog
`categories` replicate it. **To add a new multi-select facet (e.g. HOS-97
gastronomía/experiencias), add an entry here — no chip/sidebar/SEO branch changes.**

| Facet | `paramKey` | `singularParamKey` | operator | dedicated landing |
|---|---|---|---|---|
| Accommodation type | `types` | `type` | OR | `/alojamientos/tipo/{slug}/` |
| Event category | `categories` | `category` | OR | `/eventos/categoria/{slug}/` |
| Blog/post category | `categories` | `category` | OR | `/publicaciones/categoria/{slug}/` |
| Destination attraction | `attractions` | — | **AND** | client-side only, `outOfBackendScope` |
| POI category (HOS-147) | `categories` | — | **OR** | client-side only, `outOfBackendScope` |

Destinos stays **AND**-combined and entirely client-side (`cardMatchesFilter()` +
`startViewTransition`) — it must NOT import any of the OR-facet helpers below.

**POI thematic filter (HOS-147)** — on the destination DETAIL page, POIs are
filtered by category **entirely client-side** (owner decision D-3): the
destination POI endpoint (`GET /destinations/:id/points-of-interest`) already
returns the full, unpaginated set, so `DestinationPOIFilter.client.tsx` toggles
the already-rendered SSR cards (`[data-poi-card]` / `data-poi-categories` in
`DestinationPOISection.astro`) and the map markers in sync — no server round-trip.
Unlike the OR facets above it does NOT forward the param to the API; the URL
`?categories=` is for shareability only. It backs its chips with a NEW public
catalog endpoint (`GET /api/v1/public/poi-categories`, `poiCategoryApi.list()`)
and the POI payload's `categories[]` field (every category, not just
`primaryCategory`). The grid and map share one OR predicate
(`match-poi-category-filter.ts`) and one broadcast contract
(`poi-category-filter-event.ts`). Chips are present-only (D-5): only categories
appearing among the destination's POIs, and only when ≥2 are present.

**The URL query param is the ONLY shared state** between the chip row and the
`FilterSidebar` island — there is no in-memory store. Both derive their active/checked
state from the same param, so a crafted URL alone reproduces the full selection, and
browser back/forward (popstate) restores state for free. The sidebar seeds its initial
state from a `sidebarInitialParams` prop the PAGE builds — when renaming a
`FilterGroup` id you MUST update that page-side seed key too, or the sidebar silently
desyncs (there is no `window.location.search` fallback).

Helpers (`src/lib/filters/`): `read-facet-active-values.ts` (`readFacetActiveValues`,
the shared CSV/repeated-key/whitespace-tolerant, de-duplicating param reader),
`toggle-multi-query-param.ts` (`buildMultiToggleParamHref`, add/remove a value,
preserve other params, drop `page`), `build-clear-facet-chip.ts` (`buildClearFacetChip`,
the "Clear (N)" bulk-reset chip, returns `undefined` below 2 active values). Chips are
`FilterChips.astro` `<a>` elements carrying `aria-current` for the active state — NOT
`aria-pressed` (only valid ARIA on `role="button"`; using it on an `<a href>` is an
`aria-allowed-attr` violation, caught by the CI a11y sweep and removed). The component
stays href-agnostic (the page supplies `href`/`active`).

**Chip href alone is not enough**: each page must also read its array param and forward
it to the API list call (`endpoints.ts` `eventsApi/postsApi.list` accept `categories`,
passed as a CSV string). This closed the shipped latent bug where the sidebar already
serialized `?category=A,B` but the backend silently dropped the unknown key — now the
sidebar/chips write `?categories=A,B`, which the `categories` array param (schema →
model `inArray` branch → service) accepts. The singular `category`/`type` params stay
accepted for old links; the array wins when both are present.

**2+-value SEO rule** — the single shared predicate
`resolveFacetSeoDecision` (`src/lib/seo/promoted-facet-canonical.ts`) decides
`noindex`/canonical for every listing: 0 values → indexable + base canonical; exactly 1
value → indexable + the facet's dedicated-landing canonical (via
`dedicatedLandingPattern`); 2+ values → `noindex,follow` + canonical to the base listing
(no combinatorial duplicate URLs indexed). Add a new facet's SEO behavior by declaring
`dedicatedLandingPattern` in the config, not by writing new head logic. The guard test
`test/components/seo/facet-noindex.test.ts` asserts the three listings wire
`noindex={facetSeoDecision.noindex}` conditionally and never a hardcoded literal.

**Two rules bound the URL space these chips publish (HOS-524)** — the chip rows were
a measured crawler trap: Meta's `meta-webindexer` walked them on 2026-08-12 at ~3 req/s,
**104.997 requests in 24 h, 88% of the site's whole traffic**, and 99,98% of it bypassed
Cloudflare, because a listing with a query string is `DYNAMIC` by design and reaches the
origin and the DB on every hit.

1. **Canonical order** (`canonicalizeFacetValues`, `src/lib/filters/canonical-facet-order.ts`).
   Every facet CSV param is serialized **de-duplicated and lexicographically sorted**, never
   in click order. Click order made `?types=HOTEL,CABIN` and `?types=CABIN,HOTEL` two
   different URLs with identical content, so the reachable space was the enum's
   PERMUTATIONS (~10^10 for 13 types) instead of its subsets (8.192). Click order was never
   a decision: HOS-96's OQ-4 resolved **de-duplication** and nothing else — "first-seen
   order" was the incidental behavior of de-duplicating through a `Set`, and the old JSDoc
   mis-cited OQ-4 as having chosen it. Nothing reads the order (active state is set
   MEMBERSHIP, the API combines with `inArray`, the SEO decision only counts).
2. **Depth cap** (`FACET_CHIP_MAX_ACTIVE_VALUES = 3`, `src/lib/filters/facet-chip-depth.ts`).
   A chip that would grow the selection past 3 gets **no href** and renders inert, so the
   page stops publishing "one level deeper" links. Removing a value is **never** capped, at
   any depth — a crafted deep URL is always exitable. The `FilterSidebar` keeps unlimited
   multi-select: it navigates from JavaScript and publishes no links, so it is not crawl
   surface. **The cap bounds the LINK GRAPH, not what a user may filter by.**

   Count the chips a page actually EMITS, not the enum behind them — eventos and
   publicaciones render hardcoded rows of 8 (`CATEGORY_CHIP_DEFS` /
   `POST_CATEGORY_CHIP_DEFS`) against enums of 9 and 18, and destinos' badges come from
   the DB:

   | facet | chips | canonical only | capped at 3 |
   |---|---|---|---|
   | alojamientos `types` | 13 | 8.192 | **377** |
   | eventos `categories` | 8 | 256 | **92** |
   | publicaciones `categories` | 8 | 256 | **92** |
   | destinos `attractions` | 45 (DB) | ~3,5×10^13 | **15.225** |

   A capped chip's explanation is **visually-hidden text inside it**, never an
   `aria-label`: the inert element is a role-less `<span>` (and on destinos, an `<a>`
   without href), whose implicit role is `generic` — ARIA prohibits naming a `generic`
   element, so the label would never be computed and axe flags it
   (`aria-prohibited-attr`). Note that `apps/web/scripts/a11y-sweep/sweep.ts` visits the
   listings WITHOUT a query string, so no capped state is ever in its sample: that ruling
   is held by the guard test, not by the sweep.

There are **ten** writers of these CSV params, and every one of them must canonicalize —
the static guard `test/lib/filters/facet-url-space.guard.test.ts` fails on an eleventh that
does not, and on a second uncanonicalized write inside a file already on the list: the chip
href builder, the `FilterSidebar` reducer (`buildParamsFromState`), the destinos badge
builder AND its inline no-JS script, the hero `SearchBar`, the removable active-filter chips
on both accommodation listings, the saved-search replay in `SearchHistoryList.client.tsx`,
the AI search param serializer, and the API-call params plus sidebar seeds on the three
listings. **Most of them were found by the guard, not by reading** — the first pass of this
work believed there were two. Listing pages must resolve chip hrefs through `resolveFacetChipHref`,
**never** `buildMultiToggleParamHref` directly — the raw builder has no cap and is what the
sidebar and the client-side POI filter (which needs an uncapped toggle) use.

`rel="nofollow"` and the `robots.txt` `Disallow: /*?*<key>=` directives
(`facet-crawl-policy.ts`) are unchanged and still correct — they stop every crawler that
obeys them. `meta-webindexer` obeys neither (**0 requests to `/robots.txt`** in those 24 h),
which is why the trap had to be closed in the HTML and, as a stopgap, at the Cloudflare edge.

**The POI thematic filter (HOS-147) is deliberately NOT capped**: its hrefs are computed
from `window.location`, which is empty during SSR, so the served HTML always emits depth-1
links. Its crawlable space is bounded by construction, and capping it would only cost the
user a filter the crawler can never see.

> Gotcha: `AccommodationSearchHttpSchema.types` has NO enum `.pipe()` validation
> (unlike events/posts `categories`), so `?types=HOTEL,BOGUS` returns 200 (the bogus
> value just matches nothing), not a 400. This is pre-existing and out of HOS-96 scope.

### Partner pages: gold has one, silver does not (HOS-294)

The public partner directory (`/{lang}/partners/`, a filtered grid) was retired
by an owner decision and **is not coming back**. What replaced it is one page per
partner at `/{lang}/partners/<slug>/`, granted only to the `gold` tier — that
page is what separates the two paid partner plans, so the tier gate is a product
decision, not an implementation detail.

Four things a future reader would otherwise re-derive wrongly:

- **The gate is three-state, not boolean.** `PartnerService.getPublicBySlug`
  returns `found` / `gone` / `notFound`, and the route maps them to 200 / 410 /
  404. **`gone` keys off `partner.revokedAt` and nothing else** (HOS-562 —
  `packages/service-core/src/services/partner/partner.service.ts:608`): a
  revocation is a deliberate act, so 410 tells crawlers to deindex it. EVERY
  other non-visible state answers 404, **including a gold partner that fails the
  visibility check** (`ACTIVE` + `active` subscription) — i.e. one who simply
  stopped paying. That is deliberate: "they stopped paying" is not the claim
  "this is permanently gone", and a lapsed partner can come back. `notFound`
  also covers not-gold and no-row. Collapsing the two renders identically in a
  browser and silently costs the deindex signal. A gold partner downgraded to
  silver 404s for the same reason.
- **`noindex` is never a literal.** `evaluatePartnerIndexability`
  (`src/lib/seo/partner-indexable.ts`) is the ONE predicate, shared by the page
  and `sitemap-dynamic.xml.ts`, so the sitemap cannot advertise a URL the page
  serves `noindex`. It includes a minimum-content condition (a non-empty
  description) to keep two-line pages out of the index.
- **The carousel branches per tier, in both tracks.** `resolvePartnerLogoLink`
  (`src/lib/partner-logo-link.ts`) decides the href: gold → its own page as a
  plain internal link; anything else with a website → that site with
  `rel="sponsored nofollow noopener"` in a new tab; neither → no link at all,
  which is the normal day-one state since a freshly provisioned partner has
  `websiteUrl = null`. `PartnersSection.astro` renders its logos TWICE (a visible
  track and an `aria-hidden` duplicate for the seamless loop) and both must use
  the resolver, or the halves drift.
- **The tier is never rendered.** It decides whether the page exists and nothing
  else. `partners.tiers.*` was deleted from i18n on purpose. `partners.types.*`
  is gone too (HOS-2336): the type is an admin-managed catalog row, and the page
  renders its own `nameI18n` (page locale, then Spanish) and carries the
  `catalog-partner-types` cache tag so a rename purges it.

There is deliberately **no partner index page** (`/autores/<slug>/` is the same
shape). Consequently `partner` has an entity cache tag but no collection tag; a
partner write purges its own tag plus `home`, because the home carousel is the
only surface that lists partners.

### Publishing: one page per vertical (HOS-1156)

`/{lang}/publicar/`, `/{lang}/publicar/comer-y-salir/` and
`/{lang}/publicar/experiencias/` are the three pages the header's "Publicar"
menu opens. Each one carries the funnel AND the create form — there is no
funnel/form pair any more, and no vertical picker. Four rules a future reader
would otherwise re-derive wrongly:

- **The form slot has three states, and ONE place resolves them.**
  `resolvePublishPageSlot` (`src/lib/publish/publish-page-slot.ts`) returns
  `signup_cta` / `form` / `precheck_panel` plus every URL that state needs;
  `PublishFormSlot.astro` renders it. A page passes its own create island as the
  slot's children and branches on nothing. The two rules that live in the
  resolver are the ones three pages must not disagree about: the precheck
  **fails OPEN** (any error → the form, because the real cap is enforced by the
  create endpoint's 403 and failing closed would tell somebody with quota they
  are at their limit), and a signed-out visitor is **never redirected to login**
  (these are reached from a PUBLIC navbar button; both pages this replaced
  called `buildLoginRedirect` in their frontmatter).
- **Every publish path lives exactly once**, in
  `src/lib/publish/publish-page-paths.ts`, read by the pages, the header's
  `PUBLISH_CTA_OPTIONS`, the footer, the five 301s and `buildListingStartUrl`.
  This exists because the issue was CAUSED by a stale link: HOS-1032 repointed
  eighteen call sites at a 301 whose target had changed meaning, and one of them
  was the "Publicar" button. **A link to a redirect is a link whose destination
  somebody else can move** — rule `no-links-to-superseded-publish-urls` of `scripts/check-web-retired-surfaces.ts`
  fails CI on a new one.
- **The pages read the session, so they can never be edge-cached.** They live
  under the `publicar` segment, which is in `SESSION_OPTIONAL_SEGMENTS` and must
  stay off every cacheable list; a personalised response in a shared cache would
  serve one owner's draft names and quota to the next visitor
  (`test/pages/publish-pages-are-not-cacheable.guard.test.ts`).
- **`PUBLIC_REDIRECT_PATHS` is a hole in the `/mi-cuenta` login gate, and it is
  only safe while the pages behind it hold nothing.** The two retired
  `/mi-cuenta/comercio/nuevo/` URLs are 301s to public pages, so gating them
  would make an old bookmark demand an account in order to learn its destination
  no longer needs one. The danger is a page that is a redirect today and grows a
  body later, under a path whose prefix makes every reader assume it is
  protected — `test/lib/public-redirect-paths.guard.test.ts` is what fails then.

The per-vertical cap, the six-cell decision matrix and the delete-draft action
are shared with the API: see `PUBLICATION_LIMIT_KEYS` (`packages/verticals/src/publication/publication-types.ts`; `LIMIT_KEY_BY_PUBLISH_VERTICAL` was retired with `@repo/billing`, HOS-1626),
`GET /api/v1/protected/publish/precheck/{vertical}` and
`POST /api/v1/protected/{accommodations,venues,experiences}/{id}/purge`.
The owner's delete button runs PB12 on the three verticals (HOS-1477): the
listing moves to `PURGED` and its content is erased for good. The old
`DELETE /protected/{plural}/{id}` doors are retired; `publishApi.purge` is the
only wrapper, so the island does not know the endpoint.

### Mobile floating dock (HOS-1768)

`MobileDock.astro` in `src/components/shared/dock/` is the single fixed mobile
control row, mounted once by `BaseLayout.astro`. It measures visible
`data-dock-item` controls and publishes the height reserved by the page.

On mobile, the dock hides while scrolling down and returns while scrolling up, at the top or page end, while focus is inside it, and while CompareBar has a selection. The reserved `--mobile-dock-height` stays unchanged while hidden. `prefers-reduced-motion: reduce` disables the hide transition.

Slots are declared in `src/lib/mobile-dock/mobile-dock-slots.ts` and ordered
visually as: `above` (comparison bar), `filters`, `start` (list/map), then
`map-cards`, `ai-search`, `ai-chat`; `ScrollToTop` follows at the right edge.

To add a control, add a slot to `MOBILE_DOCK_SLOTS`, keep its `DockPortal`
mounted around children that appear or disappear, and put `data-dock-item` on
the measured control root. In its mobile CSS, hide it outside the dock and use
`position: static` inside `:global([data-mobile-dock])`. Add its source file to
`FIXED_POSITION_FILES` as `dock` in `test/static-guards/mobile-floating-dock.guard.test.ts`.

Portal only the control or comparison bar. Overlays, drawers, sheets and panels
stay outside: the dock row uses `backdrop-filter`, which creates a containing
block for fixed descendants.

The dock hides under `html[data-mobile-menu-open]`,
`html[data-search-panel-open]` and `html[data-filters-drawer-open]`.
`--z-floating-dock` is `--z-nav + 5`: above navigation and below dropdown,
popover, modal, toast and higher overlay layers. `--mobile-dock-height` is
measured at runtime and added to the mobile page bottom reservation.

Outside the mobile media query, the dock and its wrappers use
`display: contents`, so desktop controls keep their existing positioning.

### AI assistants panel (HOS-2184)

`/{lang}/mi-cuenta/asistentes-ia/` lets a user connect AI assistants to their account
over the [MCP server](../api/docs/mcp-server.md) and disconnect the ones they connected.

- **No web env var.** The page asks the API: `GET /.well-known/oauth-protected-resource`
  answers 200 with `resource` (the MCP URL) when the feature is on and 404 when off
  (`src/lib/mcp-discovery.ts`). Any failure reads as "off". The answer is cached
  (60 s positive, 30 s negative, stale-while-revalidate), so no request waits on it
  after the first.
- **Only real clients (HOS-2562).** A real client is a person with at least one
  business vertical: `isRealClient` in `@repo/schemas`, read from the EFFECTIVE
  permissions plus the `ownsHostTradeListing` / `ownsPartner` facts, never the roles.
  The API applies the same function (OAuth authorize, consent, token issuance and
  every `/mcp` request), so the web never decides alone. The sidebar and drawer list
  the entry only for a real client while the flag is on (`buildAccountNavModel`);
  nobody else gets a hidden copy (the HOS-2430 reveal island is gone). Both pages
  under `/mi-cuenta/asistentes-ia/` rewrite to the in-layout 404 for a non-client
  (`canUseAiAssistants`, `src/lib/ai-assistants-access.ts`), and the consent screen
  and the post-reset prompt offer no link to it.
- **Untrusted client text.** A client's `name`, `uri` and `logoUri` come from the
  client itself. They render as plain React text. Links go through `toSafeHttpsUrl`
  (https only) and the logo is never fetched.
- **Client ids are URLs for CIMD clients.** Always build the disconnect URL with
  `buildAiConnectionsUrl`, which percent-encodes the id.
- **Post-password-reset prompt.** `AiResetReviewPrompt` (`src/components/shared/ai-assistants/`)
  is mounted once in `BaseLayout` (`client:idle`). It checks the session in the browser
  (cached `/auth/me`), reads `pendingResetReview` from the same shared lookup, and, when
  present, shows a card that has no close button: only "Desconectar asistentes"
  (`revoke_previous`) or "Mantenerlos" (`keep`) dismiss it, and both call
  `POST /api/v1/protected/ai-connections/reset-review`. A 409 counts as answered. It does
  not depend on the MCP flag, and the pages stay session-blind.
- **Consent page.** `/{lang}/auth/consent/` (`OAuthConsent.client.tsx`) is where the
  OAuth provider sends the user to approve a client. It shows the account and the
  full capabilities, and sanitizes the client link.

## Common Gotchas

- **Locale param**: Access via `Astro.locals.locale` (validated by middleware), not `Astro.params.lang`
- **Trailing slashes**: Enforced by Astro config. Use `buildUrl()` from `src/lib/urls.ts` for all internal links
- **No hardcoded colors**: Use tokens. `bg-primary`, not `bg-blue-600`
- **No hardcoded strings**: Use `t()`. Even if only `es` is ready, all strings must go through i18n
- **No console.log**: Use `src/lib/logger.ts` which wraps `@repo/logger`
- **No default exports**: All `.ts` and `.tsx` files use named exports only
- **No raw API data in components**: Always go through `transforms.ts`
- **Uniform radius**: Cards and images use `var(--radius-card)`. Do NOT use `--radius-organic*` (deprecated)
- **Auth in islands**: Pass `Astro.locals.user` as props. Islands cannot read server locals
- **Image optimization**: `<Image>` from `astro:assets` for local images; `<img loading="lazy">` for remote
- **Tests here are NEVER typechecked** — see below before trusting a green suite

## `test/**` is outside the typecheck (measured 2026-09-02)

The `include` of `apps/web/tsconfig.json` is:

```
['.astro/types.d.ts', 'src/**/*.ts', 'src/**/*.tsx', 'src/**/*.astro', 'integrations/**/*.ts']
```

**`test/**` is not in it.** Vitest does not typecheck either. So a fixture in this
app can carry extra fields, missing fields, or fields of the wrong type and
**nothing sees it** — not `pnpm typecheck`, not CI, not the pre-commit hook.

How it surfaced: narrowing `DirectoryReviewReply` from 7 fields to 5 (HOS-1067)
left two fixtures still constructing `reviewId` and `moderationState`. All 25 tests
stayed green. Pointing a temporary tsconfig at one of those files makes `tsc` emit
`TS2322: Object literal may only specify known properties, and 'reviewId' does not
exist in type 'DirectoryReviewReply'`.

This is a whole class of false green: when you change an interface or a payload
type consumed by `apps/web`, the typecheck confirms `src` is fine and says
**nothing** about the tests. A stale fixture keeps running and keeps passing while
asserting a shape the app no longer produces.

**How to apply**: when narrowing or changing a type consumed here, grep its fixtures
by hand for the fields you removed instead of trusting the typecheck. This does not
apply the same way in `apps/api`, whose tsconfig does reach its tests — compare
before assuming.

## Accepted production-build warnings (`pnpm build`)

`pnpm build` (Astro + Vite/Rolldown) completes successfully (exit 0). It emits a
set of warnings that were reviewed under BETA-78 and accepted — they are **not
defects**. All of them are upstream artifacts of the Vite→Rolldown / Astro
transition (none come from our own `astro.config.mjs`), so there is nothing to
fix on our side:

- `esbuild option deprecated, use oxc instead` (`vite:react-babel`) and the
  `@vitejs/plugin-react` → `@vitejs/plugin-react-oxc` recommendation. Upstream;
  out of scope (same call as the admin app — see `apps/admin/CLAUDE.md`).
- `optimizeDeps.rollupOptions` / `optimizeDeps.esbuildOptions` deprecation hints
  (the latter set by the `astro:dev-toolbar` plugin) → suggest `rolldownOptions`.
  Upstream / set by Astro's own plugins.
- ``resolve.alias` contains an alias with `customResolver` (deprecated, removed in
  Vite 9)``. **Not ours** — `customResolver` does not appear anywhere in the repo;
  it is injected by an Astro integration. Out of scope until Astro updates it.
- `transformWithEsbuild is deprecated, migrate to transformWithOxc`. Upstream.
- `(!) Some chunks are larger than 500 kB` — currently two client chunks exceed
  the limit (~1 MB and ~770 kB; Astro does not list which in the log). This is a
  **runtime load-performance** concern only — it does NOT affect test time
  (Vitest never bundles) and only marginally affects build time. Far less severe
  than the admin's 4 MB chunk (BETA-86); the web already code-splits by island
  (SPEC-176). Accepted for now; revisit if a perf pass is prioritized.

## lib/ File Origins

Files in `src/lib/` come from the previous web app iteration with varying levels of adaptation:

### Copied as-is (no changes needed)

`api/client.ts`, `api/types.ts`, `api/index.ts`, `cn.ts`, `format-utils.ts`, `media.ts`, `page-helpers.ts`, `urls.ts`, `validation/`, `store/toast-store.ts`, `sanitize-html.ts`, `tiptap-renderer.ts`

### Copied + adapted

- `env.ts` - Same schema, app-specific error messages
- `logger.ts` - Same prefix `[HOSPEDA-WEB]`
- `i18n.ts` - Verify namespace imports match `@repo/i18n`
- `colors.ts` - Expanded from `category-colors.ts` to include accommodation types, post categories, event categories, tags
- `pricing-plans.ts` - Adjusted field mapping if billing API structure changes
- `auth-client.ts` - Unified error types to use `ApiResult<T>` instead of custom `AuthApiResult`

### Rewritten for this app

- `api/endpoints.ts` - New endpoints matching page structure
- `api/endpoints-protected.ts` - New protected endpoints
- `api/transforms.ts` - New transforms matching component props
- `middleware.ts` - Updated routes, CSP, using route constants
- `middleware-helpers.ts` - Uses `routes.ts` constants, no duplicated `getApiUrl()`
- `routes.ts` - NEW file: centralized route segment constants

### Key improvements over previous iteration

1. **No duplicated `getApiUrl()`** - Lives only in `env.ts`, imported everywhere
2. **Unified error types** - `ApiResult<T>` everywhere, no `AuthApiResult`
3. **Route constants** - Protected/auth paths in `routes.ts`, not hardcoded in middleware
4. **`colors.ts` instead of `category-colors.ts`** - Single file for ALL entity color mappings

## Key Dependencies

| Package | Purpose |
|---------|---------|
| `astro` | Core framework |
| `@astrojs/react` | React island integration |
| `@astrojs/node` | SSR adapter (standalone, long-running Node server) |
| `clsx` | Conditional CSS class joining |
| `@repo/i18n` | Translations + date/number/currency formatting |
| `@repo/schemas` | Zod validation schemas (source of truth for types) |
| `@repo/icons` | Phosphor icon wrappers |
| `@repo/logger` | Structured logging |
| `@repo/auth-ui` | Authentication UI components |
| `@repo/feedback` | Feedback FAB widget |
| `better-auth` | Authentication (via @repo/auth-ui) |

## Related Documentation

- [Style Guide](STYLE_GUIDE.md) - Complete design token and component reference
- [README](README.md) - Quick start and page list
- [Root CLAUDE.md](../../CLAUDE.md) - Monorepo-wide conventions
- [API Route Architecture](../api/docs/route-architecture.md) - API tier reference
- [i18n Guide](../../packages/i18n/docs/guides/usage.md) - Translation system
- [Dependency Policy](../../docs/guides/dependency-policy.md) - What to use for what

### Breadcrumbs (HOS-2623)

One component: `components/shared/navigation/Breadcrumbs.tsx` (React, no client directive), mounted from Astro through the thin adapter `Breadcrumbs.astro` and from the account kit through `PageHeader`'s `breadcrumbs` prop.

- Pass the FULL trail excluding home, current page LAST (`{ label, path? }`). The visible trail is ancestors only; when Inicio would be the only ancestor nothing is rendered. The same items produce the `BreadcrumbList` JSON-LD (current page last, canonical URL). Never call a separate JSON-LD component; use `jsonLd={false}` for noindex pages.
- Labels come from `nav.breadcrumbLabels.*` through `lib/navigation/breadcrumb-labels.ts` (<= 24 chars, tested). Never use a hero/marketing title as a crumb label. Levels without a page do not exist.
- Below 640px only the parent shows, as `‹ Parent`.
- Mi cuenta: top-level sections have no breadcrumb; nested pages pass `buildAccountBreadcrumbs` (`Mi cuenta > section > ...`) instead of a `back` link.
