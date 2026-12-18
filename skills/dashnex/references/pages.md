# Pages

Read before you add or change a page a module (or the app) shows in the browser: registration, paths,
page props, layouts, access by role, titles, page events, SEO metadata, settings and account tabs.

## Contents

- [How a page is rendered](#how-a-page-is-rendered)
- [Registering pages](#registering-pages)
- [Paths and matching](#paths-and-matching)
- [The page component](#the-page-component)
- [Layouts](#layouts)
- [Access by role](#access-by-role)
- [Titles and translations](#titles-and-translations)
- [Navigation](#navigation)
- [Page events](#page-events)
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
| `component` | `({ params, searchParams }) => ReactElement` | The page; must be `'use client'`. |
| `roles` | `string[]?` | Who may see it; others get `AccessDenied`. UI only — see [Access by role](#access-by-role). |
| `layout` | `string \| Component \| null \| undefined` | See [Layouts](#layouts). Omitted = `AuthenticatedLayout` (sign-in required). |
| `metadata` | `Metadata \| (props, parent) => Promise<Metadata>` | Server-rendered metadata; read only when the page is also registered on the server. See [SEO](#seo-metadata-and-sitemap). |
| `ssr` | `boolean?` | Render the page on the server for every visitor. Only for pages whose first render needs no viewer and shows real content. Since `@dashnex/types` 1.10.0. |
| `props` | `Record<string, unknown>?` | Serializable data spread into `component`. Filled by the `core.page_resolve` event (server) or by page listeners (browser). Since `@dashnex/types` 1.10.0. |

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
- Add a named layout with a client `system.layouts_get` listener: `context.layouts.push({ name: 'Acme Kiosk', component: KioskLayout })`. A string that matches no registered layout renders without one.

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

## SEO metadata and sitemap

Module page content is rendered on the client, so crawlers see only what the server puts in `<head>`. For public pages that need real titles, descriptions or Open Graph tags in the HTML:

- Answer `system.metadata_load` with a **server** listener: context `{ path, metadata? }` (`MetadataLoadContext` from `@dashnex/system`). Set `context.metadata` (Next `Metadata` shape) when `path` is yours and it is still empty. It is emitted only for paths not registered as pages on the server.
- Or also put `pages` on the **server** `ModuleConfig` (as `@dashnex/oauth2-server` does); then the page's `metadata` (object or async function) and `title`/`description` are used server-side. Page config must then be safe to import on the server (lazy translator, no browser APIs at module scope).
- Sitemap (since `@dashnex/types` 1.9.0 / `@dashnex/system` 1.18.0): list fixed public pages in the server config `sitemap: [{ url: '/acme/crm/pricing', lastModified: '2026-12-01' }]` (set `lastModified` only to a real content-change date); add database-backed pages from a server `system.sitemap_get` listener (`{ baseUrl, entries }`, push entries).

## Admin settings and account tabs

`@dashnex/system` owns `/admin/settings` and `/account`. Contribute blocks from **client** listeners instead of new pages when the content is a setting or a profile section:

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

- An app adds pages the same way in its own `src/client.ts` (`pages: [...]`, `src/pages/index.tsx`), translated under namespace `app`.
- Files under `src/app/` are vinext app-router pages; they are not resolved by `AuthPage`, so wrap them in a layout component yourself (`import { ContainerLayout } from '@dashnex/system/client'`). Prefer module-style pages unless you need server rendering.

## Checklist

- [ ] Paths are literals under `/admin/<namespace>/…` (admin) or `/<namespace>/…`; specific before parameterized
- [ ] Components are `'use client'`, unwrap `params` with `use()`, fetch through client services
- [ ] Public pages set a non-authenticated layout; admin pages set `roles`
- [ ] Every API route the page calls has its own `roles`/guards
- [ ] `title`/`description` are getters over translations under `meta.*`
- [ ] Public pages that need SEO provide server metadata and sitemap entries
