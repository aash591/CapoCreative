# Capo Creative

One repository, two Cloudflare Pages projects:

- `capocreative/` ? exported public website at https://capocreative.in
- `admin/` ? dashboard and publishing backend
- `admin/site/` ? website source: templates, styles, assets, and initial content

## Local development

Requires Node.js 22 or newer.

```sh
npm run dev
```

Website: http://localhost:3000 ? Admin: http://localhost:3001

Copy `admin/.env.example` to `admin/.env` and fill in the values below. Restart the server after changing them.

## Cloudflare deployment

Connect both Pages projects to `capoaash/capo`, branch `main`, with framework preset **None**.

| Setting | Website | Admin |
| --- | --- | --- |
| Root directory | `capocreative` | `admin` |
| Build command | Leave empty | `npm run build` |
| Output directory | `.` | `dist` |
| Build watch paths | `capocreative/*` | `admin/*` |
| Domain | `capocreative.in` | `admin.capocreative.in` |

Set `NODE_VERSION=22` on the admin project. Its build includes the Pages Worker backend.

Alternatively, deploy the admin as the Worker named `capoadmin`: root `admin`, build `npm run build`, deploy `npx wrangler deploy`, watch paths `admin/*`. The included `admin/wrangler.jsonc` configures the entry point and ASSETS binding. Set the variables and secrets below under **Runtime variables and secrets**; build variables alone do not provide runtime credentials. Worker routing runs before assets to block direct access to the private publication bundle.

Add these variables to the **admin project**:

```env
GITHUB_OWNER=capoaash
GITHUB_REPO=capo
GITHUB_BRANCH=main
PUBLIC_SITE_URL=https://capocreative.in
```

Add `GITHUB_TOKEN`, `ADMIN_PASSWORD`, and `ADMIN_SESSION_SECRET` as secrets. Restrict the GitHub token to this repository with **Contents: Read and write**. Keep the session secret stable. Redeploy after changing Cloudflare variables or secrets.

Never commit `.env`, credentials, `admin/dist/`, or local backups.

### Optional server-side logout revocation

The default deployment needs no database or payment setup. Its signed cookies
expire after eight hours; logout clears the browser cookie, but a copied cookie
remains usable until expiry. Changing `ADMIN_PASSWORD` or `ADMIN_SESSION_SECRET`
invalidates existing cookies. This security update also requires existing users
to sign in again.

For server-side logout revocation, optionally bind a Cloudflare D1 database as
`ADMIN_SESSIONS`. Only enable this if your account and billing requirements suit
you; it is not required to run the dashboard.

1. Create a D1 database named `capo-admin-sessions`.
2. From `admin/`, apply the schema with
   `npx wrangler d1 execute capo-admin-sessions --remote --file=migrations/0001_admin_sessions.sql`.
3. For Pages, add a D1 binding named `ADMIN_SESSIONS` in the admin project's
   runtime bindings. For Workers, uncomment `d1_databases` in
   `admin/wrangler.jsonc` and replace the database ID.
4. Redeploy the admin. Users must sign in again when storage is enabled.

With the binding enabled, authenticated requests check the session in D1 and
logout deletes it before reporting success. Storage errors reject authenticated
requests; they never fall back to accepting cookies without revocation checks.
Expired records are cleaned up on sign-in. Changing between stored and
cookie-only sessions invalidates existing cookies. Use separate databases for
production and previews. Local development uses memory and needs no D1 setup;
restarting the local server invalidates its sessions.

Browser security headers cover all admin entry points, including `/` and
`/index.html`, through both static hosting rules and Worker responses. The CSP
allows the sandboxed preview, HTTPS images, and uploaded image previews while
restricting scripts to this admin origin.

## Editing and publishing

Use the dashboard for services, brands, social links, and SEO. Drafts stay in your browser until published.

Use **Reset changes** next to Preview draft to discard all unpublished edits and
restore the latest published content. Confirming also clears this device's saved
draft and restores the local preview. Before the first publication, reset restores
the bundled starting content. After publishing, reset restores that published
version (or a newer version published by another editor).

**Publish** commits static files into `capocreative/`. A full export replaces that folder, removes obsolete files inside it, and preserves `admin/` and all other repository files. Cloudflare then deploys the website commit. Git history is preserved.

For code changes, edit `admin/site/`. The HTML template is `admin/site/templates/home.html`; generated components such as WhatsApp markup are in `admin/server/content.mjs`. Direct edits in `capocreative/` are replaced by exports. Replaced local files are backed up in `admin/.local-backups/`.

```sh
npm run build:admin  # Build admin/dist
npm run export      # Generate capocreative
npm run build       # Build both
npm test            # Run checks
```

## Moving the existing live site

Upload the full project with both folders, then change the existing website Pages project's root to `capocreative` and output directory to `.`. Deploy the updated admin before using Publish. Older admin deployments replace the repository root and must no longer be used.

After deploying, submit https://capocreative.in/sitemap.xml in Google Search Console. SEO settings live in the dashboard under **Site settings**.
