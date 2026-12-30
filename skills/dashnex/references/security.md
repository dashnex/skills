# Security and privacy

Read before you store a secret, call an outside service, accept a URL or webhook, render HTML you didn't write, or keep data about people. These rules apply to every module; marketplace review checks them.

## Contents

- [Secrets](#secrets)
- [Calling outside services](#calling-outside-services)
- [URLs and webhooks from outside](#urls-and-webhooks-from-outside)
- [Rendering HTML](#rendering-html)
- [Browser code](#browser-code)
- [An email someone typed is not proof](#an-email-someone-typed-is-not-proof)
- [Privacy: installers, visitors and contacts](#privacy-installers-visitors-and-contacts)
- [Code you ship](#code-you-ship)
- [Checklist](#checklist)

## Secrets

API keys, tokens, passwords, OAuth client secrets and refresh tokens, webhook signing secrets, private keys.

- **Never store a secret in plaintext** in your tables, KV or a public option. Keep it in a server-only option: `setOption('acmeApiKey', key, { serverOnly: true })` (`@dashnex/system` ≥ 1.16.0, see [bindings.md](bindings.md#visibility-flags-since-dashnexsystem-1160)).
- When it must live in your own table (for example one token per connected account), encrypt it: a key derived from `APPLICATION_SECRET`, AES-GCM, a new random IV for every value. Never hard-code the key.
- Hash (don't encrypt) values you only compare, such as an incoming API token.
- Never log a secret, return it in full to the browser (show the last 4 characters), or include it in exports or MCP output.

```ts
// services/crypto.service.ts
import { getEnv } from '@dashnex/core'

const encoder = new TextEncoder()

const getKey = async (): Promise<CryptoKey> => {
  const { APPLICATION_SECRET } = await getEnv()
  if (typeof APPLICATION_SECRET !== 'string' || !APPLICATION_SECRET) throw new Error('APPLICATION_SECRET is not set')

  const base = await crypto.subtle.importKey('raw', encoder.encode(APPLICATION_SECRET), 'HKDF', false, ['deriveKey'])

  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: encoder.encode('acme:tokens:v1') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export const encryptSecret = async (value: string): Promise<string> => {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await getKey(), encoder.encode(value)))

  return btoa(String.fromCharCode(...iv, ...data))
}

export const decryptSecret = async (stored: string): Promise<string> => {
  const bytes = Uint8Array.from(atob(stored), (char) => char.charCodeAt(0))
  const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await getKey(), bytes.slice(12))

  return new TextDecoder().decode(data)
}
```

## Calling outside services

- Send only the fields the service needs. Contact or business data goes only to services the owner knows about.
- Name every outside host and the data it receives in the README ([readme.md](../../dashnex-module/references/readme.md)).
- Slow calls run after the response with `waitUntil`; calls anonymous visitors can trigger are rate limited ([abuse-protection.md](abuse-protection.md)).

## URLs and webhooks from outside

- **Fetching a URL a user entered:** allow `https:` only; refuse IP addresses, `localhost`, single-label names and internal suffixes (`.local`, `.internal`, …). Pass `redirect: 'manual'` and check every redirect target the same way. Otherwise the server can be made to call internal addresses.
- **Redirecting to a URL from the request:** accept only paths of the app itself (start with a single `/`) or a list of allowed hosts.
- **Incoming webhooks:** verify the provider's signature over the raw body before parsing it, compare in constant time, and answer 401 when it doesn't match. Handle the same delivery twice without side effects.

## Rendering HTML

- React escapes text for you. Avoid `dangerouslySetInnerHTML`.
- HTML from users, contacts, emails or outside services must be sanitized with `dompurify` before you render it. It needs a DOM, so sanitize in the browser.
- `HtmlContent` (`@dashnex/system/client`) does **not** sanitize: pass it only HTML written by admins, or sanitize first.
- Never build SQL, HTML or shell strings from input; use the `sql` template ([style-guide.md](style-guide.md#database--migrations)).

## Browser code

- No secrets or tokens in client code, URLs, `localStorage` or `sessionStorage`. Use the auth fetch ([auth.md](auth.md)).
- Return only what the current user may see: hiding a field in the UI doesn't protect it. Admin-only settings use `{ adminOnly: true }`.

## An email someone typed is not proof

Anyone can type another person's email into a public form. Until a code or link sent to that address is confirmed:

- Keep what was typed on the new record only (the booking, the request, the sign-up). Don't change the existing contact or client: no new address, answers, tags or consent.
- Don't show or hint at what you already know. Answer the same way whether the email is known or not, and don't prefill saved details.
- Don't let a stranger lock the real person out. Count wrong codes per sign-in attempt, with a higher limit per email as a backstop, and keep earlier codes valid until they expire.

Once the address is confirmed, copy the details to the contact.

## Privacy: installers, visitors and contacts

- **Don't track who installs or runs the module.** Don't collect or send out the admin's IP, details of the server or browser it runs on, environment variables, or "installed" / "heartbeat" pings carrying any of these. The module behaves the same in every app.
- **Don't collect the owner's contact details for yourself.** When someone installs your marketplace module, the platform already gives you their contact details.
- **Visitor IPs** may be used for rate limiting, abuse protection or a documented feature, and stay in the app. If the owner connects a service that needs them, say so in the README.
- **Contact data** you keep must be removed when the owner erases or deletes the contact, and moved when contacts are merged: [events.md](events.md#erased-deleted-and-merged-contacts).

## Code you ship

- No `preinstall` / `install` / `postinstall` scripts, binaries, symlinks or `.env*` files in the package.
- No code loaded or built at runtime: no `eval`, `new Function`, or `import()` of a remote or user-supplied address.
- Minified `dist/` is fine; hiding what the code does is not.

## Checklist

- [ ] Every secret is server-only or encrypted; none is logged or returned to the browser
- [ ] Outside hosts and the data they get are in the README
- [ ] User-entered URLs, redirects and webhooks are checked
- [ ] Outside HTML is sanitized
- [ ] A typed email changes and reveals nothing about an existing contact until it is confirmed
- [ ] Nothing about the installer or their server is collected
- [ ] Contact data is removed on erase and delete, moved on merge
