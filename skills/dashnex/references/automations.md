# Automations: triggers, conditions and actions from modules

Read this when a module should start, branch or act inside the owner's contact workflows (Admin → Automations, provided by `@dashnex/emails`), or when reviewing a module's existing automation steps.

## Contents

- How Automations work
- What to contribute
- Dependencies and types
- Server side: definitions
- Firing a trigger
- Client side: builder components
- Rules for evaluate and execute
- Testing
- Checklist

## How Automations work

An automation is a workflow per **contact** (`@dashnex/contacts`): one **trigger** enrolls the contact, then steps run in order. A **condition** sends the contact down its *yes* or *no* branch; an **action** does something and either continues at once or pauses the contact until a date.

Engine facts (`@dashnex/emails`), verified in its source:

- Definitions are collected by emitting `automations.triggers_get`, `automations.conditions_get`, `automations.actions_get`, once per worker isolate, then cached. Listeners must push the same definitions every time.
- A step's identity is its `type` string. The workflow builder stores it as the step's `subtype`; the engine looks the definition up by it.
- `enroll(contact, triggerType, eventData)`: for every **active** automation whose root trigger step has that type, calls `match(stepConfig, eventData)`; on `true`, enrolls the contact unless it is already active in that automation. Enrolling only creates the enrollment row.
- Steps run in the emails module's every-minute schedule (due enrollments, 50 per run), not in your request.
- An action that throws is logged and the contact **moves on** to the next step (no retry). Throwing `new Error('CONTACT_NOT_FOUND')` exits the enrollment instead.
- A condition that throws counts as **no**.
- If the module that defined a step is uninstalled, its actions are skipped and its conditions answer no.
- Saving a workflow fails for unknown step types and runs the action's `validateConfig`.
- `configSchema` is required by the type but the engine does **not** validate configs with it today. Validate yourself (see below).
- The builder's "Add step" menus list only steps registered on the **client**. A step needs both a server and a client registration with the same `type`.

Built-in steps (don't duplicate them): triggers `tag_added`, `contact_created`; condition `has_tag`; actions `wait`, `send_email`, `add_tag`, `remove_tag` (since `@dashnex/emails` 1.9.5).

## What to contribute

Only for modules whose logic touches a contact. Typical size: 1–4 triggers, 0–3 conditions, 0–3 actions.

| Kind | Ask | Examples |
|------|-----|----------|
| Trigger | What happens to a contact in this module? | booking created/cancelled, form submitted, lesson completed, review left, ticket opened, payment failed, points threshold reached |
| Condition | What yes/no fact does the module know about a contact? | has an upcoming booking, completed course X, score above N, has an open ticket |
| Action | What can the module do for a contact? | enroll in a course, create a ticket, grant/revoke access, add points, send an SMS through the module |

Skip it for modules that never deal with contacts (anonymous visitors only, site-wide settings, presentational widgets) and for anything a tag rule already covers.

**Naming:** `type` is `<namespace>_<event_or_action>` in snake_case, where `<namespace>` is the package scope without `@`: `acme_booking_created`, `acme_has_upcoming_booking`, `acme_enroll_in_course`. Types are global across modules; a clash makes one module's step run the other's code.

## Dependencies and types

`@dashnex/emails` is not in every app. Make it an **optional** peer so the module installs and works without it (the `automations.*` events are then never emitted):

```json
{
  "peerDependencies": {
    "@dashnex/emails": ">=1.9.1",
    "@dashnex/contacts": ">=1.9.1"
  },
  "peerDependenciesMeta": {
    "@dashnex/emails": { "optional": true },
    "@dashnex/contacts": { "optional": true }
  },
  "devDependencies": {
    "@dashnex/emails": "^1.9.5",
    "@dashnex/contacts": "^1.10.1"
  }
}
```

Use the lowest versions you actually tested against; see [module-config.md](module-config.md). Mark `@dashnex/contacts` optional too unless the module needs it anyway.

- Server types: `import type { AutomationTriggersContext, AutomationConditionsContext, AutomationActionsContext, AutomationTriggerDefinition, AutomationConditionDefinition, AutomationActionDefinition, StepExecutionContext } from '@dashnex/emails'`. Type-only imports are erased at build time, so they are safe with an optional peer.
- Runtime (`getAutomations`, `getContacts`): **only** through `await import(...)` inside `try/catch`. Never a static `import { getAutomations } from '@dashnex/emails'`.
- Client types (`StepComponentProps`, `ClientActionsContext`, ...) are **not exported** by `@dashnex/emails/client`. Declare the shapes locally (below).

## Server side: definitions

```ts
// src/listeners/automations.ts
import { z } from 'zod'
import type {
  AutomationTriggersContext, AutomationConditionsContext, AutomationActionsContext, StepExecutionContext,
} from '@dashnex/emails'
import { getBookings } from '../services/booking.service.js'
import { getCourses } from '../services/course.service.js'

const bookingCreatedConfig = z.object({ serviceIds: z.array(z.string()).optional() })
const hasUpcomingConfig = z.object({ withinDays: z.number().int().positive().max(365) })
const enrollConfig = z.object({ courseId: z.string().min(1) })

export async function onAutomationTriggersGet(context: AutomationTriggersContext): Promise<void> {
  context.triggers.push({
    type: 'acme_booking_created',
    name: 'Booking created',
    description: 'A contact books a service',
    configSchema: bookingCreatedConfig,
    // Synchronous. triggerConfig = what the owner set in the builder; eventData = what enroll() got.
    match(triggerConfig, eventData) {
      const config = bookingCreatedConfig.safeParse(triggerConfig)
      if (!config.success) return false
      if (!config.data.serviceIds?.length) return true

      return config.data.serviceIds.includes(String(eventData.serviceId))
    },
  })
}

export async function onAutomationConditionsGet(context: AutomationConditionsContext): Promise<void> {
  context.conditions.push({
    type: 'acme_has_upcoming_booking',
    name: 'Has upcoming booking',
    description: 'Contact has a confirmed booking in the next N days',
    configSchema: hasUpcomingConfig,
    async evaluate(ctx: StepExecutionContext) {
      const config = hasUpcomingConfig.safeParse(ctx.config)
      if (!config.success) return false

      return (await getBookings()).hasUpcomingForContact(ctx.contactId, config.data.withinDays)
    },
  })
}

export async function onAutomationActionsGet(context: AutomationActionsContext): Promise<void> {
  context.actions.push({
    type: 'acme_enroll_in_course',
    name: 'Enroll in course',
    description: 'Gives the contact access to a course',
    configSchema: enrollConfig,
    // Runs when the owner saves the workflow. Throw to reject the config.
    async validateConfig(config) {
      const { courseId } = enrollConfig.parse(config)
      if (!(await (await getCourses()).getById(courseId))) throw new Error('Course not found')
    },
    // Return nothing to continue, or { wait: Date } to pause the contact until then.
    async execute(ctx: StepExecutionContext) {
      const config = enrollConfig.safeParse(ctx.config)
      if (!config.success) return

      await (await getCourses()).enrollContact(ctx.contactId, config.data.courseId) // idempotent
    },
  })
}
```

```ts
// src/server.ts
listeners: [
  { event: 'automations.triggers_get', handler: onAutomationTriggersGet },
  { event: 'automations.conditions_get', handler: onAutomationConditionsGet },
  { event: 'automations.actions_get', handler: onAutomationActionsGet },
],
```

`StepExecutionContext`:

| Field | Meaning |
|-------|---------|
| `contactId` | The enrolled contact |
| `automationId`, `enrollmentId` | The workflow and this contact's run of it |
| `config` | The step's config from the builder (unvalidated JSON) |
| `services.getContacts()` | Contacts service (`getContactById`, `getContactTags`, ...) |
| `services.getEmails()`, `services.getMailer()` | Emails services |

## Firing a trigger

Call `enroll` when the event really happened, i.e. after your record is saved. Put the call in one helper that tolerates apps without Automations:

```ts
// src/services/automation-triggers.ts
import { waitUntil } from '@dashnex/core'

export function fireAutomationTrigger(
  person: { email: string },
  type: string,
  eventData: Record<string, unknown>,
): void {
  waitUntil(run(person, type, eventData))
}

async function run(person: { email: string }, type: string, eventData: Record<string, unknown>): Promise<void> {
  let emails: typeof import('@dashnex/emails')
  let contacts: typeof import('@dashnex/contacts')
  try {
    [emails, contacts] = await Promise.all([import('@dashnex/emails'), import('@dashnex/contacts')])
  } catch {
    return // Automations not installed in this app
  }

  try {
    const contact = await (await contacts.getContacts()).getContactByEmail(person.email)
    if (!contact) return

    await (await emails.getAutomations()).enroll(contact, type, eventData)
  } catch (error) {
    console.error(`[acme] automation trigger ${type} failed`, error)
  }
}
```

```ts
// in the service, after the insert succeeded
const booking = await this.repo.insert(input)
fireAutomationTrigger({ email: booking.email }, 'acme_booking_created', { bookingId: booking.id, serviceId: booking.serviceId })
```

- Fire only after the module's own record is saved, never before validation or inside code that may still fail.
- On public and visitor-facing routes, run it after the response with `waitUntil` (`@dashnex/core` since 1.11.0; declare it in `peerDependencies`). See [best-practices.md](best-practices.md).
- Never let a trigger failure fail the module's own operation.
- Pass in `eventData` every field `match` filters on (`serviceId`, `formId`, `courseId`) plus the record id. Keep it small and JSON-only.
- Resolve the contact from the module's user (`getContactByUser(user)`) or email (`getContactByEmail`). Create contacts only where the module already collects the person as a lead with their consent.

## Client side: builder components

Register the same `type` on the client (`client.ts` listeners, same event names). The component renders the whole step block in the workflow builder and edits its config.

```tsx
// src/listeners/automations-client.tsx
'use client'

import type { ComponentType, ReactNode } from 'react'
import { Input, CalendarIcon } from '@dashnex/ui/client'
import { getTranslations, useTranslations } from '@dashnex/core/client'

// Shapes from @dashnex/emails (not exported by its client entry)
interface StepComponentProps {
  config: Record<string, any>
  onChange: (config: Record<string, any>) => void
  disabled?: boolean        // true while the automation is active: render read-only
  showErrors?: boolean      // true after a failed save: highlight invalid fields
  contactCount?: { active: number; completed: number; exited: number }
  children?: ReactNode
}
interface ClientStepDefinition {
  type: string
  name: string
  icon?: ComponentType<{ className?: string }>
  component?: ComponentType<StepComponentProps>
  validate?: (config: Record<string, any>) => boolean
}

const tr = getTranslations('@acme/bookings')

function HasUpcomingBooking({ config, onChange, disabled, showErrors }: StepComponentProps) {
  const t = useTranslations('@acme/bookings')
  const valid = Number(config.withinDays) > 0

  return (
    <div className={`min-w-64 rounded-lg border px-4 py-3 ${showErrors && !valid ? 'border-red-500' : 'border-zinc-200 dark:border-zinc-700'}`}>
      <div className="flex items-center gap-3">
        <CalendarIcon className="h-5 w-5 shrink-0" />
        {disabled ? (
          <span className="text-sm font-medium">{t('automations.hasUpcoming', { days: config.withinDays })}</span>
        ) : (
          <Input
            type="number"
            value={config.withinDays ?? ''}
            onChange={(e) => onChange({ ...config, withinDays: Number(e.target.value) })}
            className="w-24"
          />
        )}
      </div>
    </div>
  )
}

export async function onAutomationConditionsGetClient(context: { conditions: ClientStepDefinition[] }) {
  context.conditions.push({
    type: 'acme_has_upcoming_booking',
    get name() { return tr('automations.hasUpcomingName') },
    icon: CalendarIcon,
    component: HasUpcomingBooking,
    validate: (config) => Number(config.withinDays) > 0,
  })
}
```

Component rules:

- Render the entire block (border, background, icon, inputs); use `min-w-64`. The builder draws the delete button and the contact counts.
- `disabled` → read-only summary; `showErrors` → red border on invalid input; `validate` must agree with the server-side parsing.
- Translate `name` with a getter (`get name() { return tr('...') }`) so it follows the viewer's language; give the server `name`/`description` plain English.
- Use `@dashnex/ui/client` components only; load pickers' options (courses, services) from the module's own `/api/...` routes.

## Rules for evaluate and execute

- Call the module's services; no raw SQL or other modules' tables in the step code.
- Parse `ctx.config` with the step's Zod schema; on invalid config, `evaluate` returns `false` and `execute` returns without doing anything.
- Return quietly when the contact or your record no longer exists (`false` / no-op). Throw `CONTACT_NOT_FOUND` only when the enrollment should end.
- Be idempotent: running `execute` twice for the same `enrollmentId` must not double-charge, double-send or create duplicates (check before insert, unique keys).
- Stay fast; for long work, enqueue a job ([queues.md](queues.md)) and return.
- `{ wait: Date }` pauses the contact; when the date passes the engine moves to the next step without calling `execute` again.
- Throwing is logged and the contact continues, so log enough context to debug (`automationId`, `enrollmentId`, the module record id).

## Testing

- Unit: call each listener with `{ triggers: [] }` (etc.) and assert the types; call `match`, `evaluate`, `execute` with a fake `StepExecutionContext` and mocked services, including invalid config and missing records.
- Mock the dynamic imports in the trigger helper (`vi.mock('@dashnex/emails', ...)`) and test both "installed" and "import fails" paths.
- In an app with `@dashnex/emails`: create an automation with your trigger, cause the event, and check Admin → Automations shows the contact as active on the next step within a minute.

## Checklist

- [ ] Every `type` is `<namespace>_...` and registered on both server and client.
- [ ] `@dashnex/emails` (and `@dashnex/contacts` if only used here) are optional peers; runtime only via `await import()` in `try/catch`.
- [ ] Triggers fire after the record is saved, through `waitUntil` on visitor-facing paths, and never break the main operation.
- [ ] `eventData` carries the fields `match` needs; `match` is synchronous.
- [ ] Config parsed with Zod in `match` / `evaluate` / `execute`; `validateConfig` on actions with references.
- [ ] `evaluate` / `execute` call services, are idempotent and quiet when the record is gone.
- [ ] Client names translated; components follow the builder rules.
- [ ] README lists the triggers, conditions and actions with their config.

Related: [events.md](events.md), [best-practices.md](best-practices.md), [localization.md](localization.md), [ui.md](ui.md).
