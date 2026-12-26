# CLAUDE.md - i18n Package

> **📚 Main Documentation**: For project-wide guidelines, workflows, and standards, see [CLAUDE.md](../../CLAUDE.md) in the project root.

This file provides guidance for working with the Internationalization package (`@repo/i18n`).

## Overview

Internationalization (i18n) utilities and translation management for supporting multiple languages across the Hospeda platform. Currently supports Spanish (es), English (en), and Portuguese (pt).

## Key Commands

```bash
# Testing
pnpm test              # Run all tests
pnpm test:watch        # Watch mode

# Code Quality
pnpm typecheck         # TypeScript validation
pnpm lint              # Biome linting
pnpm format            # Format code
```

## Usage

### Basic Translation

```ts
import { t } from '@repo/i18n';

// Simple translation
const greeting = t('common.greeting');
// "Hola" (in Spanish) or "Hello" (in English)

// Translation with variables
const welcome = t('common.welcome', { name: 'Juan' });
// "Bienvenido, Juan" or "Welcome, Juan"
```

### Changing Locale

```ts
import { locale, setLocale } from '@repo/i18n';

// Get current locale
console.log(locale.get()); // 'es'

// Change locale
setLocale('en');

console.log(t('common.greeting')); // "Hello"
```

### Using in React

```tsx
import { useTranslation } from '@repo/i18n/react';

export function MyComponent() {
  const { t, locale, setLocale } = useTranslation();

  return (
    <div>
      <h1>{t('page.title')}</h1>
      <p>{t('page.description', { count: 5 })}</p>

      <button onClick={() => setLocale('en')}>English</button>
      <button onClick={() => setLocale('es')}>Español</button>
    </div>
  );
}
```

### Using in Astro

```astro
---
import { t } from '@repo/i18n';

const title = t('page.home.title');
const description = t('page.home.description');
---

<h1>{title}</h1>
<p>{description}</p>
```

## Translation Files

### Structure

```
locales/
├── es/                    # Spanish (default)
│   ├── common.json            # Common UI translations
│   ├── auth.json              # Authentication
│   ├── accommodations.json    # Accommodation pages
│   ├── destination.json       # Destination pages
│   ├── nav.json               # Navigation items
│   ├── footer.json            # Footer content
│   ├── newsletter.json        # Newsletter CTA
│   ├── ui.json                # Generic UI elements
│   ├── contact.json           # Contact form
│   ├── admin-tabs.json        # Admin panel tab labels
│   ├── account.json           # User account pages
│   └── review.json            # Review components
├── en/                    # English (same structure, without admin-*)
└── pt/                    # Portuguese (same structure, without admin-*)
```

**The admin panel is Spanish only (HOS-3674).** Write the texts of an `admin-*` namespace
only in `es`; `check-locales` ignores whatever `en` and `pt` still hold for it, and `t()`
falls back to `es`. The rule is the `admin-` prefix, not a list: every other namespace, web
or email, needs all three languages or CI fails.

### Translation File Format

```json
// locales/es/common.json
{
  "greeting": "Hola",
  "welcome": "Bienvenido, {{name}}",
  "buttons": {
    "save": "Guardar",
    "cancel": "Cancelar",
    "delete": "Eliminar"
  },
  "messages": {
    "success": "Operación exitosa",
    "error": "Ocurrió un error"
  }
}
```

```json
// locales/en/common.json
{
  "greeting": "Hello",
  "welcome": "Welcome, {{name}}",
  "buttons": {
    "save": "Save",
    "cancel": "Cancel",
    "delete": "Delete"
  },
  "messages": {
    "success": "Operation successful",
    "error": "An error occurred"
  }
}
```

## Key Patterns

### Nested Keys

```ts
// Access nested translation keys with dot notation
t('common.buttons.save'); // "Guardar"
t('auth.errors.invalidCredentials'); // "Credenciales inválidas"
```

### Pluralization

```json
{
  "items": {
    "zero": "No items",
    "one": "{{count}} item",
    "other": "{{count}} items"
  }
}
```

```ts
t('items', { count: 0 }); // "No items"
t('items', { count: 1 }); // "1 item"
t('items', { count: 5 }); // "5 items"
```

### Variables/Interpolation

```json
{
  "userGreeting": "Welcome back, {{name}}!",
  "itemsFound": "Found {{count}} {{type}} in {{city}}"
}
```

```ts
t('userGreeting', { name: 'María' });
// "Welcome back, María!"

t('itemsFound', { count: 10, type: 'hotels', city: 'Buenos Aires' });
// "Found 10 hotels in Buenos Aires"
```

### Dates and Numbers

```ts
import { formatDate, formatNumber, formatCurrency } from '@repo/i18n';

// Format date according to locale
formatDate(new Date(), 'es'); // "15 de enero de 2024"
formatDate(new Date(), 'en'); // "January 15, 2024"

// Format number
formatNumber(1234.56, 'es'); // "1.234,56"
formatNumber(1234.56, 'en'); // "1,234.56"

// Format currency
formatCurrency(1299.99, 'ARS', 'es'); // "$ 1.299,99"
formatCurrency(1299.99, 'USD', 'en'); // "$1,299.99"
```

## Type Safety

Generate TypeScript types from translations:

```bash
# Generate translation keys type
pnpm gen:i18n-types
```

This creates types for autocomplete:

```ts
// Auto-complete for translation keys
t('common.buttons.save'); // ✓ Type-safe
t('common.buttons.invalid'); // ✗ TypeScript error
```

## Best Practices

1. **Organize by feature** - separate translation files by domain
2. **Use consistent keys** - follow naming conventions
3. **Provide fallbacks** - always have English translations
4. **Avoid hardcoding text** - use translation keys everywhere
5. **Keep translations in sync** - ensure all keys exist in all locales (`admin-*`: only `es`)
6. **Use variables** for dynamic content
7. **Test both locales** - ensure UI works in all languages
8. **Respect locale formats** - dates, numbers, currencies

## Common Translation Keys

```
common.* - Common UI elements
auth.* - Authentication/authorization
errors.* - Error messages
validation.* - Form validation
navigation.* - Navigation items
actions.* - Action buttons (save, edit, delete)
status.* - Status labels
```

## Integration Examples

### In Forms

```tsx
import { useTranslation } from '@repo/i18n/react';

export function LoginForm() {
  const { t } = useTranslation();

  return (
    <form>
      <label>{t('auth.email')}</label>
      <input type="email" placeholder={t('auth.emailPlaceholder')} />

      <label>{t('auth.password')}</label>
      <input type="password" />

      <button type="submit">{t('auth.login')}</button>
    </form>
  );
}
```

### In Error Messages

```ts
import { t } from '@repo/i18n';

if (!user) {
  throw new Error(t('errors.userNotFound'));
}

if (!hasPermission) {
  throw new Error(t('errors.forbidden'));
}
```

### Language Switcher Component

```tsx
import { useTranslation } from '@repo/i18n/react';

export function LanguageSwitcher() {
  const { locale, setLocale } = useTranslation();

  return (
    <select value={locale} onChange={(e) => setLocale(e.target.value)}>
      <option value="es">Español</option>
      <option value="en">English</option>
    </select>
  );
}
```

## Supported Locales

- `es` - Spanish (default)
- `en` - English
- `pt` - Portuguese

## Key Dependencies

None - lightweight implementation using JSON files.

## Notes

- Default locale is Spanish (`es`)
- Locale preference stored in localStorage (client-side)
- Server-side rendering uses request headers or default locale
- Missing translations fall back to English

## PT-BR Conventions

- Use "voce" (not "tu") for second person
- CEP for postal codes (not "codigo postal")
- "Faturamento" for billing
- Placeholder format: `{{variable}}`

## Product Terms (HOS-3246)

One term per concept. Use these in locale files and in inline `en` / `pt` copy.

| Concept | es | en | pt |
| --- | --- | --- | --- |
| Alojamiento | alojamiento | accommodation | **hospedagem** (never "acomodação" or "alojamento") |
| The brand | Hospeda | Hospeda | **a Hospeda**, feminine: da, na, à, pela Hospeda |
| Comer y salir, as the section name | Comer y salir | **Food & nightlife** | Comer e sair |

In a sentence, "places to eat and go out" is fine in English: it describes the
places, it does not name the section.

## Related Documentation

- [Package Documentation](./docs/README.md) — Complete i18n guide
- [Usage Guide](./docs/guides/usage.md)

<claude-mem-context>
# Recent Activity

<!-- This section is auto-generated by claude-mem. Edit content outside the tags. -->

*No recent activity*
</claude-mem-context>
