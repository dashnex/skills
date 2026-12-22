# Menu

Read before you add, change, translate or badge a menu item. Menu items come from client
`system.menu_get` listeners; `@dashnex/system`'s `AuthenticatedLayout` renders them.

## Contents

- [Add an item](#add-an-item)
- [MenuGetContext](#menugetcontext)
- [Item fields](#item-fields)
- [Positions](#positions)
- [Order, priority and dividers](#order-priority-and-dividers)
- [Sub-items](#sub-items)
- [Visibility and roles](#visibility-and-roles)
- [Click handlers and new tabs](#click-handlers-and-new-tabs)
- [Labels and translations](#labels-and-translations)
- [Counters (badges)](#counters-badges)
- [Refreshing the menu](#refreshing-the-menu)
- [Checklist](#checklist)

## Add an item

```tsx
// src/listeners/system.menu-get.tsx
import type { MenuGetContext } from '@dashnex/system/client'
import { hasRole } from '@dashnex/auth/client'
import { getTranslations } from '@dashnex/core/client'
import { BriefcaseIcon, ListIcon, SettingsIcon, TagsIcon } from '@dashnex/ui/client'

export async function onMenuGet(context: MenuGetContext): Promise<void> {
  if (!hasRole(context.user, 'admin')) return

  const t = await getTranslations('@acme/crm')     // await it here: loads the labels

  context.items.push({
    get name() { return t('nav.deals') },           // getter: re-resolves after a language switch
    position: 'sidebar',
    path: '/admin/acme/crm/deals',
    priority: 60,
    roles: ['admin'],
    icon: BriefcaseIcon,
    items: [
      // The list needs its own sub-item, so that /admin/acme/crm/deals/42 also highlights "Deals"
      { get name() { return t('nav.allDeals') }, path: '/admin/acme/crm/deals', roles: ['admin'], icon: ListIcon },
      { get name() { return t('nav.stages') }, path: '/admin/acme/crm/stages', roles: ['admin'], icon: TagsIcon },
      { get name() { return t('nav.settings') }, path: '/admin/acme/crm/settings', roles: ['admin'], icon: SettingsIcon },
    ],
  })
}
```

```ts
// src/client.ts
listeners: [{ event: 'system.menu_get', handler: onMenuGet }]
```

- Register on the **client** config. A server listener for `system.menu_get` never runs.
- **Don't use `ModuleConfig.menu`.** The static `menu` array is still in the types, but its aggregation is disabled in `@dashnex/core` and `AuthenticatedLayout` never reads it, so those items never appear. (Older docs describe it as the main way.)
- One listener per module; push all of the module's items from it.

## MenuGetContext

From `@dashnex/system/client`:

```ts
interface MenuGetContext {
  user: any                                    // the signed-in user ({ id, username, roles, contact, … })
  fetch: (url: string, options?: RequestInit) => Promise<Response>   // the plain browser fetch: NOT signed in
  items: AuthMenuItem[]                        // push into this; don't replace or reorder it
}
```

**Don't use `context.fetch` for your API:** it sends no session, so a route with `roles` answers 401. Call your client services, which use `getGlobalAuthFetch()` ([ui.md](ui.md#data-fetching)).

The event is emitted only when a user is signed in, on first load, when the user changes, after a language switch (`auth.locale_changed`) and on `getMenu().refresh()`.

## Item fields

`AuthMenuItem` (`MenuItem` + `roles`, from `@dashnex/types`):

| Field | Type | Meaning |
|---|---|---|
| `name` | `string` | Label. **Required.** Make it a getter over a translator. |
| `path` | `string?` | Where a click navigates (in-app, no reload); another site needs `openInNewTab`. Also the item's identity for de-duplication and counters, so always set one. |
| `position` | `'sidebar' \| 'dropdown'` | Where it renders (see [Positions](#positions)). Required on top-level items. |
| `priority` | `number?` | Higher first; default `0`. |
| `icon` | component | An icon component, e.g. from `@dashnex/ui/client` (`BriefcaseIcon`). Pass the component, not an element. |
| `roles` | `string[]?` | Shown only when `hasRole(user, roles)` (inheritance applies). |
| `items` | `AuthMenuItem[]?` | Sidebar sub-items (one level). |
| `onClick` | `(item) => Promise<void>` | Runs before navigation, and must resolve to `true` for navigation to happen; see [Click handlers](#click-handlers-and-new-tabs). |
| `openInNewTab` | `boolean?` | Open `path` with `window.open(path, '_blank')`. |
| `id` | `string?` | DOM id. Auto-derived from the translated `name` as `menu-<slug>`, so it differs per language; set it (`acme-crm-menu-deals`) for a stable anchor (tours, tests). Since `@dashnex/types` 1.4.5. |
| `count` | `number?` | Initial badge value. Since `@dashnex/types` 1.4.4. |
| `counterVariant` | `string?` | `@dashnex/ui` `Badge` variant for the badge (`'zinc'` default; `'red'`, `'blue'`, `'green'`, `'amber'`, …). |

## Positions

| Position | Where | Levels |
|---|---|---|
| `sidebar` | Left navigation (desktop) / drawer (mobile) | 2: items + `items` |
| `dropdown` | User menu: sidebar footer (desktop) and avatar menu in the top bar (mobile) | 1 (`items` ignored) |

Anything else (including `navbar` from older docs) is not rendered. Use `sidebar` for module sections and `dropdown` for personal/account actions.

## Order, priority and dividers

- All items from all listeners are merged, de-duplicated by `path` (or `name` when there is no `path`) — the **first** item with a key wins — and sorted by `priority`, highest first. Listener order follows listener `priority` (higher first).
- Built-in values to place yourself against: sidebar *Home* `100` (`/dashboard`); dropdown *My Account* `-90`, *Settings* `-99`. First-party modules use `1`–`99` in the sidebar (e.g. Contacts `97`).
- In the dropdown, a divider is drawn between items whose `priority` differs. Give related dropdown items the same priority.
- Listeners run one after another, and items show as each one finishes. **A slow `await` in yours delays the items of every module after it**, on every page load, and on a rebuild the whole new menu. Push your items first; load counts without waiting ([Counters](#counters-badges)).

## Sub-items

- Only `sidebar` items render `items`. Sub-items need no `position`.
- A group's sub-items are visible while the group is active (current path is the parent's path or one of the sub-items' paths) or the user expanded it. A parent **without** `path` only toggles its sub-items; a parent **with** `path` navigates and expands.
- **What gets highlighted:** the first sub-item in a group whose `path` equals the current address or is its beginning (`/deals` also covers `/deals/42`). A top-level item matches only its exact address. When nothing matches, the first menu item (*Home*) is highlighted. So:
  - give the list page its own sub-item with the parent's path, or its detail and edit pages highlight *Home*;
  - when one sub-item's path is the beginning of another's (`/deals` and `/deals/stages`), put the longer one first.
- Groups are told apart by their label: two groups with the same `name` expand and highlight together, so name yours after your module.
- Sub-items are filtered by their own `roles`.

## Visibility and roles

- `roles` hides the item at render time. Also check roles **in the listener** and return early, so you don't fetch data or build items for users who can't see them.
- Item roles should match the roles of the page it opens ([pages.md](pages.md#access-by-role)); hiding an item is not access control.
- Conditional items (feature enabled, entitlement present) are decided in the listener: `await` a client service that caches its answer, then push or skip. Catch its errors: when a listener throws before `push`, its items are missing.

## Click handlers and new tabs

```ts
import type { AuthMenuItem } from '@dashnex/types'

// true: continue to `path`; false: stay on the page
const confirmLeave = async (): Promise<boolean> => !(await hasUnsavedImport())

context.items.push({
  get name() { return t('menu.exportDeals') },
  position: 'dropdown',
  path: '/admin/acme/crm/export',
  onClick: confirmLeave as unknown as AuthMenuItem['onClick'],   // the type says Promise<void>
})
```

Navigation continues only if `onClick` resolves to a **truthy** value. Returning nothing cancels it, although the type is `Promise<void>`; hence the cast. Use `onClick` without `path` for pure actions (open a dialog via an event, sign out of a service); it needs no cast. `openInNewTab: true` opens `path` in a new tab (external docs, public pages).

## Labels and translations

- Translate with the client `getTranslations` from `@dashnex/core/client`, awaited **inside** the handler, which makes sure the labels are loaded. Expose `name` as a getter, and don't copy items with `{ ...item }`: that turns the getter into fixed text.
- Put labels under `nav.*` (sidebar) or `menu.*` (dropdown) in `src/locales/en.json`: only those subtrees (plus `meta.*`) of other modules' catalogs are loaded on every page; other keys render as key paths on pages that aren't yours. See [localization.md](localization.md#key-conventions).
- The menu rebuilds after a language switch automatically; nothing else to do.

## Counters (badges)

Counters live in a global store in `@dashnex/system`, keyed by the item's `path` (or `name` without a path). A value `<= 0` hides the badge; values over 99 show `99+`; a collapsed group shows its own count plus its visible sub-items' counts. If a sub-item has the parent's `path`, both share one counter and the collapsed group counts it twice: in a group with a badge, leave the parent without a `path`.

```tsx
import type { MenuGetContext } from '@dashnex/system/client'
import { hasRole } from '@dashnex/auth/client'
import { getTranslations } from '@dashnex/core/client'
import { getMenu } from '@dashnex/system/client'
import { countOpenDeals } from '../services/client/deals.js'

export async function onMenuGet(context: MenuGetContext): Promise<void> {
  if (!hasRole(context.user, 'admin')) return

  const t = await getTranslations('@acme/crm')
  context.items.push({
    get name() { return t('nav.deals') },
    path: '/admin/acme/crm/deals',
    position: 'sidebar',
    roles: ['admin'],
  })

  // Don't hold the menu for the count: fill the badge when it arrives.
  void (async () => {
    try {
      getMenu().counters.set('/admin/acme/crm/deals', await countOpenDeals())
    } catch (error) {
      console.error('Counting open deals failed', error)   // the badge stays hidden
    }
  })()
}
```

| API (`@dashnex/system/client`) | |
|---|---|
| `getMenu().counters.set(key, n)` / `.get(key)` / `.increment(key, delta = 1)` | From listeners, services, realtime handlers. |
| `const { counters } = useMenu()` | Same API in React; the component re-renders on changes. |
| `count` / `counterVariant` on the item | Initial value, applied each time the menu is built. |

- Import `getMenu` from **`@dashnex/system/client`**. `@dashnex/core/client` also exports a `getMenu` — a different, legacy function (returns static `MenuItem[]`) without counters.
- Clearing the badge when the user has "seen" the items is your job (e.g. `counters.set(key, 0)` on page mount).
- Live updates: increment from a realtime listener ([realtime.md](realtime.md)).

## Refreshing the menu

Since `@dashnex/system` 1.15.0: call `getMenu().refresh()` (or `useMenu().refresh()`) after something your listener depends on changes (settings saved, feature switched on). It re-runs every `system.menu_get` listener and swaps the rebuilt menu in without a reload; counters are kept (items' `count` is applied again).

```ts
import { getMenu } from '@dashnex/system/client'

await saveCrmSettings(values)
getMenu().refresh()
```

## Checklist

- [ ] Items are pushed from a client `system.menu_get` listener, not `ModuleConfig.menu`
- [ ] `position` is `sidebar` or `dropdown`; paths are under your namespace and match registered pages
- [ ] Roles checked in the listener and set on the item, same as the target page
- [ ] `name` is a getter over `getTranslations` awaited inside the handler; keys under `nav.*` / `menu.*`
- [ ] Icons from `@dashnex/ui/client`, passed as components
- [ ] `onClick` returns `true` when navigation should continue
- [ ] Every page of a group is covered by a sub-item path; longer paths come first
- [ ] No `context.fetch` for protected routes
- [ ] Slow counts load without blocking; `getMenu` imported from `@dashnex/system/client`
- [ ] `peerDependencies` cover `@dashnex/system` ≥ 1.15.0 if you call `refresh()`
