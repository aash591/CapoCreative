import { prepareUploads, renderSite } from './content.mjs';

function publishError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}
export function encodeBytes(bytes) {
  let value = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) value += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  return btoa(value);
}
const decodeBytes = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const textBytes = value => new TextEncoder().encode(value);
export async function gitBlobSHA(bytes) {
  const prefix = textBytes(`blob ${bytes.length}\0`);
  const payload = new Uint8Array(prefix.length + bytes.length);
  payload.set(prefix); payload.set(bytes, prefix.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', payload))].map(n => n.toString(16).padStart(2, '0')).join('');
}

export async function publishAction(action, body, options) {
  const { github, asset, sourceManifest, sourceFile, sign, verify, repository, branch } = options;
  const currentHead = async () => (await github(`/git/ref/heads/${encodeURIComponent(branch)}`)).object.sha;
  const generated = async (plan, path) => {
    if (path === 'capocreative/content/site.json') return textBytes(JSON.stringify(plan.data, null, 2) + '\n');
    if (path === 'capocreative/index.html') return textBytes(renderSite(await asset('/templates/home.html'), plan.data));
    return null;
  };
  const readPlan = async token => {
    if (typeof token !== 'string' || token.length > 500000) throw publishError('Invalid publication plan.');
    const [payload, digest, extra] = token.split('.');
    if (!payload || !digest || extra || !(await verify(payload, digest))) throw publishError('Invalid publication plan. Please start Publish again.', 403);
    let plan;
    try { plan = JSON.parse(new TextDecoder().decode(decodeBytes(payload))); } catch { throw publishError('Invalid publication plan.'); }
    if (plan.expires < Date.now()) throw publishError('This publication expired. Start Publish again.', 409);
    if (plan.repository !== repository || plan.branch !== branch) throw publishError('The publishing destination changed. Start Publish again.', 409);
    return plan;
  };

  if (action === 'publish/plan') {
    const { data, uploads } = await prepareUploads(body.data);
    if (body.revision !== null && !/^[a-f0-9]{40}$/.test(body.revision || '')) throw publishError('Reload published content before publishing.',409);
    const full = body.fullSite === true;
    if (full && (!sourceManifest || !sourceFile)) throw publishError('Full-site publishing is unavailable. Rebuild and restart the server.', 503);
    const manifest = full ? await sourceManifest() : [];
    const files = new Map(manifest.map(file => [file.path, file]));
    const overlay = { data };
    for (const path of ['capocreative/content/site.json', 'capocreative/index.html']) {
      const bytes = await generated(overlay, path);
      files.set(path, { path, size: bytes.length, sha: await gitBlobSHA(bytes), source: 'generated' });
    }
    for (const [path, base64] of uploads) {
      const bytes = decodeBytes(base64), file = `capocreative/${path}`;
      files.set(file, { path: file, size: bytes.length, sha: await gitBlobSHA(bytes), source: 'upload' });
    }
    if (files.size > 2000) throw publishError('A publication can include up to 2,000 files.');
    let head, initialized = false;
    try { head = await currentHead(); }
    catch (error) {
      if (error.githubStatus !== 409 || !full || body.revision) throw error;
      // GitHub requires an initial commit before the Git database APIs accept blobs.
      // Only initialize after the whole publication has passed validation.
      await github('');
      const initial = await github('/contents/.capo-initialized', 'PUT', {
        message: 'Initialize Capo website repository', branch,
        content: encodeBytes(textBytes('Initialized by Capo Website Studio. Full site publication follows.\n')),
      });
      head = initial.commit.sha; initialized = true;
    }
    if (!initialized && head !== body.revision) {
      let initializing = false;
      if (full && body.revision === null) {
        try { await github(`/contents/capocreative/content/site.json?ref=${head}`); }
        catch (error) { if (error.githubStatus === 404) initializing = true; else throw error; }
      }
      if (!initializing) throw publishError('The repository changed since editing began. Reload published content before publishing.', 409);
    }
    const parent = await github(`/git/commits/${head}`);
    const remote = await github(`/git/trees/${parent.tree.sha}?recursive=1`);
    if (remote.truncated) throw publishError('The repository tree is too large to verify safely.', 409);
    const existing = new Map(remote.tree.filter(entry => entry.type === 'blob').map(entry => [entry.path, entry.sha]));
    const pending = [...files.values()].filter(file => existing.get(file.path) !== file.sha);
    const plan = { version: 1, repository, branch, base: head, tree: parent.tree.sha, full, initialized,
      expires: Date.now() + 30 * 60 * 1000, data, files: pending };
    const payload = encodeBytes(textBytes(JSON.stringify(plan)));
    return { token: `${payload}.${await sign(payload)}`, files: pending.map(({path,size}) => ({path,size})),
      totalFiles: files.size, skippedFiles: files.size - pending.length, initialized,
      uploads: Object.fromEntries([...uploads].map(([path,content]) => [`capocreative/${path}`, content])) };
  }

  const plan = await readPlan(body.token);
  if (action === 'publish/upload') {
    if (!Array.isArray(body.paths) || body.paths.length < 1 || body.paths.length > 3 || new Set(body.paths).size !== body.paths.length) {
      throw publishError('Upload between one and three distinct files in each batch.');
    }
    const uploaded = [];
    for (const path of body.paths) {
      const file = plan.files.find(file => file.path === path);
      if (!file) throw publishError('This file is not included in the publication plan.', 403);
      let bytes = await generated(plan, path);
      if (!bytes) {
        if (file.source === 'upload') {
          const value = body.uploads?.[path];
          if (typeof value !== 'string' || value.length > 3000000) throw publishError('The selected image is missing or too large.');
          bytes = decodeBytes(value);
        } else {
          if (!sourceFile) throw publishError('The site source bundle is unavailable.', 503);
          bytes = await sourceFile(path);
        }
      }
      if (bytes.length !== file.size || await gitBlobSHA(bytes) !== file.sha) throw publishError('A source file changed during publication. Start Publish again.', 409);
      const blob = await github('/git/blobs', 'POST', { content: encodeBytes(bytes), encoding: 'base64' });
      if (blob.sha !== file.sha) throw publishError('GitHub returned an unexpected file hash. Publication stopped.', 502);
      uploaded.push(path);
    }
    return { uploaded };
  }
  if (action === 'publish/commit') {
    if (await currentHead() !== plan.base) throw publishError('The branch changed while files were uploading. Reload before publishing. No files were overwritten.', 409);
    if (!plan.files.length) return { data: plan.data, revision: plan.base, message: 'GitHub already has this version. No new commit was needed.' };
    const tree = await github('/git/trees', 'POST', { base_tree: plan.tree,
      tree: plan.files.map(({path,sha}) => ({path,sha,mode:'100644',type:'blob'})) });
    const commit = await github('/git/commits', 'POST', { message: plan.full ? 'Publish complete Capo website and assets' : 'Publish Capo website content', tree: tree.sha, parents: [plan.base] });
    await github(`/git/refs/heads/${encodeURIComponent(branch)}`, 'PATCH', { sha: commit.sha, force: false });
    return { data: plan.data, revision: commit.sha, filesPublished: plan.files.length,
      commitUrl: `https://github.com/${repository}/commit/${commit.sha}`,
      message: `Published ${plan.files.length} files to GitHub. Cloudflare will deploy this commit when Git integration is connected.` };
  }
  throw publishError('Publication endpoint not found.', 404);
}
