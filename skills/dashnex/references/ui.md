# UI

Read before you build or change a page, dialog, form or component: `@dashnex/ui` components and icons,
styling, data fetching from the browser, forms and validation errors, feedback and toasts, and the UI
building blocks other platform modules provide.

## Contents

- [Rules](#rules)
- [@dashnex/ui components](#dashnexui-components)
- [Buttons, badges and icons](#buttons-badges-and-icons)
- [Styling](#styling)
- [Page skeleton](#page-skeleton)
- [Data fetching](#data-fetching)
- [Forms](#forms)
- [Feedback: errors, confirmations, toasts](#feedback-errors-confirmations-toasts)
- [Platform UI building blocks](#platform-ui-building-blocks)
- [Libraries](#libraries)
- [Checklist](#checklist)

## Rules

- Import UI from **`@dashnex/ui/client`** only — it is the package's only export (its README also mentions `@dashnex/ui` and `@dashnex/ui/tailwind`; they are not exported).
- Every component file starts with `'use client'`.
- Style with Tailwind classes and `@dashnex/ui` components; no CSS files, no inline `style` except for computed values.
- Every visible string — including `placeholder`, `title`, `alt`, `aria-label` — goes through `useTranslations` ([localization.md](localization.md)). `dashnex i18n scan --module <pkg>` finds the ones you missed.
- API calls live in client services (`src/services/client/`), never inline `fetch().then()` in components.
- Look at an existing first-party page (`node_modules/@dashnex/contacts/dist/pages/`) and match its structure.

## @dashnex/ui components

shadcn/ui v4 on Radix UI, Tailwind v4, plus DashNex additions. Most used in platform modules: `Button`, `Input`, `Textarea`, `Select*`, `Dialog*`, `Label`, `Badge`, `Checkbox`, `Switch`, `Table*`, `Loading`.

| Group | Components |
|---|---|
| Text and layout | `Heading`, `Subheading`, `Text`, `TextLink`, `Strong`, `Code`, `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardAction`, `CardContent`, `CardFooter`, `Separator` (= `Divider`), `ScrollArea`, `AspectRatio`, `DescriptionList`, `DescriptionTerm`, `DescriptionDetails` |
| Form controls | `Input`, `Textarea`, `NativeSelect`, `Select`, `SelectTrigger`, `SelectValue`, `SelectContent`, `SelectItem`, `SelectGroup`, `SelectLabel`, `Checkbox`, `CheckboxField`, `CheckboxGroup`, `Radio`, `RadioField`, `RadioGroup`, `Switch`, `SwitchField`, `SwitchGroup`, `Slider`, `Combobox`, `AutocompleteInput`, `Calendar`, `InputGroup`, `InputGroupAddon`, `InputGroupInput`, `InputGroupButton` |
| Form structure | `Fieldset`, `Legend`, `FieldGroup`, `Field`, `Label`, `Description`, `ErrorMessage`; react-hook-form wrappers `Form`, `FormField`, `FormItem`, `FormLabel`, `FormControl`, `FormDescription`, `FormMessage` |
| Overlays | `Dialog`, `DialogContent` (`size` `xs`…`5xl`, default `lg`), `DialogHeader`, `DialogTitle`, `DialogDescription`, `DialogBody`, `DialogActions`, `DialogFooter`, `DialogClose`; `AlertDialog*`; `Sheet*`; `Drawer*`; `Popover*`; `HoverCard*`; `Tooltip*`; `DropdownMenu*`; `ContextMenu*`; `Command*` |
| Data display | `Table`, `TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell`, `TableFooter`, `TableCaption`; `Badge`; `Avatar`, `AvatarImage`, `AvatarFallback`; `Pagination*`; `Empty`; `Item`; `Kbd`; `Progress`; `Skeleton`; `Spinner`; `Loading` |
| Navigation | `Link`, `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent`, `Breadcrumb*`, `Accordion*`, `Collapsible*`, `NavigationMenu*`, `Menubar*`, `Toggle`, `ToggleGroup*`, `Carousel*` |
| Feedback | `Alert`, `AlertTitle`, `AlertDescription`, `Toaster`, `toast` |
| Theme | `ThemeProvider` (mounted by the app), `ThemeSwitcher`, `useTheme()` → `{ theme, setTheme, toggleTheme, isDark }` |
| App shell (used by `@dashnex/system`) | `SidebarLayout`, `Sidebar*`, `Navbar*`, `StackedLayout`, `AuthLayout` — don't rebuild the app chrome in a module |

Read `node_modules/@dashnex/ui/README.md` and the component source in `node_modules/@dashnex/ui/dist/components/` for props.

## Buttons, badges and icons

```tsx
<Button>Save</Button>                                  {/* default variant 'dark/zinc' */}
<Button variant="outline">Cancel</Button>
<Button variant="destructive">Delete</Button>
<Button variant="ghost" size="icon" aria-label={t('actions.edit')}><PencilIcon /></Button>
<Button size="sm" disabled={saving}>{saving ? t('actions.saving') : t('actions.save')}</Button>
```

- `variant`: `default`, `secondary`, `outline`, `ghost`, `link`, `destructive`, and colors `dark/zinc`, `dark/white`, `dark`, `light`, `white`, `zinc`, `red`, `orange`, `amber`, `yellow`, `lime`, `green`, `emerald`, `teal`, `sky`, `blue`, `indigo`, `violet`, `purple`, `fuchsia`, `pink`, `rose`, `cyan`. `size`: `default`, `xs`, `sm`, `lg`, `icon`, `icon-xs`, `icon-sm`, `icon-lg`. `asChild` renders the child element.
- `color`, `outline` and `plain` props are deprecated: use `variant`.
- `Badge variant`: the same color names plus `default`, `secondary`, `destructive`, `outline`; default `zinc`.
- Icons: lucide icons re-exported with an `Icon` suffix (`PlusIcon`, `PencilIcon`, `TrashIcon`, `SearchIcon`, `UsersIcon`, `SettingsIcon`, `MailIcon`, `CalendarIcon`, `BriefcaseIcon`, …; full list in `@dashnex/ui`'s `client.d.ts`). Use these; `lucide-react` is a dependency of `@dashnex/ui`, not of the app, so a module importing it directly must declare it itself. Size icons with `className="size-4"`; inside `Button`/menu items they are sized automatically.

## Styling

- Tailwind v4 utility classes. The app's `dashnex.css` adds an `@source` for each module's `src/` (linked) or `dist/` (installed), so classes in your files are generated — write class names as **complete literal strings** (no `` `text-${color}-600` ``).
- Use theme tokens where they exist (`bg-background`, `text-foreground`, `text-muted-foreground`, `border-border`) and always pair raw colors with `dark:` variants (`text-zinc-500 dark:text-zinc-400`).
- Mobile first: the sidebar collapses to a drawer below `lg`; tables need `overflow-x-auto` or a stacked layout on small screens.
- Component CSS imported from TypeScript ends up in the module's `dist/styles.css`, which the app imports automatically; avoid it unless a third-party widget requires it.

## Page skeleton

```tsx
'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from '@dashnex/core/client'
import { Button, Empty, Heading, Loading, PlusIcon, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text } from '@dashnex/ui/client'
import { listDeals, type Deal } from '../services/client/deals.js'

export default function DealsPage() {
  const t = useTranslations('@acme/crm')
  const [deals, setDeals] = useState<Deal[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const load = async () => {
      try {
        setDeals(await listDeals())
      } catch (e) {
        setError(e instanceof Error ? e.message : t('errors.loadFailed'))
      }
    }
    load()
  }, [t])

  if (error) return <Text className="text-red-600 dark:text-red-400">{error}</Text>
  if (!deals) return <Loading />

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <Heading>{t('deals.title')}</Heading>
        <Button><PlusIcon />{t('deals.add')}</Button>
      </div>
      {deals.length === 0 ? (
        <Empty><Text>{t('deals.empty')}</Text></Empty>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>{t('deals.name')}</TableHead></TableRow></TableHeader>
            <TableBody>
              {deals.map((deal) => (
                <TableRow key={deal.id}><TableCell>{deal.name}</TableCell></TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}
```

Every list needs a loading state, an empty state and an error state.

## Data fetching

Call your API through client service functions in `src/services/client/`. Use the platform's authenticated fetch so the user's token is sent and refreshed for you; never read tokens from storage.

```ts
// src/services/client/deals.ts
import { getGlobalAuthFetch } from '@dashnex/auth/client'
import type { ResponseBody } from '@dashnex/types'

export interface Deal { id: string; name: string; value: number; createdAt: string }

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const authFetch = getGlobalAuthFetch() ?? fetch
  const res = await authFetch(url, init)
  // Unknown /api paths and unhandled errors answer plain text, not JSON
  const body = (await res.json().catch(() => ({ success: false, error: res.statusText }))) as ResponseBody<T>
  if (!body.success) throw new Error(body.error ?? `Request failed (${res.status})`)

  return body.data as T
}

export const listDeals = () => request<Deal[]>('/api/acme/crm/deals')
export const getDeal = (id: string) => request<Deal>(`/api/acme/crm/deals/${encodeURIComponent(id)}`)
export const createDeal = (input: { name: string; value: number }) =>
  request<Deal>('/api/acme/crm/deals', { method: 'POST', body: JSON.stringify(input) })
```

| Tool | From | Notes |
|---|---|---|
| `getGlobalAuthFetch()` | `@dashnex/auth/client` | `fetch`-compatible; adds `Authorization: Bearer` and `Content-Type: application/json`. `null` before the `AuthProvider` mounted (fall back to `fetch` for public endpoints). Use in services and listeners. |
| `useAuth()` → `fetch`, `get`, `post`, `put`, `patch`, `del` | `@dashnex/auth/client` | In components. `get(url)` / `post(url, body)` resolve to the parsed JSON body (`{ success, data, error }`) for error statuses too — check `success`. They still reject on a non-JSON answer (plain-text 404/500). |
| `context.fetch` | `system.menu_get` context | Same authenticated fetch inside menu listeners. |

- Don't set `Content-Type` yourself for JSON (the auth fetch does). For files use the `Upload` component from `@dashnex/system/client` instead of posting `FormData`.
- `async`/`await` in `useEffect` through an inner function; no `.then().catch()` chains ([style-guide.md](style-guide.md#frontend-data-fetching)).
- Ignore results that arrive after unmount or after the inputs changed (keep a `cancelled` flag in the effect for searches and paging).
- Cache cross-page data in the service module (a module-level `Map`), not in global state libraries.
- Realtime updates instead of polling: [realtime.md](realtime.md).

## Forms

Platform modules use controlled state with `Field`/`Label`/`Input`/`ErrorMessage` and send the whole object to the API; the server validates with Zod and answers **422** with `errors: [{ field, message }]`.

```tsx
const [form, setForm] = useState({ name: '', value: '' })
const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
const [saving, setSaving] = useState(false)
const { post } = useAuth()

const submit = async (e: React.FormEvent) => {
  e.preventDefault()
  setSaving(true)
  const res = await post<Deal>('/api/acme/crm/deals', { name: form.name, value: Number(form.value) }) as ResponseBody<Deal> & { errors?: { field: string; message: string }[] }
  setSaving(false)
  if (!res.success) {
    setFieldErrors(Object.fromEntries((res.errors ?? []).map((err) => [err.field, err.message])))
    return
  }
  onSaved(res.data!)
}

return (
  <form onSubmit={submit} className="space-y-4">
    <Field>
      <Label>{t('deal.name')}</Label>
      <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} invalid={!!fieldErrors.name} />
      {fieldErrors.name && <ErrorMessage>{fieldErrors.name}</ErrorMessage>}
    </Field>
    <Button type="submit" disabled={saving}>{t('actions.save')}</Button>
  </form>
)
```

- Validate on the server always; client checks are only for convenience.
- Disable the submit button while saving; keep the user's input on failure.
- `Form*` components wrap react-hook-form, which is a dependency of `@dashnex/ui`, not of the app: using `useForm` means declaring `react-hook-form` in your module.
- Rich text: `Editor` from `@dashnex/system/client`; files and images: `Upload`; country/state pickers: `countries`, `getStatesForCountry` from `@dashnex/system/client`.

## Feedback: errors, confirmations, toasts

- Show API errors where the action happened (`Alert` or `ErrorMessage`); never swallow them.
- Confirm destructive actions with `AlertDialog` (title, consequence, `AlertDialogCancel`, `AlertDialogAction` with `destructive` styling).
- **Toasts:** `@dashnex/ui/client` exports `toast` (sonner) and `<Toaster />`, but **no app mounts `<Toaster />`**, so `toast()` alone shows nothing. Either render one `<Toaster />` at the root of your own page component, or use a short-lived local message (first-party modules keep a `toast` state shown in a fixed `top-4 right-4` box for ~3 s). Components you contribute to other modules' pages (account blocks, settings tabs) must not rely on a Toaster.
- Busy states: `Loading` for a whole page, `Skeleton`/`Spinner` for parts, `disabled` buttons for in-flight actions.

## Platform UI building blocks

Reuse these instead of building your own. Import from the module's `/client` entry and add the module to `peerDependencies`.

| Need | Use | From |
|---|---|---|
| Current user, sign-in state, authenticated requests | `useAuth()` → `{ user, isAuthenticated, isLoading, fetch, get, post, put, patch, del, isImpersonating }` | `@dashnex/auth/client` |
| Show/hide by role | `hasRole(user, roles)`, `<RoleGuard roles fallback>`, `AccessDenied` | `@dashnex/auth/client` |
| Step-up confirmation for sensitive actions | `useSecondFactor()` ([two-factor.md](two-factor.md)) | `@dashnex/auth/client` |
| Translations, locale, formatting | `useTranslations`, `useLocale`, `useFormatter` | `@dashnex/core/client` |
| App settings (key/value) | `useOptions()` → `use(keys)`, `put(values)`, `del(key)` ([bindings.md](bindings.md#options-settings-storage)) | `@dashnex/system/client` |
| File/image upload | `Upload` (base64 to `/api/uploads/:key`, 10 MB default) | `@dashnex/system/client` |
| Rich text (Lexical) | `Editor` (`initialHtml`, `onChange(html)`, `config`); since `@dashnex/system` 1.20.0 its code (and `ImageResizer`'s) loads on first render — call `Editor.preload()` to fetch it earlier | `@dashnex/system/client` |
| Render stored HTML with embeds | `HtmlContent` | `@dashnex/system/client` |
| Dashboard widgets | `Widgets` (`position`, `cols`, `readonly`) | `@dashnex/system/client` |
| Placeholder | `ComingSoon` | `@dashnex/system/client` |
| Menu badges / rebuild | `useMenu()`, `getMenu()` ([menu.md](menu.md#counters-badges)) | `@dashnex/system/client` |
| Countries and states | `countries`, `countryStates`, `getStatesForCountry` | `@dashnex/system/client` |
| Contacts UI (tag picker, opt-in form, profile blocks) | `TagSelector`, `TagInput`, `OptinForm`, `getContacts()` | `@dashnex/contacts/client` (optional peer) |

A component imported directly from another module translates with that module's namespace; if its catalog may not be loaded on your page, load it first: `const ensure = useEnsureNamespaces(); await ensure(['contacts'])` (`@dashnex/core/client`). Components contributed through events are loaded automatically.

## Libraries

Use what the app already ships; don't add a second copy or a competing library.

| Need | Use | Don't add |
|---|---|---|
| UI kit, icons | `@dashnex/ui` | MUI, Chakra, Ant, another shadcn copy, icon packs |
| Rich text | `Editor` (Lexical) from `@dashnex/system` | Quill, TipTap, Draft.js |
| Validation | `zod` (peer) | yup, joi |
| Dates, numbers, currency | `useFormatter()`, `Intl.*` with `useLocale()` | moment, dayjs for formatting |
| HTTP | auth fetch / `useAuth()` | axios, SWR, React Query |
| IDs | `@paralleldrive/cuid2` (peer) | uuid packages |
| Sanitizing HTML | `dompurify` (shipped by the app; declare as peer) | another sanitizer |

React 19 is the app's React: `react`/`react-dom` are peers, never dependencies.

## Checklist

- [ ] UI imports from `@dashnex/ui/client`; files start with `'use client'`
- [ ] No hardcoded strings (`dashnex i18n scan --module <pkg>` is clean); `aria-label` on icon-only buttons
- [ ] Tailwind classes are literal strings with `dark:` variants; works on mobile
- [ ] Loading, empty and error states for every list
- [ ] API calls in `services/client/` via the auth fetch; `async`/`await`, no then-chains
- [ ] Forms show server 422 field errors and disable submit while saving
- [ ] Destructive actions confirmed with `AlertDialog`; toasts have a mounted `Toaster` or use local messages
- [ ] Platform blocks (`Upload`, `Editor`, `useOptions`, …) reused; no duplicate libraries
