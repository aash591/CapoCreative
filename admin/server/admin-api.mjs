import { escapeHTML, renderSite, validateContent } from './content.mjs';
import { publishAction } from './publish.mjs';
import { sessionStoreFor } from './sessions.mjs';

class APIError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const encoder = new TextEncoder();
const decodeBase64 = value => new TextDecoder().decode(Uint8Array.from(atob(value.replace(/\s/g, '')), char => char.charCodeAt(0)));
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
});
async function constantEqual(a, b) {
  const [first, second] = await Promise.all([a, b].map(value => crypto.subtle.digest('SHA-256', encoder.encode(value))));
  return new Uint8Array(first).reduce((diff, byte, i) => diff | (byte ^ new Uint8Array(second)[i]), 0) === 0;
}
async function signature(value, secret) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value)))].map(n => n.toString(16).padStart(2, '0')).join('');
}

export async function handleAdmin(request, env, options) {
  const url = new URL(request.url);
  const action = url.pathname.replace(/^\/api\/admin\//, '').replace(/\/$/, '');
  const local = options.local === true;
  const cookieName = local ? 'capo_admin' : '__Host-capo_admin';
  const cookie = (value, maxAge) => `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${local ? '' : '; Secure'}`;
  const configured = Boolean(env.GITHUB_TOKEN && env.GITHUB_OWNER && env.GITHUB_REPO);
  const branch = env.GITHUB_BRANCH || 'main';
  const fetcher = options.fetch || fetch;
  const github = async (route, method = 'GET', body) => {
    const response = await fetcher(`https://api.github.com/repos/${encodeURIComponent(env.GITHUB_OWNER)}/${encodeURIComponent(env.GITHUB_REPO)}${route}`, {
      method, headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Capo-Admin', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      const message = response.status === 409 ? 'The GitHub repository is empty. Upload this project to the publishing branch before publishing from the dashboard.'
        : response.status === 404 ? 'Repository, branch, or site-content.json was not found. Check repository access and upload the project first.'
        : [401,403].includes(response.status) ? 'GitHub access was denied. Check the backend token and repository Contents permissions.'
        : response.status === 422 ? 'The branch changed or rejected the update. Reload published content and try again.'
        : 'GitHub could not complete the request. Your published site has not been changed.';
      const error = new APIError(message, [409,422].includes(response.status) ? 409 : 502);
      error.githubStatus = response.status;
      throw error;
    }
    return response.json();
  };
  try {
    if (!['GET','POST'].includes(request.method)) throw new APIError('Method not allowed.', 405);
    if (request.method === 'POST' && request.headers.get('Origin') !== url.origin) throw new APIError('Cross-origin requests are not allowed.', 403);
    if (!local && (!env.ADMIN_PASSWORD || !env.ADMIN_SESSION_SECRET || env.ADMIN_SESSION_SECRET.length < 32)) {
      throw new APIError('Admin sign-in is not configured. Set ADMIN_PASSWORD and a session secret of at least 32 characters in Cloudflare.', 503);
    }
    const readJSON = async () => {
      if (!request.headers.get('Content-Type')?.startsWith('application/json')) throw new APIError('Send JSON content.', 415);
      const reader = request.body?.getReader();
      if (!reader) throw new APIError('Request body is missing.');
      const chunks = []; let length = 0;
      while (true) {
        const {value,done} = await reader.read(); if (done) break;
        length += value.length;
        if (length > (action === 'login' ? 4096 : 28 * 1024 * 1024)) { await reader.cancel(); throw new APIError('Upload is too large. Publish fewer images at once.', 413); }
        chunks.push(value);
      }
      const bytes = new Uint8Array(length); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.length; }
      try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new APIError('Invalid JSON.'); }
    };
    const localWithoutPassword = local && !env.ADMIN_PASSWORD;
    const sessions = options.sessionStore || sessionStoreFor(env, local);
    const sessionMode = sessions ? 'stored' : 'stateless';
    let sessionId;
    let authenticated = localWithoutPassword;
    if (!authenticated) {
      const token = request.headers.get('Cookie')?.split(';').map(part => part.trim()).find(part => part.startsWith(cookieName+'='))?.slice(cookieName.length+1) || '';
      const [expiry, nonce, digest, extra] = token.split('.');
      if (/^\d{13}$/.test(expiry || '') && Number(expiry) > Date.now() && /^[a-f0-9-]{36}$/.test(nonce || '') && /^[a-f0-9]{64}$/.test(digest || '') && !extra) {
        const valid = await constantEqual(digest, await signature(`${expiry}.${nonce}.${env.ADMIN_PASSWORD}.${sessionMode}`, env.ADMIN_SESSION_SECRET || env.ADMIN_PASSWORD));
        authenticated = valid && (!sessions || await sessions.has(nonce, Number(expiry)));
        if (authenticated) sessionId = nonce;
      }
    }
    if (action === 'session' && request.method === 'GET') return json({ authenticated, local, sessionRevocationAvailable: Boolean(sessions), publishReady: configured, repository: `${env.GITHUB_OWNER || 'aash591'}/${env.GITHUB_REPO || 'CapoCreative'}`, branch, publicSiteUrl: env.PUBLIC_SITE_URL || (local ? `http://localhost:${env.SITE_PORT || env.PORT || 3000}` : '') });
    if (action === 'login' && request.method === 'POST') {
      const { password } = await readJSON();
      if (!localWithoutPassword && (typeof password !== 'string' || !(await constantEqual(password, env.ADMIN_PASSWORD)))) throw new APIError('Incorrect password.', 401);
      const expires = Date.now()+8*60*60*1000;
      const nonce = crypto.randomUUID();
      const value = `${expires}.${nonce}`;
      if (sessions) await sessions.create(nonce, expires);
      return json({ authenticated: true },200, { 'Set-Cookie': cookie(`${value}.${await signature(`${value}.${env.ADMIN_PASSWORD}.${sessionMode}`, env.ADMIN_SESSION_SECRET || env.ADMIN_PASSWORD || 'local-development')}`, 28800) });
    }
    if (!authenticated) throw new APIError('Please sign in.', 401);
    if (action === 'logout' && request.method === 'POST') {
      if (sessions && sessionId) await sessions.revoke(sessionId);
      return json({ authenticated: false },200, { 'Set-Cookie': cookie('',0) });
    }
    if (action === 'content' && request.method === 'GET') {
      let data, revision = null, warning;
      if (configured) {
        try {
          const ref = await github(`/git/ref/heads/${encodeURIComponent(branch)}`);
          revision = ref.object.sha;
          let file;
          try { file = await github(`/contents/capocreative/site-content.json?ref=${revision}`); }
          catch (error) {
            if (error.githubStatus !== 404) throw error;
            try { file = await github(`/contents/site-content.json?ref=${revision}`); }
            catch (legacyError) {
              if(legacyError.githubStatus!==404)throw legacyError;
              file=await github(`/contents/capocreative/content/site.json?ref=${revision}`);
            }
            warning = 'Publish a full export to write the website into capocreative/ in the shared repository.';
          }
          data = validateContent(JSON.parse(decodeBase64(file.content)));
        } catch (error) {
          if (![404,409].includes(error.githubStatus)) throw error;
          warning = options.sourceManifest ? 'This repository is ready for a full-site publish. The dashboard will upload the static HTML, images, fonts, and styles when you click Publish.'
            : `${error.message} You can edit and preview a draft using this site's bundled content.`;
          data = validateContent(JSON.parse(await options.asset('/content/site.json')));
        }
      } else {
        data = validateContent(JSON.parse(await options.asset('/content/site.json')));
      }
      let workspaceBrandImport;
      if(local && options.workspaceBrandImport){
        const imported=await options.workspaceBrandImport();
        if(imported && typeof imported.id==='string' && Array.isArray(imported.brands))workspaceBrandImport={id:imported.id,brands:validateContent({...data,brands:imported.brands}).brands};
      }
      return json({ data, revision, publishReady: configured && (!warning || Boolean(options.sourceManifest)), requiresFullPublish: Boolean(warning), ...(warning ? {warning} : {}), ...(workspaceBrandImport?{workspaceBrandImport}:{}) });
    }
    if (action === 'local-preview' && request.method === 'POST') {
      if (!local || !options.onLocalPreview) throw new APIError('Local preview is unavailable on this server.',404);
      const {data:input}=await readJSON();
      const data=validateContent(input,{draft:true});
      const html=renderSite(await options.asset('/templates/home.html'),data,{draft:true});
      await options.onLocalPreview(data,html);
      return json({updated:true});
    }
    if (action === 'preview' && request.method === 'POST') {
      const { data } = await readJSON();
      let html = renderSite(await options.asset('/templates/home.html'), data, { draft: true });
      if(local && options.onLocalPreview)await options.onLocalPreview(validateContent(data,{draft:true}),html);
      const publicSite = env.PUBLIC_SITE_URL || (local ? `http://localhost:${env.SITE_PORT || env.PORT || 3000}/` : '');
      if (publicSite) {
        const base = new URL(publicSite);
        if (['https:','http:'].includes(base.protocol)) html = html.replace(/src="(assets\/uploads\/[^\"]+)"/g,(_match,relative)=>`src="${escapeHTML(new URL(relative,base.href.endsWith('/')?base.href:base.href+'/').href)}"`);
      }
      return json({ html: html.replace('<head>', '<head><base href="/">') });
    }
    if (action.startsWith('publish/') && request.method === 'POST') {
      if (!configured) throw new APIError('GitHub publishing is not connected. Set the backend GitHub settings first.', 503);
      const secret = env.ADMIN_SESSION_SECRET || env.ADMIN_PASSWORD || (local ? 'local-development' : '');
      const result = await publishAction(action, await readJSON(), {
        github, asset: options.asset, sourceManifest: options.sourceManifest, sourceFile: options.sourceFile,
        onUpload: options.onUpload,
        sign: value => signature(value, secret),
        verify: async (value, digest) => constantEqual(digest, await signature(value, secret)),
        repository: `${env.GITHUB_OWNER}/${env.GITHUB_REPO}`, branch,
      });
      if (action === 'publish/commit' && options.onPublished) {
        try { await options.onPublished(result.data); }
        catch { result.message += ' GitHub was updated, but the local preview could not be refreshed. Restart the admin to retry the preview.'; }
      }
      return json(result);
    }
    throw new APIError('Not found.',404);
  } catch (error) {
    return json({ error: error instanceof APIError || error instanceof Error && !error.status ? error.message : 'The request could not be completed.' }, error.status || 400);
  }
}
