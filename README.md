# Surge Studio

Surge Studio is a bilingual, local-first web UI for editing Surge profiles.
It ships with a mainland-network baseline, accepts an existing `.conf` file,
and exports a new profile without sending the uploaded configuration to a
server.

## Prerequisites

- Node.js `>=22.13.0`

## Local development

```bash
npm install
npm run dev
npm run build
```

Open `http://localhost:3000` after starting the dev server. Uploads are parsed
in the browser. The sample baseline intentionally contains placeholder proxy
values and no personal credentials.

## Cloudflare Pages deployment

The repository includes `wrangler.toml` and a Pages output preparation step.
It uses Cloudflare Pages Advanced Mode so the Cloudflare Worker-compatible
server output can serve the static assets.

```bash
wrangler login
npm run deploy:pages
```

For a Git-connected Pages project, use:

- Build command: `npm run build:pages`
- Build output directory: `dist/client`
- Node version: `22`

The generated `dist/client/_worker.js` is created by `scripts/prepare-pages.mjs`
and is intentionally not committed. Cloudflare Pages deploys that file in
Advanced Mode and uses the `ASSETS` binding for the browser bundle.

## Project shape

- `app/` contains the editor UI and profile parser
- `.openai/hosting.json` declares optional Sites bindings
- `wrangler.toml` is the source-controlled Cloudflare Pages configuration
- `scripts/prepare-pages.mjs` stages the Pages Advanced Mode worker
- `vite.config.ts` keeps the app Cloudflare Workers-compatible locally

## Workspace Auth Headers

Signed-in visitors receive both `oai-authenticated-user-id` and `oai-authenticated-user-email`. Private Sites require every visitor to sign in; public Sites may also have anonymous visitors, for whom neither header is present.

The user ID is stable for the same user on the same Site and different across Sites. Email and name are intended for display or contact purposes.

SIWC-authenticated workspace sites may also receive
`oai-authenticated-user-full-name` when the user's SIWC profile has a non-empty
`name` claim. The full-name value is percent-encoded UTF-8 and is accompanied by
`oai-authenticated-user-full-name-encoding: percent-encoded-utf-8`.

Treat the full name as optional and fall back to email when it is absent:

```tsx
import { headers } from "next/headers";

export default async function Home() {
  const requestHeaders = await headers();
  const userId = requestHeaders.get("oai-authenticated-user-id");
  const email = requestHeaders.get("oai-authenticated-user-email");
  const encodedFullName = requestHeaders.get("oai-authenticated-user-full-name");
  const fullName =
    encodedFullName &&
    requestHeaders.get("oai-authenticated-user-full-name-encoding") ===
      "percent-encoded-utf-8"
      ? decodeURIComponent(encodedFullName)
      : null;

  const displayName = fullName ?? email;
  // ...
}
```

## Optional Dispatch-Owned ChatGPT Sign-In

Import the ready-to-use helpers from `app/chatgpt-auth.ts` when the site needs
optional or required ChatGPT sign-in:

- Use `getChatGPTUser()` for optional signed-in UI.
- Use `requireChatGPTUser(returnTo)` for server-rendered pages that should send
  anonymous visitors through Sign in with ChatGPT.
- Use `chatGPTSignInPath(returnTo)` and `chatGPTSignOutPath(returnTo)` for
  browser links or actions.
- Pass a same-origin relative `returnTo` path for the destination after sign-in
  or sign-out. The helper validates and safely encodes it.
- Mark protected pages with `export const dynamic = "force-dynamic"` because
  they depend on per-request identity headers.

Dispatch owns `/signin-with-chatgpt`, `/signout-with-chatgpt`, `/callback`, the
OAuth cookies, and identity header injection. Do not implement app routes for
those reserved paths. Routes that do not import and call the helper remain
anonymous-compatible.

SIWC establishes identity only; it does not prove workspace membership. Use the
Sites hosting platform's access policy controls for workspace-wide restrictions,
or enforce explicit server-side membership or allowlist checks.

Use SIWC for account pages, user-specific dashboards, saved records, and write
actions tied to the current ChatGPT user. Leave public content anonymous.

## Useful Commands

- `npm run dev`: start local development
- `npm run build`: verify the vinext build output
- `npm test`: build the starter and verify its rendered loading skeleton
- `npm run db:generate`: generate Drizzle migrations after schema changes

## Learn More

- [vinext Documentation](https://github.com/cloudflare/vinext)
- [Drizzle D1 Guide](https://orm.drizzle.team/docs/get-started/d1-new)
