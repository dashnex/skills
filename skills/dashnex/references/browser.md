# Browser binding

Read this when a module needs a real headless browser: the rendered HTML of a page (JavaScript executed), a screenshot or a PDF. It is a DashNex connector; the rules in [connectors.md](connectors.md) apply to every call.

## Contents

- [Declare it](#declare-it)
- [Methods](#methods)
- [Options](#options)
- [Rules](#rules)
- [Checklist](#checklist)

## Declare it

```json
// module dashnex.json
{
  "bindings": {
    "ACME_BROWSER": { "type": "BROWSER", "description": "Imports services from the business's existing website" }
  }
}
```

Run `dashnex build` after adding it. Get it with `getBinding('ACME_BROWSER')` from `@dashnex/core` in every request; never `env.ACME_BROWSER`.

## Methods

Each call launches a browser, opens the URL, does the work and closes the browser. Usage is billed to the business by browser time.

| Method | Returns | Available |
|--------|---------|-----------|
| `content(url, options?)` | `string`: the page HTML after scripts ran | Everywhere |
| `screenshot(url, options?)` | `Response` with the image bytes | Everywhere |
| `pdf(url, options?)` | `Response` with the PDF bytes (`application/pdf`) | Everywhere |
| `fetch(url, init?)` | `Response`: rendered HTML with the page's HTTP status | DashNex hosting only; not through the gateway (`dashnex dev`, self-hosted) |

Prefer `content()` for HTML: it works in every environment. Use `fetch()` only when you need the page's status code and the module runs on DashNex hosting.

```ts
import { getBinding, HttpError } from '@dashnex/core'

async function getBrowser() {
  const browser = await getBinding('ACME_BROWSER')
  if (!browser) throw new HttpError('Browser service is not available in this app', 503)

  return browser
}

export async function readPage(url: string): Promise<string> {
  const browser = await getBrowser()

  return browser.content(url)
}

export async function screenshotPage(url: string): Promise<Response> {
  const browser = await getBrowser()
  const result: Response = await browser.screenshot(url, {
    goTo: { waitUntil: 'networkidle2', timeout: 20000 },
    screenshot: { type: 'png', fullPage: true },
  })

  // Read as ArrayBuffer: reading binary as text corrupts it.
  const bytes = await result.arrayBuffer()

  return new Response(bytes, { headers: { 'Content-Type': 'image/png' } })
}

export async function pagePdf(url: string): Promise<ArrayBuffer> {
  const browser = await getBrowser()
  const result: Response = await browser.pdf(url, { pdf: { format: 'A4', printBackground: true } })

  return result.arrayBuffer()
}

// DashNex hosting only: options go as a JSON POST body
export async function fetchWithStatus(url: string) {
  const browser = await getBrowser()
  const res: Response = await browser.fetch(url, {
    method: 'POST',
    body: JSON.stringify({ goTo: { waitUntil: 'domcontentloaded' } }),
  })

  return { status: res.status, html: await res.text() }
}
```

The screenshot `Response` is always labelled `image/png`; set the real content type yourself when you request `jpeg` or `webp`.

## Options

`BrowserOptions` from `@dashnex/types` (Puppeteer options, one object per stage):

```ts
import type { BrowserOptions } from '@dashnex/types'

const options: BrowserOptions = {
  launch: { keep_alive: 60000, location: 'US' },   // browser session keep-alive (ms), country to launch in
  goTo: { waitUntil: 'networkidle0', timeout: 30000, referer: 'https://example.com' },
  screenshot: { type: 'jpeg', quality: 80, fullPage: true, clip: { x: 0, y: 0, width: 1280, height: 800 }, omitBackground: false },
  pdf: { format: 'A4', landscape: false, printBackground: true, margin: { top: '1cm', bottom: '1cm' }, scale: 1, pageRanges: '1-3' },
}
```

| Stage | Useful fields |
|-------|---------------|
| `launch` | `keep_alive`, `location` (ISO country code) |
| `goTo` | `waitUntil`: `load` (default) \| `domcontentloaded` \| `networkidle0` \| `networkidle2` (or an array); `timeout` ms (default 30000; 0 disables); `referer` |
| `screenshot` | `type` `png`/`jpeg`/`webp`, `quality` (jpeg/webp), `fullPage`, `clip`, `omitBackground`, `captureBeyondViewport`, `optimizeForSpeed` |
| `pdf` | `format` (`A4`, `Letter`, ...) or `width`/`height`, `landscape`, `printBackground`, `margin`, `scale` (0.1–2), `pageRanges`, `displayHeaderFooter` + `headerTemplate`/`footerTemplate`, `preferCSSPageSize`, `timeout` |

Ignore `path` options: nothing is written to disk.

## Rules

- **Validate URLs** before calling: parse with `new URL()`, allow only `http:`/`https:`, and accept only URLs the owner configured or that your feature legitimately needs. Don't turn the browser into an open proxy for visitors.
- **Bound the work:** each call is seconds of billed browser time. Limit crawl depth, page counts and concurrency (first-party crawlers use about 3 parallel pages with 2 retries and backoff); run crawls in [queues.md](queues.md) or [schedules.md](schedules.md), not in a request.
- **Rate-limit** any endpoint where a visitor can trigger a browser call ([abuse-protection.md](abuse-protection.md)).
- **Read binary results with `arrayBuffer()`**, and always consume each returned `Response`.
- **Treat page content as untrusted**: strip scripts before showing HTML, cap extracted text size, never execute it.
- **Respect the sites you load**: fetch only what the feature needs and tell owners in the README what the module visits and why.
- Catch errors per URL and report which pages failed instead of failing the whole job; see the gateway error codes in [connectors.md](connectors.md).

## Checklist

- [ ] `BROWSER` binding declared with a module-prefixed name and a real description.
- [ ] `getBinding` per request; missing binding handled; `content()` preferred over `fetch()`.
- [ ] URLs validated; work bounded, queued and rate-limited.
- [ ] Binary results read with `arrayBuffer()`; content types set explicitly.
- [ ] README says which pages the module loads and why.
