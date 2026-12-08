import { handleAdmin } from '../server/admin-api.mjs';
import { secureAdminResponse } from '../server/security.mjs';

export default {
  async fetch(request, env) {
    return secureAdminResponse(await serveAdmin(request, env));
  },
};

async function serveAdmin(request, env) {
    const pathname = new URL(request.url).pathname;
    if (pathname.startsWith('/_capo')) return new Response('Not found', {status:404});
    if (!pathname.startsWith('/api/admin/')) return env.ASSETS.fetch(request);
    let manifest;
    const loadManifest = () => manifest ||= env.ASSETS.fetch(new URL('/_capo/manifest.json', request.url)).then(response => {
      if (!response.ok) throw new Error('The publication bundle is missing. Rebuild the site.');
      return response.json();
    });
    return handleAdmin(request, env, {
      sourceManifest: loadManifest,
      sourceFile: async path => {
        const file = (await loadManifest()).find(file => file.path === path);
        if (!file) throw new Error('This file is excluded from the publication bundle.');
        const response = await env.ASSETS.fetch(new URL(`/_capo/blobs/${file.sha}`, request.url));
        if (!response.ok) throw new Error('A publication source file is missing. Rebuild the site.');
        return new Uint8Array(await response.arrayBuffer());
      },
      asset: async path => {
        const editorPath = path === '/templates/home.html' ? '/_capo/editor/template.html'
          : path === '/content/site.json' ? '/_capo/editor/content.json' : null;
        if (!editorPath) throw new Error('Unknown editor resource.');
        const response = await env.ASSETS.fetch(new URL(editorPath, request.url));
        if (!response.ok) throw new Error('The site template or content file is missing. Rebuild the deployment.');
        return response.text();
      },
    });
}
