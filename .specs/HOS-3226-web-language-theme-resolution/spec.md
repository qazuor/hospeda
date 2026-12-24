---
title: Web language and theme resolution at login, for guests and across sessions
linear: HOS-3226
statusSource: linear
created: 2026-12-24
type: feature
areas:
  - web
  - api
  - auth
---

# Web language and theme resolution at login, for guests and across sessions

## 1. Summary

Signing in always applies the language and theme saved on the account. A guest
who opens the root URL gets the browser's language, with Spanish as the fallback, and always starts in the light theme. Signing out changes neither.

## 2. Problem

A visitor who arrives through a Portuguese link and signs in stays in
Portuguese, even when the account says Spanish. The saved theme is applied only
some of the time (HOS-2117). A guest always lands in Spanish on URLs without a
language, whatever the browser says.

## 3. Goals

- G-1: every sign-in applies the saved language and theme.
- G-2: with an open session, the web is always shown in the saved language.
- G-3: guests get the browser's language on the root URL (`/`).
- G-4: "never chose" and "chose" are distinguishable everywhere.
- G-5: signing out keeps the language and theme on screen.

## 4. Non-goals

- NG-1: the admin theme (HOS-3227) and the admin language (HOS-2793).
- NG-2: the mobile app.
- NG-3: the language of a scanned QR code (HOS-1204).
- NG-4: translating content that has no translation today.

## 5. Current baseline

Read on `origin/staging` at `3ed10b23da`.

- **Language at sign-in.** No web sign-in reads `settings.languageWeb`.
  `resolveAuthTabsRedirectConfig` (`apps/web/src/lib/auth-tabs-config.ts`)
  builds the destination with the locale of the sign-in page.
- **Theme at sign-in.** `AuthedPreferenceSync.client.tsx` calls
  `loadSavedTheme()` once, on mount. It gives up when
  `data-user-authenticated` or the `/auth/me` snapshot is not there yet, and
  never retries.
- **Invented preferences.** `UserSettingsSchema` declares
  `themeWeb: ThemeEnumSchema.default('system').optional()` and
  `languageWeb: LanguageEnumSchema.default('es').optional()`. Zod materialises
  both on parse, and `GET /protected/users/:id` parses its response with that
  schema. An account that never chose is answered `system` and `es`.
- **Invented writes.** The admin screens `account/preferences.tsx` and
  `account/notifications.tsx` build a settings object with all four theme and
  language fields, filling gaps with `system` and `es`.
- **URLs without a language.** `middleware.ts` step 4 sends them to
  `DEFAULT_LOCALE` with a 301. `Accept-Language` is read only by
  `pages/grupo/[token].astro`.
- **The root URL.** On production and staging, `/` answers a 301 with an
  absolute `Location` and no `cf-cache-status`, unlike `/destinos/`. Two Cloudflare
  Redirect Rules do it, one per host (`HOS-369 W1-4`), confirmed in the
  dashboard on 2026-12-24.
- **Guest choice.** `LanguageSwitcher` writes `localStorage.preferredLocale`.
  Nothing reads it.
- **Already correct.** Guests default to light, and both sign-out helpers keep
  the theme and the page locale.

Production, 42 non-deleted accounts, 2026-12-24:

| `themeWeb` | `languageWeb` | Accounts |
| --- | --- | --- |
| light | es | 17 |
| none | es | 13 |
| none | none | 7 |
| system | es | 3 |
| dark | es | 2 |

## 6. Proposed design

### 6.1 Owner decisions (2026-12-24)

- **D-1, guest on a URL with a language:** respect the URL and show a
  dismissible notice offering the visitor's own language.
- **D-2, sign-in with nothing saved:** keep what the visitor was seeing and save
  it. A visitor who came through a link in a language other than the browser's
  and never used the switcher gets the browser's language, saved and applied.
- **D-3, open session on a URL in another language:** always go to the saved
  language. The switcher is what changes it.
- **D-4, "System" theme:** stays as an explicit choice. Stored web values of
  `system` become `light` once.
- **D-5, admin theme:** separate issue, not scheduled.
- **D-6, URLs without a language:** only `/` resolves the visitor's language.
  Every other one keeps its 301 to `/es/...`. The SEO review recommended it: a
  permanent redirect keeps an unambiguous signal for old links.

### 6.2 Resolution order

| Situation | Language | Theme |
| --- | --- | --- |
| Session, preference saved | Saved value | Saved value |
| Sign-in, nothing saved | Switcher choice, then browser, then page locale. Saved afterwards | Current choice, then light. Saved afterwards |
| Guest, URL with a language | The URL | Stored choice, then light |
| Guest, `/` | Switcher choice, then browser, then `es` | Stored choice, then light |
| Guest, any other URL without a language | `es` | Stored choice, then light |

This changes the HOS-617 order (URL before account) for page views of signed-in
web users only. `resolveDisplayLocale` keeps its order for its other callers.

### 6.3 Stop inventing preferences

Remove `.default()` from `themeWeb` and `languageWeb` in `UserSettingsSchema`.
The admin fields keep theirs. Every reader then handles absence itself:

- Preferences and the admin screens display light when no theme is saved.
- The admin screens send only the field that changed.
- Emails keep falling back to `es`.

This ships first or together with the rest. Applying the saved language while
the API still invents `es` would send every undecided visitor to Spanish.

### 6.4 One step after every sign-in

A new session-aware page, `/{lang}/auth/continuar/`, receives the validated
destination. Email and password, OAuth, and the verification link all go
through it, built by one shared helper.

1. Without a session, it goes to the sign-in page and keeps the destination.
2. It reads the raw saved settings and resolves language and theme per 6.2.
3. It saves whichever value was missing. A failed save does not block entry.
4. It writes the theme to `localStorage` and the language to the stores in 6.5.
5. It replaces itself in history with the destination in the resolved language,
   keeping query and fragment.

The destination goes through `resolveSafeReturnPath` or `validateCallbackUrl`
again: the parameter is attacker-controlled. An external destination, such as
the admin, is not rewritten. The page is `no-store` and `noindex`. Its inline
script is static and reads its data from attributes, so the CSP hash is stable.

The partner claim forms sign in without leaving the page. They apply the same
resolution before continuing.

### 6.5 Where the language is remembered

- **`preferred_locale` cookie.** The last language chosen with the switcher or
  applied from the account. First party, `SameSite=Lax`, one year, no personal
  data. The server reads it only on `/`. It replaces
  `localStorage.preferredLocale`.
- **`accountLocale` in `localStorage`.** Exists only while signed in. Pages
  served from the edge cache use it. Sign-out removes it, and so does an
  `/auth/me` answer that says there is no session.

### 6.6 Open session on another language

- **Pages that read the session** (Mi cuenta and similar): the middleware
  redirects with a 302 on GET, keeping the query. This needs `languageWeb` in
  the `/auth/me` payload.
- **Cacheable pages:** an inline script in `<head>` compares `accountLocale`
  with the URL before first paint and calls `location.replace`. The HTML stays
  session-blind and identical for everybody.
- **Sessions that predate the release** have no `accountLocale`.
  `AuthedPreferenceSync` fills it once the session is confirmed.

Exempt from both: language-neutral routes, `/auth/*`, and pages that exist only
in Spanish (`/presentacion/*`). The last one matters: the site already redirects
those to `/es/`, so not exempting them creates an infinite loop.

### 6.7 Switching language while signed in

`LanguageSwitcher` waits for the PATCH before navigating, as Preferences already
does. Otherwise the next page reads the old value and sends the user back. On
failure it shows the error and stays on the page. Guests keep plain links.

### 6.8 The root URL

`/` answers a 302 to the resolved locale, with `Cache-Control: private,
no-store` and `Vary: Accept-Language, Cookie`, because its answer depends on the
visitor. Every other URL without a language keeps its 301 to `/es/...`.
`x-default` stays on `/es/`, and pages with a language get no `Vary`.

The Cloudflare rule for `/` has to be off for the request to reach the app. The
staging rule was disabled on 2026-12-24 with owner approval. The production rule
stays active until the owner approves it. `scripts/smoke-test.sh` accepts both
answers.

### 6.9 Notice for guests

A small non-blocking island. It appears when the visitor's language (cookie,
then `navigator.languages`) is supported and differs from the page's. Its text
is written in the visitor's language. Accepting stores the choice and opens the
same page in that language. Dismissing hides it for good in that browser. It is
not shown to signed-in users or on pages without a translation.

### 6.10 Theme

The page in 6.4 fixes HOS-2117 for sign-ins. `AuthedPreferenceSync` also waits
for the session to be confirmed instead of trying once.

## 7. Data model / contracts

- `UserSettingsSchema`: `themeWeb` and `languageWeb` lose their defaults. An
  absent value is now absent in the response.
- `/api/v1/public/auth/me`: adds `languageWeb`, nullable.
- Seed data migration: `settings.themeWeb` from `system` to `light`. It touches
  no other key and runs once. No structural migration.
- No new environment variables.

## 8. UX / UI behavior

- Signing in shows no intermediate content beyond a neutral background.
- Notice copy: "Esta página está disponible en español" with "Ver en español",
  plus the English and Portuguese equivalents, in `@repo/i18n`.
- The notice does not shift the layout, can be reached by keyboard, and does
  not overlap the cookie banner.

## 9. Acceptance criteria

- AC-1: with `es` saved, signing in from `/pt/` lands on `/es/`, by password, by
  Google, and through the verification link.
- AC-2: with `dark` saved, signing in from a light page lands in dark, including
  a second sign-in in the same tab.
- AC-3: an account with nothing saved gets no `themeWeb` or `languageWeb` in the
  API response.
- AC-4: with nothing saved and a `pt-BR` browser, signing in keeps Portuguese
  and light, and both are saved.
- AC-5: with nothing saved, a Spanish browser and no switcher use, signing in
  from a `/pt/` link lands on `/es/` and saves `es`.
- AC-6: a guest with `Accept-Language: pt-BR` opening `/` lands on
  `/pt/`. With an unsupported or missing header, on `/es/`. `/destinos/` keeps
  its 301 to `/es/destinos/`.
- AC-7: the `/` redirect is a 302 with `no-store`, and keeps the query.
- AC-8: a guest who chose English with the switcher and opens `/` lands on
  `/en/`, whatever the browser says.
- AC-9: a guest with a Spanish browser on a `/pt/` page stays there and sees the
  notice. Once dismissed, it does not come back.
- AC-10: a signed-in user with `es` saved who opens a `/pt/` page ends on the
  same page in `/es/`, with query and fragment, on public and account pages.
- AC-11: a signed-in user who switches to English stays in English on the next
  account page, with no bounce back.
- AC-12: a signed-in user with `en` or `pt` saved can open `/es/presentacion/`
  without a redirect loop.
- AC-13: signing out keeps the language and theme on screen.
- AC-14: a guest with no stored theme sees light, with the system in dark.
- AC-15: after the migration no account has `themeWeb: system`, and choosing
  "System" later is kept.
- AC-16: saving any admin preference does not write fields the user left alone.
- AC-17: the destination parameter of the new page rejects external URLs that
  are not on the allowlist.
- AC-18: the HTML of public pages is identical with and without a session.

## 10. Risks

- R-1: redirect loops between the saved language and routes that force another
  one. Covered by the exemptions in 6.6 and by AC-12.
- R-2: browsers that cached the old 301 keep going to `/es/` until it expires.
  It cannot be undone from the server.
- R-3: `/` moves from a 301 to a 302. Crawlers that send no
  `Accept-Language` still get `/es/`.
- R-4: an expired session leaves `accountLocale` behind for one page view.
- R-5: a host cannot preview a listing in another language without changing
  their own preference. Accepted with D-3.

## 11. Open questions

None. OQ-1 (is the `/` redirect a Cloudflare rule?) was confirmed on 2026-12-24.
See 5 and 6.8.

## 12. Implementation notes

Suggested order, each step deployable on its own:

1. Schema defaults, their readers, and the admin writes (6.3).
2. Data migration (D-4).
3. Post-sign-in page and theme sync (6.4, 6.10). Closes HOS-2117.
4. Open session and switcher (6.6, 6.7).
5. The root URL, Cloudflare included (6.8).
6. Guest notice (6.9).

Checks before relying on them:

- Whether `/auth/me` or the actor is cached in the API. A stale `languageWeb`
  breaks AC-11.
- Whether the cookies page must list `preferred_locale`.
- Existing guards that constrain this work: `theme-single-source.guard.test.ts`,
  `internal-links-same-locale.guard.test.ts` and the session-blind guard.
- Add a guard that fails when a web sign-in skips the shared helper.

Manual smoke is required on staging: Google sign-in, the verification email, and
edge caching cannot be proven locally.

## 13. Linear

Canonical tracking:
HOS-3226
