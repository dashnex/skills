# Pages

Read before you add or change a page a module (or the app) shows in the browser: registration, paths,
page props, layouts, access by role, titles, page events, SEO metadata, settings and account tabs.

## Contents

- [How a page is rendered](#how-a-page-is-rendered)
- [Registering pages](#registering-pages)
- [Loading page code on demand](#loading-page-code-on-demand)
- [Paths and matching](#paths-and-matching)
- [The page component](#the-page-component)
- [Layouts](#layouts)
- [Access by role](#access-by-role)
- [Titles and translations](#titles-and-translations)
- [Navigation](#navigation)
- [Page events](#page-events)
- [Server-rendered pages](#server-rendered-pages)
- [SEO metadata and sitemap](#seo-metadata-and-sitemap)
- [Admin settings and account tabs](#admin-settings-and-account-tabs)
- [App pages](#app-pages)
- [Checklist](#checklist)

## How a page is rendered

Module pages are resolved and rendered **in the browser**. The app's catch-all `src/app/[...path]/page.tsx` renders `AuthPage` from `@dashnex/system`, which on every navigation:

1. waits for the auth state (`useAuth()`), emits `system.layouts_get` to collect layouts;
2. emits `system.before_page_load` (a listener may set `context.page` itself, e.g. DB-backed pages);
3. otherwise matches `window.location.pathname` against registered pages (`router.loadPage`);
4. emits `system.after_page_load` (a listener may unset `context.page` → 404);
5. loads the owning module's translation catalog, picks the layout, wraps the component in `RoleGuard` when the page has `roles`, and renders it.

No match → the app's own `src/app/` pages get a real document load; if nothing serves the path, the 404 page.

Pages with `ssr: true` render on the server instead (see [Server-rendered pages](#server-rendered-pages)). A path that no module page, app page, `core.page_resolve` listener or `src/app/` route claims answers a real HTTP 404 from the server (since `@dashnex/core` 1.20.0). Exception (since `@dashnex/core` 1.21.1): while any installed module declares pages only inline in its `client.ts` (no `src/pages/index` file), the server cannot list all paths, so unknown paths render in the browser instead of getting a server 404. Declare pages in `src/pages/index.tsx` and import them into `client.ts` to keep real 404s.

## Registering pages

Export an `AuthPage[]` from `src/pages/index.tsx` and put it on the **client** `ModuleConfig`:

```tsx
// src/pages/index.tsx
import type { AuthPage } from '@dashnex/types'
import { getTranslations } from '@dashnex/core/client'
import DealsPage from './DealsPage.js'
import DealEditPage from './DealEditPage.js'
import DealViewPage from './DealViewPage.js'
import PipelineEmbedPage from './PipelineEmbedPage.js'

const t = getTranslations('@acme/crm')     // client-only file: module-scope translator is fine

export const pages: AuthPage[] = [
  {
    path: '/admin/acme/crm/deals',
    get title() { return t('meta.deals.title') },
    get description() { return t('meta.deals.description') },
    roles: ['acme_crm:read'],
    component: DealsPage,
  },
  {
    path: '/admin/acme/crm/deals/:id/edit',       // more specific before /:id
    get title() { return t('meta.dealEdit.title') },
    roles: ['acme_crm:write'],
    component: DealEditPage,
  },
  {
    path: '/admin/acme/crm/deals/:id',
    get title() { return t('meta.deal.title') },
    roles: ['acme_crm:read'],
    component: DealViewPage,
  },
  {
    path: '/acme/crm/pipeline/[token]',            // public page, no app chrome
    get title() { return t('meta.pipeline.title') },
    layout: 'Full Width Layout',
    component: PipelineEmbedPage,
  },
]
```

`AuthPage` fields (`Page` + `roles`, from `@dashnex/types`):

| Field | Type | Meaning |
|---|---|---|
| `path` | `string` | Browser path pattern. Must be a **string literal**: the build reads page paths from this file with a regex to tell the server which module owns a path. |
| `title` | `string` | Document title (`<title>`), set on the client. Use a getter over a translator. |
| `description` | `string?` | `<meta name="description">`, set on the client. |
| `component` | `React.ComponentType<any>` | The page; must be `'use client'`. Rendered with `params`, `searchParams` and `props`. Any React component, including one from [`lazyComponent()`](#loading-page-code-on-demand) (accepted by the type since `@dashnex/types` 1.10.1). |
| `roles` | `string[]?` | Who may see it; others get `AccessDenied`. UI only — see [Access by role](#access-by-role). |
| `layout` | `string \| Component \| null \| undefined` | See [Layouts](#layouts). Omitted = `AuthenticatedLayout` (sign-in required). |
| `metadata` | `Metadata \| (props, parent) => Promise<Metadata>` | Server-rendered metadata; read only when the page is also registered on the server. See [SEO](#seo-metadata-and-sitemap). |
| `ssr` | `boolean?` | Render the page on the server for every visitor. Only for pages whose first render needs no viewer and shows real content. Since `@dashnex/types` 1.10.0. |
| `props` | `Record<string, unknown>?` | Serializable data spread into `component`. Filled by the `core.page_resolve` event (server) or by page listeners (browser). Since `@dashnex/types` 1.10.0. |

## Loading page code on demand

Since `@dashnex/core` 1.21.0 (declare it in `peerDependencies`). Every page imported directly into `src/pages/index.tsx` ships in the client bundle every visitor downloads. Wrap the import in `lazyComponent` from `@dashnex/core/client` so the page's code (and everything it imports) is fetched the first time the page renders:

```tsx
// src/pages/index.tsx
import type { AuthPage } from '@dashnex/types'
import { getTranslations, lazyComponent } from '@dashnex/core/client'

const t = getTranslations('@acme/crm')

export const pages: AuthPage[] = [
  {
    path: '/admin/acme/crm/deals',
    get title() { return t('meta.deals.title') },
    roles: ['acme_crm:read'],
    component: lazyComponent(() => import('./DealsPage.js')),                        // default export
  },
  {
    path: '/admin/acme/crm/deals/:id',
    get title() { return t('meta.deal.title') },
    roles: ['acme_crm:read'],
    component: lazyComponent(() => import('./DealViewPage.js').then((m) => m.DealViewPage)), // named export
  },
]
```

- `lazyComponent(loader, { fallback? })` returns a component with `preload(): Promise<Component>` (fetches once) and `loaded` (the real component once fetched). The loader resolves to a module with a `default` export or to the component itself. `fallback` is shown while the code loads (default: nothing).
- A page with `roles` is wrapped in `RoleGuard`, so a viewer without the role never renders it and never downloads its code.
- Since `@dashnex/system` 1.20.0, `AuthPage` fetches a lazy page's code (and the owning module's translations) before showing it, so navigation shows no blank frame — only for viewers who pass the page's `roles`.
- A failed fetch (e.g. a chunk from an older deploy) is retried on the next render.
- Use it for UI that listeners inject too (settings blocks, account tabs, contact tabs): `component: lazyComponent(() => import('../components/Billing.js').then((m) => m.Billing))`.
- Server-rendered pages (`ssr: true` or claimed in `core.page_resolve`) may be lazy: `resolvePage` loads the code before rendering and returns the real component; if loading fails it logs the error and returns `render: 'browser'`.
- Helpers: `isLazyComponent(c)`, `loadComponent(c)` (awaits the real component; returns a plain component as is), `loadedComponent(c)` (the real component if already loaded, else `undefined`).
- Keep the page list file itself small: import only `lazyComponent`, translators and types there.
- Making a whole module lazy (pages, listeners, injected and exported components): [lazy-modules.md](lazy-modules.md).

## Paths and matching

- Admin pages: `/admin/<namespace>/…` (`@acme/crm` → `/admin/acme/…`; `@dashnex/<address>` → `/admin/<address>/…`). Marketplace review rejects pages outside the namespace. Member and public pages: still start with your namespace segment (`/acme/…`). Never `/api/…`.
- Params: `:id` or `[id]`; embedded `[id].pdf`, `pre-[id]`. A trailing `[...rest]` matches deeper paths but its value is **not** passed in `params` (read `usePathname()` instead).
- Pages match **in registration order, first match wins** — and a trailing param also matches longer paths (`/deals/:id` matches `/deals/42/edit`, with `id = '42'`). List specific paths before parameterized ones.
- Modules register in alphabetical order, then the app; when two register the identical path, the later registration replaces the earlier page. Don't reuse another module's paths.
- A registered API route with the same path wins over the page (routes are checked first on the server).

## The page component

```tsx
// src/pages/DealViewPage.tsx
'use client'

import { use, useEffect, useState } from 'react'
import { useTranslations } from '@dashnex/core/client'
import { Heading, Loading } from '@dashnex/ui/client'
import { getDeal, type Deal } from '../services/client/deals.js'

export default function DealViewPage({ params }: { params: Promise<{ id: string }> }) {
  const t = useTranslations('@acme/crm')
  const { id } = use(params)
  const [deal, setDeal] = useState<Deal | null>(null)

  useEffect(() => {
    const load = async () => {
      setDeal(await getDeal(id))
    }
    load()
  }, [id])

  if (!deal) return <Loading />

  return <Heading>{t('deal.heading', { name: deal.name })}</Heading>
}
```

- Props: `params: Promise<Record<string, string>>` (path params) and `searchParams: Promise<Record<string, string | string[] | undefined>>`. Unwrap with React's `use()`. Param values are not URL-decoded.
- The component renders only in the browser (no SSR of module page content): fetch data in effects through client services ([ui.md](ui.md#data-fetching)), never import server code.
- Don't export Next-style `metadata`/`generateMetadata` from page components.
- UI rules (components, forms, feedback): [ui.md](ui.md).

## Layouts

| `layout` value | Result |
|---|---|
| omitted | `AuthenticatedLayout`: sidebar + user menu; **redirects signed-out visitors to `/login`** |
| `'Authenticated Layout'`, `'Container Layout'`, `'Full Width Layout'` | the layout registered under that name |
| a component (`FullWidthLayout`, `ContainerLayout` from `@dashnex/system/client`, or your own) | used directly |
| `null` | no wrapper |

- Public pages (forms, landing pages, embeds) must set a layout other than the default, or visitors are sent to sign in.
- `ContainerLayout`: centered container with padding, no auth. `FullWidthLayout`: bare full-width wrapper, no auth.
- Add a named layout with a client `system.layouts_get` listener: `context.layouts.push({ name: 'Acme Kiosk', component: KioskLayout })`. A string that matches no registered layout renders without one. For a page with `ssr: true` the layout must also be registered by a **server** `system.layouts_get` listener, otherwise the page renders in the browser.

## Access by role

- `roles` on a page wraps it in `RoleGuard` (`@dashnex/auth/client`); users without a matching role (inheritance applies) see `AccessDenied`. With the default layout, signed-out visitors are redirected to `/login` first.
- This only hides UI. **Data is protected by the API routes' `roles`/guards** — every route the page calls needs its own check ([routes.md](routes.md#roles-and-guards)).
- Inside a page, show or hide parts with `hasRole(user, 'acme_crm:write')` (`useAuth()` and `hasRole` from `@dashnex/auth/client`) or `<RoleGuard roles="acme_crm:write">`.
- Pages and their menu items should require the same roles ([menu.md](menu.md)).

## Titles and translations

- `title`/`description` are getters over the client `getTranslations` so they follow a live language switch; keys live under `meta.*` (shipped on every page, so other modules' tabs and menus can show them). See [localization.md](localization.md#menu-labels-and-page-titles).
- Module scope `const t = getTranslations(ns)` is fine in `src/pages/index.tsx` **only when the server never imports it**. If `server.ts` also registers `pages` (see SEO below), create the translator lazily:

  ```ts
  let _t: ((key: string) => string) | null = null
  const t = (key: string) => (_t ??= getTranslations('@acme/crm'))(key)
  ```

## Navigation

- Links: `Link` from `@dashnex/ui/client` (`<Link href="/admin/acme/crm/deals/42">`) — same-origin clicks re-route in place without a reload.
- In code: `useRouter()` from `vinext/shims/navigation` (`router.push(path)`), or `window.history.pushState({}, '', path)` (what the menu does). Current path: `usePathname()` from `vinext/shims/navigation`.
- Full reload only when required (e.g. after sign-out): `window.location.assign(path)`.

## Page events

Client events emitted by `AuthPage` (register listeners in `client.ts`). Context (`AuthPageContext`): `{ user, pathname, searchParams, page?, params?, module? }`.

| Event | Use |
|---|---|
| `system.layouts_get` | `{ layouts: LayoutConfig[] }` — register named layouts. |
| `system.before_page_load` | Resolve a page the router doesn't know (DB-backed content): set `context.page` (an `AuthPage`), `context.params` (a Promise) and `context.module` (your module key, so your catalog loads first). |
| `system.after_page_load` | Adjust the resolved page; unset `context.page` to answer 404 (e.g. a feature switched off). |

Keep these listeners fast and in memory; they run on every navigation. `core.before_page_load`/`core.after_page_load` belong to core's bare `Page` component, which the app shell doesn't use.

## Server-rendered pages

Since `@dashnex/core` 1.20.0 (declare it in `peerDependencies`) and `@dashnex/types` 1.10.0. Set `ssr: true` on a page to send its HTML in the first response (public or SEO pages whose first render needs no viewer or browser API). Pages without it render in the browser as described above.

**Module: the `./pages` entry.** A module whose pages render on the server exports them from a server-safe `./pages` entry in `package.json`; `dashnex build` imports it into the generated `src/dashnex/pages.ts` and registers it on the server router (modules in order, the app last):

```json
{ "exports": { "./pages": { "types": "./dist/pages/index.d.ts", "default": "./dist/pages/index.js" } } }
```

```ts
// src/pages/index.ts
import { getTranslations } from '@dashnex/core/client'
import type { Page } from '@dashnex/types'
import { ProductsPage } from './ProductsPage.js'

const t = getTranslations('products')   // non-hook translator, safe on the server

export const pages: Page[] = [
  { path: '/shop', component: ProductsPage, get title() { return t('title') }, ssr: true },
]
```

- The entry is evaluated on the server: no React hooks, no inline components (import them from their own files), no browser globals at module scope.
- Read translations only in getters (`get title() { return t('title') }`); an eager `title: t('title')` freezes the first locale.
- A module without a `./pages` entry is unchanged: its pages render in the browser only.

**App: `src/client.ts`.** The app's own pages are read from `pages: [...]` in `src/client.ts`; the server loads that file on its first page lookup. It must not start with `'use client'` (the build warns and the pages stay browser-only) and must stay a plain config object with no top-level side effects. Do not keep page configs in `src/pages/`: vinext builds a Pages Router from that folder.

**`resolvePage` and `core.page_resolve`.** `resolvePage(path)` from `@dashnex/core` (server) matches the path and emits `core.page_resolve`; it returns `PageResolution` = `{ render, path, page, params, module, props, metadata }`.

| `render` | Meaning |
|---|---|
| `'server'` | Render on the server (`ssr: true`, or a listener claimed the path). Needs `page.component`. |
| `'browser'` | Registered page without `ssr`, a deferral, or a failed lookup (errors are logged). |
| `null` | No page owns the path: real 404. |

`PageResolveContext` fields: `path`, `locale`, `headers`, `render`, `page`, `params`, `module`, `props`, `metadata`. A listener may:

- claim an unknown path: set `render = 'server'`, `page`, `module`, `props` (e.g. a content page stored in the database);
- enrich a registered page: set `props` (merged over `page.props`), `metadata`, `module`; `page` is a per-request copy;
- withdraw the page: `render = null`; defer it: `render = 'browser'`.

The event runs for every page request: return early for paths you do not own, answer from memory where possible, keep `props` JSON-safe. Translate with the server `getTranslations` from `@dashnex/core`.

```ts
import { getTranslations, type PageResolveContext } from '@dashnex/core'

{ event: 'core.page_resolve', handler: async (ctx: PageResolveContext) => {
  if (!ctx.path.startsWith('/p/')) return
  const page = await loadPublishedPage(ctx.path)
  if (!page) return
  const t = await getTranslations('portal')
  const { PortalPage } = await import('./components/PortalPage.js')
  ctx.render = 'server'
  ctx.module = 'portal'
  ctx.page = { path: ctx.path, title: t('page.title'), component: PortalPage }
  ctx.props = { page }
  ctx.metadata = { title: page.title }
} }
```

**The server `AuthPage` (since `@dashnex/system` 1.19.0, application template 1.1.3).** The app's root `src/app/page.tsx` and catch-all `src/app/[...path]/page.tsx` re-export the server component and metadata from `@dashnex/system`; declare `@dashnex/system` `^1.19.0` and follow the template's MIGRATE.md steps from 1.1.2 to 1.1.3:

```tsx
// src/app/page.tsx and src/app/[...path]/page.tsx
export { AuthPage as default, generateMetadata } from '@dashnex/system'
```

It calls `resolvePage(path)` and renders by `render`: `null` → `notFound()` (HTTP 404); `'browser'` → the client `AuthPage` as before; `'server'` → the client `AuthPage` seeded with the resolved page (`initialPage`), so the HTML contains the page and its layout and the browser hydrates it. `page.props` are spread into the component. Any failure falls back to the browser-rendered `AuthPage`.

The system `core.page_resolve` listener (priority `-1000`, runs last) turns `'server'` into `'browser'` when the page has `roles`, has no `layout` (the default `Authenticated Layout`) or a layout with `requiresUser: true`, or names a layout not registered on the server. `layout: null` and a component layout stay server-rendered. A named layout must be registered by a `system.layouts_get` listener in the module's **server** entry (`server.ts`) as well as the client one. `LayoutConfig` is `{ name, component, requiresUser? }`. `@dashnex/system/pages` exports the system pages (`pages: AuthPage[]`) without loading `client.ts`.

## SEO metadata and sitemap

Module page content is rendered on the client, so crawlers see only what the server puts in `<head>`. For public pages that need real titles, descriptions or Open Graph tags in the HTML:

- Answer `system.metadata_load` with a **server** listener: context `{ path, metadata? }` (`MetadataLoadContext` from `@dashnex/system`). Set `context.metadata` (Next `Metadata` shape) when `path` is yours and it is still empty. It is emitted only for paths not registered as pages on the server.
- Or also put `pages` on the **server** `ModuleConfig` (as `@dashnex/oauth2-server` does); then the page's `metadata` (object or async function) and `title`/`description` are used server-side. Page config must then be safe to import on the server (lazy translator, no browser APIs at module scope).
- App icons: the app's `src/app/icon.ts` re-exports `icon` / `iconSize` / `iconContentType` from `@dashnex/system` (the uploaded App Icon, or the logo, drawn at 32×32). Since `@dashnex/system` 1.21.0 the server entry also exports `appleIcon` / `appleIconSize` / `appleIconContentType`, the same picture at 180×180 for the home-screen icon: `src/app/apple-icon.ts` is `export const dynamic = 'force-dynamic'` plus `export { appleIconContentType as contentType, appleIcon as default, appleIconSize as size } from '@dashnex/system'`. Since `@dashnex/system` 1.21.1 the server never decodes or redraws an upload (a large image runs the worker out of memory): when an admin uploads an icon in Settings → Branding, or opens Settings with an older upload, their browser makes 32×32, 180×180 and 512×512 PNG copies (`/uploads/app-icon-<size>.png`) and records them in the `appIconSizes` option, and the icon routes serve those copies. Until the copies exist, or when the icon was changed another way (External API, MCP), the upload is served as is; do not resize icons on the server in your own routes either. The icons and the Open Graph / Twitter images are sent with `Cache-Control: public, max-age=3600, stale-while-revalidate=86400`, so a new upload shows within the hour.
- Sitemap (since `@dashnex/types` 1.9.0 / `@dashnex/system` 1.18.0): list fixed public pages in the server config `sitemap: [{ url: '/acme/crm/pricing', lastModified: '2026-12-01' }]` (set `lastModified` only to a real content-change date); add database-backed pages from a server `system.sitemap_get` listener (`{ baseUrl, entries }`, push entries).

## Admin settings and account tabs

`@dashnex/system` owns `/admin/settings` (admins only since `@dashnex/system` 1.20.0) and `/account` (any signed-in user). Contribute blocks from **client** listeners instead of new pages when the content is a setting or a profile section. Both events fire only on these pages, so register the listeners with `lazyListener` (see [events.md](events.md)):

```tsx
// src/listeners/system.admin-settings-get.tsx
import type { AdminSettingsGetContext } from '@dashnex/system/client'
import { CrmSettings } from '../components/CrmSettings.js'

export function onAdminSettingsGet(context: AdminSettingsGetContext) {
  context.tabs['CRM'] ??= []
  context.tabs['CRM'].push(<CrmSettings key="acme-crm-settings" />)   // key → stable DOM id
}
```

- `system.admin_settings_get`: `{ blocks, tabs }` — `blocks` go to the General tab, `tabs[name]` to a named tab.
- `system.user_account_get`: `{ user, blocks, tabs }` — same for the member's account page.
- Give every block a `key`; the component checks roles itself and saves through your API.

## App pages

- An app adds pages the same way in its own `src/client.ts` (`pages: [...]`), translated under namespace `app`; the server reads the same list (see [Server-rendered pages](#server-rendered-pages)).
- Files under `src/app/` are vinext app-router pages; they are not resolved by `AuthPage`, so wrap them in a layout component yourself (`import { ContainerLayout } from '@dashnex/system/client'`). Prefer module-style pages unless you need server rendering.

## Checklist

- [ ] Paths are literals under `/admin/<namespace>/…` (admin) or `/<namespace>/…`; specific before parameterized
- [ ] Components are `'use client'`, unwrap `params` with `use()`, fetch through client services
- [ ] Page components are imported through `lazyComponent(() => import(...))`, not directly
- [ ] Public pages set a non-authenticated layout; admin pages set `roles`
- [ ] Every API route the page calls has its own `roles`/guards
- [ ] `title`/`description` are getters over translations under `meta.*`
- [ ] Public pages that need SEO provide server metadata and sitemap entries
