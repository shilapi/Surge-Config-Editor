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

## Useful Commands

- `npm run dev`: start local development
- `npm run build`: verify the vinext build output
- `npm test`: validate configuration parsing and build output

## Learn More

- [vinext Documentation](https://github.com/cloudflare/vinext)
