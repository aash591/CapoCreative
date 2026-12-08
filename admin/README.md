# Capo admin

Independent dynamic CMS. It manages the editable source in site/ and exports only static website files to the configured GitHub repository.

Run npm run dev for the admin at http://localhost:3001 and a separate static preview at http://localhost:3000. Run npm run build to produce this application's dist/ deployment; run npm run export to export the website into sibling capocreative/.

Copy .env.example to .env, set the repository-scoped GitHub token and admin credentials, and configure PUBLIC_SITE_URL for the separately hosted Capo site. Keep this application in its own private deployment. The public export repository needs no build step, Worker, API, or admin configuration.
