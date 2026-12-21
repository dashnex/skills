# Lazy modules: load a module's browser code on demand

Read this when you build or change a module's client side (`src/client.ts`, `src/pages/`, browser
listeners, components other modules use), or when an app loads slowly. A lazy module ships almost nothing
in the bundle every visitor downloads: its pages, the UI it injects and the listeners of page-specific
events are fetched the first time they are needed. Since `@dashnex/core` 1.21.0.

## Contents

- [What every visitor downloads](#what-every-visitor-downloads)
- [Requirements](#requirements)
- [Make a module lazy, step by step](#make-a-module-lazy-step-by-step)
- [Complete example](#complete-example)
- [Server-rendered pages](#server-rendered-pages)
- [How it behaves](#how-it-behaves)
- [Check the result](#check-the-result)
- [Checklist](#checklist)

## What every visitor downloads

The app bundles every installed module's client entry (`src/client.ts`) and everything it imports
**statically**. A page component imported at the top of `src/pages/index.tsx`, a listener imported at the top
of `src/client.ts`, or one `import … from '@dashnex/core'` (the server entry) in browser code ends up in
the code every page loads, for every visitor — including people who never open that page or lack the role
to see it. Translations are already loaded per language through the `locales` loaders; this guide is about
code.

## Requirements

- `"@dashnex/core": ">=1.21.0"` in `peerDependencies` (`lazyComponent`, `lazyListener` from
  `@dashnex/core/client`). Use `"@dashnex/types": ">=1.10.1"` in `devDependencies` so
  `Page.component: lazyComponent(...)` type-checks.
- `@dashnex/system` 1.20.0 or later in the app makes navigation fetch a lazy page's code (and the module's
  translations) before showing it, so there is no blank frame. Older apps still work: the page shows its
  `fallback` while the code loads.
- The module template still imports its page directly: switch it to `lazyComponent` when you start a module.

## Make a module lazy, step by step

1. **Pages.** In `src/pages/index.tsx`, wrap every page in `lazyComponent(() => import('./X.js'))` instead of
   importing it. Keep the file to `lazyComponent`, `getTranslations`, layouts and types. A page with `roles`
   is only downloaded by viewers who have them. Details: [pages.md](pages.md#loading-page-code-on-demand).

2. **Listeners of page-specific events.** Wrap them in `lazyListener(() => import('./listeners/x.js').then((m) => m.onX))`:
   settings and account blocks (`system.admin_settings_get`, `system.user_account_get`), contact pages
   (`contacts.contact_get`, `contacts.contact_merge_get`), the editor (`editor.*_get`), Automations
   (`automations.*_get`), `auth.settings_get`. Keep listeners of events every page emits eager
   (`system.menu_get`, `system.layouts_get`, `system.scripts_render`, `system.overlays_get`,
   `core.before_page_load`, `core.after_page_load`, `auth.locale_changed`): the emit waits for the fetch, so
   making them lazy delays every page. Full list: [events.md](events.md).

3. **Components that eager listeners inject.** `system.widgets_get` and `system.html_content_hydrate` fire
   on every page, but the listener only decides what to show: keep it eager and push a
   `lazyComponent(...)`. Do the same for components in eager menu or layout listeners.

4. **Components you export for other modules.** Export them from `src/client.ts` as `lazyComponent`s, so a
   module that imports one doesn't pull your code into its bundle:
   `export const OptinForm = lazyComponent<OptinFormProps>(() => import('./components/OptinForm.js').then((m) => m.OptinForm))`
   (as `@dashnex/contacts` does).

5. **No server code in the browser.** In browser code import only client entries (`@dashnex/core/client`,
   `@dashnex/auth/client`, `@dashnex/system/client`, `@dashnex/ui/client`); never `@dashnex/core` or
   `@dashnex/auth`, not even for a type-safe helper (use `import type` for types). Don't export server-only
   helpers from `src/client.ts`; export them from `src/server.ts`, or load them when called:
   `export const helper = async (...args) => (await import('./server-only.js')).helper(...args)`.

6. **Raise the peer** to `"@dashnex/core": ">=1.21.0"` and say in the changelog that pages now load on demand.

## Complete example

```ts
// src/client.ts
import packageJson from '../package.json' with { type: 'json' }
import dashnexConfig from '../dashnex.json' with { type: 'json' }
import type { ModuleConfig } from '@dashnex/types'
import { lazyComponent, lazyListener } from '@dashnex/core/client'
import { pages } from './pages/index.js'
import { onMenuGet } from './listeners/system.menu-get.js'         // every page: eager
import { onWidgetsGet } from './listeners/system.widgets-get.js'    // eager listener, pushes lazy components

// For other modules: they import this without pulling the card's code.
export const DealCard = lazyComponent(() => import('./components/DealCard.js').then((m) => m.DealCard))

export default {
  name: packageJson.name,
  version: packageJson.version,
  description: packageJson.description,
  ...dashnexConfig,
  locales: {
    en: () => import('./locales/en.json'),
    es: () => import('./locales/es.json'),
  },
  pages,
  listeners: [
    { event: 'system.menu_get', handler: onMenuGet },
    { event: 'system.widgets_get', handler: onWidgetsGet },
    { event: 'system.admin_settings_get', handler: lazyListener(() => import('./listeners/system.admin-settings-get.js').then((m) => m.onAdminSettingsGet)) },
    { event: 'contacts.contact_get', handler: lazyListener(() => import('./listeners/contacts.contact-get.js').then((m) => m.onContactsContactGet)) },
  ],
} as ModuleConfig
```

```ts
// src/listeners/system.widgets-get.ts — eager, but the widget's code loads only when it is shown
import type { WidgetsGetContext } from '@dashnex/system/client'
import { getTranslations, lazyComponent } from '@dashnex/core/client'

// Admin-only: its code loads when an admin's dashboard renders it.
const RecentDealsWidget = lazyComponent(() => import('../widgets/RecentDealsWidget.js').then((m) => m.RecentDealsWidget))

export async function onWidgetsGet(context: WidgetsGetContext) {
  const t = await getTranslations('@acme/crm')
  context.widgets.push({
    get name() { return t('widget.recentDeals') },
    component: RecentDealsWidget,
    roles: ['admin'],
  })
}
```

## Server-rendered pages

Pages with `ssr: true`, or claimed in `core.page_resolve`, may be lazy too: the page resolver loads the
code on the server before rendering and hands the browser the real component. If loading fails it logs the
error and the page renders in the browser instead (`render: 'browser'`). See [pages.md](pages.md).

## How it behaves

- `lazyComponent(loader, { fallback? })` fetches once, the first time it renders or `preload()` runs; `loaded`
  is the real component afterwards. The loader returns a module with a `default` export or the component
  (`.then((m) => m.Named)`).
- `lazyListener(loader)` fetches the handler (and everything it imports) on the first emit of its event; that
  emit waits for the fetch, later ones don't.
- A failed fetch, typically a chunk from an older deploy, is retried on the next render or emit.
- A component that rendered before its code arrived keeps its state when the code loads.
- Helpers: `isLazyComponent(c)`, `loadComponent(c)` (await the real component), `loadedComponent(c)` (the real
  component if already loaded).

## Check the result

- `pnpm build` the module: dynamically imported pages, components and listeners become separate chunk files
  next to the client entry, and the entry no longer contains their code (search it for a page component's
  name).
- In the running app (`dashnex dev`), open DevTools → Network → JS: a page's chunk loads when you first open
  the page, not on the dashboard; an admin-only page's chunk never loads for a member.

## Checklist

- [ ] Every page is `lazyComponent(() => import(...))`; `src/pages/index.tsx` imports no components.
- [ ] Listeners of page-specific events use `lazyListener`; listeners of every-page events stay eager.
- [ ] Eager listeners push `lazyComponent`s, not statically imported components.
- [ ] Components exported for other modules are `lazyComponent`s.
- [ ] No `@dashnex/core` / `@dashnex/auth` server-entry imports in browser code; no server-only exports in `src/client.ts`.
- [ ] `"@dashnex/core": ">=1.21.0"` in `peerDependencies`.
