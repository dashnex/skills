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

- Import UI from **`@dashnex/ui/client`** only — it is the package's only code export (its README also mentions `@dashnex/ui` and `@dashnex/ui/tailwind`; they are not exported).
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
- `Link` is the client-side link (`href`); for a button that navigates use `<Button asChild><Link href="…">…</Link></Button>`.

## Styling

- Tailwind v4 utility classes. The app's `dashnex.css` adds an `@source` for each module's `src/` (linked) or `dist/` (installed), so classes in your files are generated — write class names as **complete literal strings** (no `` `text-${color}-600` ``).
- Use theme tokens where they exist (`bg-background`, `text-foreground`, `text-muted-foreground`, `border-border`) and always pair raw colors with `dark:` variants (`text-zinc-500 dark:text-zinc-400`).
- Mobile first: the sidebar collapses to a drawer below `lg`; tables need `overflow-x-auto` or a stacked layout on small screens.
- Component CSS imported from TypeScript ends up in the module's `dist/styles.css`, which the app imports automatically; avoid it unless a third-party widget requires it.

## Page skeleton

```tsx
// src/pages/DealsPage.tsx
'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from '@dashnex/core/client'
import {
  Alert, AlertDescription, Button, Empty, Heading, Link, PlusIcon, Spinner,
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text,
} from '@dashnex/ui/client'
import { listDeals, type DealList } from '../services/client/deals.js'

export default function DealsPage() {
  const t = useTranslations('@acme/crm')
  const [result, setResult] = useState<DealList | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false                       // ignore an answer that arrives too late

    const load = async () => {
      try {
        const loaded = await listDeals()
        if (!cancelled) setResult(loaded)
      } catch (e) {
        console.error('Loading deals failed', e)
        if (!cancelled) setError(t('errors.loadFailed'))
      }
    }
    load()

    return () => { cancelled = true }
  }, [t])

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <Heading>{t('deals.title')}</Heading>
        <Button asChild><Link href="/admin/acme/crm/deals/new"><PlusIcon />{t('deals.add')}</Link></Button>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {!error && !result && <div className="flex justify-center py-12"><Spinner className="size-6" /></div>}
      {result && result.deals.length === 0 && <Empty><Text>{t('deals.empty')}</Text></Empty>}
      {result && result.deals.length > 0 && (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>{t('deals.name')}</TableHead></TableRow></TableHeader>
            <TableBody>
              {result.deals.map((deal) => (
                <TableRow key={deal.id}><TableCell>{deal.title}</TableCell></TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}
```

Every list needs a loading state, an empty state and an error state. `Loading` fills the whole screen (`h-screen w-screen`): inside a page use `Spinner` or `Skeleton`, or the content jumps and scrolls sideways.

## Data fetching

Call your API through client service functions in `src/services/client/`. Use the platform's authenticated fetch so the user's token is sent for you; never read tokens from storage.

```ts
// src/services/client/api.ts
import { getGlobalAuthFetch } from '@dashnex/auth/client'
import type { ResponseBody } from '@dashnex/types'

type FieldIssue = { field: string; message: string }

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly issues: FieldIssue[] = []) {
    super(message)
  }
}

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const authFetch = getGlobalAuthFetch() ?? fetch
  const res = await authFetch(url, init)
  // Unknown /api paths and unhandled errors answer plain text, not JSON
  const body = (await res.json().catch(() => ({ success: false }))) as ResponseBody<T> & { errors?: FieldIssue[] }
  if (!body.success) throw new ApiError(body.error ?? `Request failed (${res.status})`, res.status, body.errors)

  return body.data as T
}
```

```ts
// src/services/client/deals.ts
import type { DealInput } from '../../schemas/deal.schema.js'
import { request } from './api.js'

// As it arrives in JSON: dates are strings
export interface Deal { id: string; title: string; stage: string; amountCents: number; createdAt: string }
export interface DealList { deals: Deal[]; total: number }

export const listDeals = () => request<DealList>('/api/acme/crm/deals')
export const getDeal = (id: string) => request<Deal>(`/api/acme/crm/deals/${encodeURIComponent(id)}`)
export const createDeal = (input: DealInput) =>
  request<Deal>('/api/acme/crm/deals', { method: 'POST', body: JSON.stringify(input) })
export const deleteDeal = (id: string) =>
  request<void>(`/api/acme/crm/deals/${encodeURIComponent(id)}`, { method: 'DELETE' })
```

Import only **types** from schemas, models and services into browser code; a normal import can pull server code into the page.

| Tool | From | Notes |
|---|---|---|
| `getGlobalAuthFetch()` | `@dashnex/auth/client` | `fetch`-compatible; adds `Authorization: Bearer` and `Content-Type: application/json`. `null` before the `AuthProvider` mounted (fall back to `fetch` for public endpoints). Use in services and listeners. |
| `useAuth()` → `fetch`, `get`, `post`, `put`, `patch`, `del` | `@dashnex/auth/client` | In components. `get(url)` / `post(url, body)` resolve to the parsed JSON body (`{ success, data, error }`) for error statuses too — check `success`. They still reject on a non-JSON answer (plain-text 404/500). |
| `context.fetch` | `system.menu_get` context | Don't use it: it is the plain browser fetch, without the session. Call a client service. |

- Don't set `Content-Type` yourself for JSON (the auth fetch does). For files use the `Upload` component from `@dashnex/system/client` instead of posting `FormData`.
- `async`/`await` in `useEffect` through an inner function; no `.then().catch()` chains ([style-guide.md](style-guide.md#frontend-data-fetching)).
- Ignore results that arrive after unmount or after the inputs changed (keep a `cancelled` flag in the effect for searches and paging).
- Cache cross-page data in the service module (a module-level `Map`), not in global state libraries.
- Realtime updates instead of polling: [realtime.md](realtime.md).

## Forms

Use controlled state with `Field`/`Label`/`Input`/`ErrorMessage` and send the whole object to the API. The server validates with Zod and answers **422** with `errors: [{ field, message }]`; every other refusal has only `error`. Show both.

```tsx
// src/components/DealForm.tsx
'use client'

import { useState, type FormEvent } from 'react'
import { useTranslations } from '@dashnex/core/client'
import { Alert, AlertDescription, Button, ErrorMessage, Field, Input, Label } from '@dashnex/ui/client'
import { ApiError } from '../services/client/api.js'
import { createDeal, type Deal } from '../services/client/deals.js'

export function DealForm({ contactId, onSaved }: { contactId: string; onSaved: (deal: Deal) => void }) {
  const t = useTranslations('@acme/crm')
  const [title, setTitle] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setFieldErrors({})
    setError(null)
    try {
      onSaved(await createDeal({ contactId, title }))
    } catch (err) {
      const issues = err instanceof ApiError ? err.issues : []
      setFieldErrors(Object.fromEntries(issues.map((issue) => [issue.field, issue.message])))
      // Without this, a refusal that isn't about the title would show nothing
      if (!issues.some((issue) => issue.field === 'title')) {
        setError(err instanceof ApiError ? err.message : t('errors.saveFailed'))
      }
    } finally {
      setSaving(false)                          // also after a network error
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <Field>
        <Label>{t('deal.title')}</Label>
        <Input value={title} onChange={(e) => setTitle(e.target.value)} invalid={!!fieldErrors.title} />
        {fieldErrors.title && <ErrorMessage>{fieldErrors.title}</ErrorMessage>}
      </Field>
      <Button type="submit" disabled={saving}>{saving ? t('actions.saving') : t('actions.save')}</Button>
    </form>
  )
}
```

- `Field` connects its label, control and error by id, so put **one** control in each `Field`. It works for `Input`, `Textarea` and `NativeSelect`; `Select` ignores it: give `SelectTrigger` an `id` and the `Label` the same `htmlFor`.
- A `<Button>` inside a form submits it unless you set `type="button"`.
- `Checkbox`, `Switch` and `RadioGroup` call `onChange` with the new value (`(checked) => …`), not with an event.
- Validate on the server always; client checks are only for convenience.
- Disable the submit button while saving; keep the user's input on failure.
- `Form*` components wrap react-hook-form, which is a dependency of `@dashnex/ui`, not of the app: using `useForm` means declaring `react-hook-form` in your module.
- Rich text: `Editor` from `@dashnex/system/client`; country/state pickers: `countries`, `getStatesForCountry` from `@dashnex/system/client`.

**File uploads.** `Upload` from `@dashnex/system/client` wraps your own preview or button and returns the stored path through `onFileUploaded(path)`:

- **Admins only:** its API route needs `admin`. For uploads by members or visitors write your own route ([bindings.md](bindings.md)).
- **Files are public:** anyone with the address `/uploads/<path>` can open them. Never store private documents this way.
- It accepts images unless you set `accept`, and dropping a file works for images only.
- Pass `subfolder` and a unique `fileName` (with `useOriginalExtension`): a file with the same path is replaced.
- When it uploads on selection, a failure is only logged. To show it, take the upload function from `onUploadTrigger` and call it in your own `try/catch` when the user saves.

## Feedback: errors, confirmations, toasts

- Show API errors where the action happened (`Alert` or `ErrorMessage`); never swallow them.
- Confirm destructive actions with `AlertDialog`. `AlertDialogAction` closes the dialog on click; `preventDefault()` keeps it open until the request ends, so an error can still be shown:

```tsx
// src/components/DeleteDealDialog.tsx
'use client'

import { useState, type MouseEvent } from 'react'
import { useTranslations } from '@dashnex/core/client'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, ErrorMessage,
} from '@dashnex/ui/client'
import { deleteDeal, type Deal } from '../services/client/deals.js'

export function DeleteDealDialog({ deal, onClose, onDeleted }: { deal: Deal; onClose: () => void; onDeleted: () => void }) {
  const t = useTranslations('@acme/crm')
  const [deleting, setDeleting] = useState(false)
  const [failed, setFailed] = useState(false)

  const confirm = async (e: MouseEvent) => {
    e.preventDefault()
    setDeleting(true)
    setFailed(false)
    try {
      await deleteDeal(deal.id)
      onDeleted()
    } catch (err) {
      console.error('Deleting a deal failed', err)
      setFailed(true)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <AlertDialog open onOpenChange={(open) => { if (!open && !deleting) onClose() }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('deals.delete.title', { title: deal.title })}</AlertDialogTitle>
          <AlertDialogDescription>{t('deals.delete.consequence')}</AlertDialogDescription>
        </AlertDialogHeader>
        {failed && <ErrorMessage>{t('errors.deleteFailed')}</ErrorMessage>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>{t('actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={deleting} onClick={confirm}>{t('actions.delete')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
```

- Every `Dialog`, `Sheet` and `AlertDialog` needs its title component; screen readers announce it.
- **Toasts:** `@dashnex/ui/client` exports `toast` (sonner) and `<Toaster />`, but **no app mounts `<Toaster />`**, so `toast()` alone shows nothing. Either render one `<Toaster />` at the root of your own page component, or show a message next to the action. Components you contribute to other modules' pages (account blocks, settings tabs) must not rely on a Toaster.
- Busy states: `Spinner` or `Skeleton` for parts of a page, `disabled` buttons for in-flight actions.

## Platform UI building blocks

Reuse these instead of building your own. Import from the module's `/client` entry and add the module to `peerDependencies`.

| Need | Use | From |
|---|---|---|
| Current user, sign-in state, authenticated requests | `useAuth()` → `{ user, isAuthenticated, isLoading, fetch, get, post, put, patch, del, isImpersonating }` | `@dashnex/auth/client` |
| Show/hide by role | `hasRole(user, roles)`, `<RoleGuard roles fallback>`, `AccessDenied` | `@dashnex/auth/client` |
| Step-up confirmation for sensitive actions | `useSecondFactor()` ([two-factor.md](two-factor.md)) | `@dashnex/auth/client` |
| Translations, locale, formatting | `useTranslations`, `useLocale`, `useFormatter`, `formatDate` / `formatTime` / `formatDateTime` | `@dashnex/core/client` |
| App settings (key/value) | `useOptions()` → `use(keys)`, `put(values)`, `del(key)` ([bindings.md](bindings.md#options-settings-storage)) | `@dashnex/system/client` |
| File/image upload by admins, stored publicly | `Upload` (10 MB limit; [rules](#forms)) | `@dashnex/system/client` |
| Phone number field, password field | `PhoneInput`, `PasswordInput` | `@dashnex/auth/client` |
| Rich text (Lexical) | `Editor` (`initialHtml`, `onChange(html)`, `config`); since `@dashnex/system` 1.20.0 its code (and `ImageResizer`'s) loads on first render — call `Editor.preload()` to fetch it earlier | `@dashnex/system/client` |
| Render stored HTML with embeds | `HtmlContent` (does not sanitize: [security.md](security.md#rendering-html)) | `@dashnex/system/client` |
| Dashboard widgets | `Widgets` (`position`, `cols`, `readonly`) | `@dashnex/system/client` |
| Placeholder | `ComingSoon` | `@dashnex/system/client` |
| Menu badges / rebuild | `useMenu()`, `getMenu()` ([menu.md](menu.md#counters-badges)) | `@dashnex/system/client` |
| Countries and states | `countries`, `countryStates`, `getStatesForCountry`, `hasStates` | `@dashnex/system/client` |
| Contacts UI (tag picker, opt-in form, profile blocks) | `TagSelector`, `TagInput`, `OptinForm`, `getContacts()` | `@dashnex/contacts/client` (optional peer) |

**Placing your widget on members' dashboards.** A module may add its own widget automatically (`POST /api/widgets`). Once a member removes it, it must never come back: remember on the server, per user, that it was placed. A flag in `localStorage` is not enough, because another browser would add it again.

A component imported directly from another module translates with that module's namespace; if its catalog may not be loaded on your page, load it first: `const ensure = useEnsureNamespaces(); await ensure(['contacts'])` (`@dashnex/core/client`). Components contributed through events are loaded automatically.

## Libraries

Use what the app already ships; don't add a second copy or a competing library. `@dashnex/ui` components are recommended, not required: they give you the app's look, dark theme and accessibility.

| Need | Use | Don't add |
|---|---|---|
| UI kit, icons | `@dashnex/ui` | MUI, Chakra, Ant, another shadcn copy, icon packs |
| Rich text | `Editor` (Lexical) from `@dashnex/system` | Quill, TipTap, Draft.js |
| Validation | `zod` (peer) | yup, joi |
| Showing dates and times | `formatDate`, `formatTime`, `formatDateTime` from `@dashnex/core/client` ([localization.md](localization.md#dates-and-time-zones)) | moment, dayjs, `toLocale*String` |
| Numbers, currency | `useFormatter()`, `Intl.NumberFormat` with `useLocale()` | formatting libraries |
| HTTP | auth fetch / `useAuth()` | axios, SWR, React Query |
| IDs | `@paralleldrive/cuid2` (peer) | uuid packages |
| Phone numbers | `libphonenumber-js` | another parser, hand-written phone regexes |
| Date math | `date-fns` | moment, dayjs, luxon |
| Countries, states | `@dashnex/system/client` (above) | own lists, other country packages |
| Sanitizing HTML | `dompurify` (shipped by the app; declare as peer) | another sanitizer |

**Peer or dependency?** Peers are only the packages the app itself ships: `react`, `react-dom`, `vinext`, `drizzle-orm`, `zod`, `@paralleldrive/cuid2`, `lexical` and `@lexical/*`, `next-intl`, `dompurify`. The libraries inside `@dashnex/ui` (`lucide-react`, `react-hook-form`, `@hookform/resolvers`, `sonner`, `clsx`, `framer-motion`, …) are not shipped by the app: when you import one directly, list it in your `dependencies`.

`libphonenumber-js` and `date-fns` will ship with the app template and become peers. Until these docs name the template version, either declaration works for review; list them in `dependencies` so your module also installs in today's apps.

React 19 is the app's React: `react`/`react-dom` are peers, never dependencies.

## Checklist

- [ ] UI imports from `@dashnex/ui/client`; files start with `'use client'`
- [ ] No hardcoded strings (`dashnex i18n scan --module <pkg>` is clean); `aria-label` on icon-only buttons
- [ ] Tailwind classes are literal strings with `dark:` variants; works on mobile
- [ ] Loading, empty and error states for every list
- [ ] API calls in `services/client/` via the auth fetch; `async`/`await`, no then-chains
- [ ] Forms show field errors and every other refusal, disable submit while saving, and recover after a network error
- [ ] No private file goes through `Upload`; browser code imports only types from server files
- [ ] Destructive actions confirmed with `AlertDialog`; toasts have a mounted `Toaster` or use local messages
- [ ] Platform blocks (`Upload`, `Editor`, `useOptions`, …) reused; no duplicate libraries
