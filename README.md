# Capo Creative Agency

Static public website with an admin dashboard for services, client brands, text, and images. Publishing creates one GitHub commit; Cloudflare Pages builds and deploys that commit.

## Local preview

Node.js 20.12 or newer is required. No package dependencies to install.

```powershell
npm run dev
```

- Website: http://localhost:3000
- Dashboard: http://localhost:3000/admin/

The local server binds only to loopback. With no ADMIN_PASSWORD, the local dashboard opens without sign-in. The production API always requires configured authentication. Admin pages do not auto-reload while editing; the public site retains live reload.

## Editing and publishing

1. Add, edit, remove, and reorder services or client brands. The brand section remains hidden until at least one client is added.
2. Update the introduction, about text, search description, contact link, background color, logo, headline wordmark, and banner in Site settings.
3. Upload PNG, JPG, WebP, or GIF images, up to 2 MB each. New images receive content-hashed filenames. Publish at most 12 new images in one batch.
4. Preview draft to inspect changes without changing the public website.
5. Keep **Include all site files and assets** selected to publish the complete website: images, fonts, styles, templates, content, dashboard, backend code, and build scripts. Unchanged files are skipped. Uncheck it for a content-only update after initial setup.
6. Publish to GitHub uploads changed files in batches of three, then commits them together. If the repository is empty, the dashboard creates an initialization commit before uploading the site. A failed upload may leave that marker commit and unreferenced Git blobs, but the full-site commit is not created until uploads succeed. Retry Publish to resume the setup.
7. Cloudflare Pages Git integration starts deployment after the final commit. A successful GitHub commit does not confirm deployment; check Cloudflare deployment status.

Drafts live in IndexedDB on this browser/device, survive reloads, and are not shared between devices. Export draft makes a JSON backup. Reload published content discards the device draft after confirmation. If the repository changed after editing began, publication is rejected to prevent overwriting newer work. Export the draft, reload, and reapply the desired changes.

## Connect GitHub

Target: https://github.com/aash591/CapoCreative

The branch defaults to main; verify it in GitHub. The repository must already exist and the backend token must have write access. The dashboard can initialize an empty repository and upload the entire project; a manual first Git push is no longer required.

1. Create the destination GitHub repository if it does not exist. For an empty repository, sign in to the local dashboard, leave **Include all site files and assets** checked, and click **Publish to GitHub**.
2. Create a fine-grained GitHub token restricted to this repository with Contents: Read and write. Protected branches must permit the publisher to write, or a separate pull-request workflow is needed.
3. For local publishing, copy admin/.env.example to admin/.env and fill in GITHUB_TOKEN. Set the correct owner, repo, and branch. Restart npm run dev after changing backend settings.
4. In Cloudflare Pages, set these values as production backend variables/secrets. Tokens never go into browser JavaScript, the repository, or browser storage.

## Cloudflare Pages deployment

Connect the GitHub repository to a Pages project:

| Setting | Value |
| --- | --- |
| Production branch | main, or the configured publishing branch |
| Framework preset | None |
| Root directory | Repository root (leave blank) |
| Build command | npm run build |
| Build output directory | dist |
| Node.js version | 22 or newer |

Set production backend variables:

```text
GITHUB_OWNER=aash591
GITHUB_REPO=CapoCreative
GITHUB_BRANCH=main
GITHUB_TOKEN=<repository-scoped token>
ADMIN_PASSWORD=<strong admin password>
ADMIN_SESSION_SECRET=<random secret at least 32 characters long>
```

Generate a session secret locally:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Add a Cloudflare rate-limiting rule for /api/admin/login for a public production deployment. The API uses HttpOnly, Secure, SameSite cookies and same-origin checks for writes. Preview deployments need their own backend configuration; leave their GitHub token unset if they should not publish to production.

The build packages the admin backend into dist/_worker.js and copies admin/cloudflare/_routes.json to the output. /api/admin/* invokes backend code. The build also packages a publication manifest and source blobs under /_capo/ so a hosted dashboard can republish the whole project. Direct public requests to /_capo/* are rejected by the Worker; these paths are included in the invocation routes. Private environment files, node_modules, and dist are excluded from the publication bundle. A sanitized admin/.env.example with empty credentials is generated for the repository.

Public HTML, CSS, images, fonts, and dashboard assets stay static. No database, jsDelivr dependency, or per-visitor content API is required. New images get new URLs and immutable caching. Content JSON is revalidated. Old images are retained for existing deployments and rollbacks.

Publication plans are authenticated and signed, expire after 30 minutes, and verify file hashes before upload. The final branch update is never forced. If someone changes the branch during an upload, publication stops instead of overwriting their commit. If a local file changes during upload, restart Publish to generate a new plan.

Cloudflare Pages has build, file, and Functions quotas. Large admin uploads may require reducing image sizes or upgrading Workers CPU limits; free-tier CPU performance has not been verified in production.

## Source and checks

```text
admin/
  public/             Dashboard HTML, CSS, and browser JavaScript
  server/             Admin API, content renderer, local preview server
  cloudflare/         Worker entry point, headers, invocation routes
  tests/              Admin, publishing, and validation tests
  .env.example        Backend configuration example
capocreative/
  assets/             Public images, fonts, logos, and icons
  content/site.json   Published settings, services, and brands
  templates/home.html Homepage layout and rolling headline
  index.html          Generated static homepage
  styles.css          Reference styles
  responsive.css      Custom styles
  favicon.ico
scripts/build.mjs     Shared build script
package.json          Shared commands
dist/                 Generated deployment output (ignored by Git)
```

Edit the public layout in capocreative/templates/home.html and run the build. Browser URLs stay unchanged: the website is served at / and the dashboard at /admin/.

```powershell
npm run build
npm test
```

Tests cover authentication, cross-origin protection, unsafe content rejection, image validation, previews, complete-site publication into an empty repository, retries, signed-plan tampering, file hashes, secret exclusions, and conflicting edits. GitHub writes are mocked; a real full-site publication and Cloudflare deployment have not been performed during implementation. Click Publish in the dashboard to upload to the configured repository.

The initial layout and some imagery originate from thebetteragency.in. Branding and visual assets remain the property of their respective owners.
