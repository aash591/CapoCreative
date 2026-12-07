export const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));

export function safeURL(value, { image = false, draft = false } = {}) {
  if (typeof value !== 'string' || value.length > (draft ? 3000000 : 2000)) throw new Error('Invalid URL.');
  if (!value && !image) return '';
  if (image && draft && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value)) return value;
  if (/^assets\/[a-zA-Z0-9_ /.-]+$/.test(value) && !value.split('/').includes('..')) return value;
  if (!image && /^#[a-zA-Z][\w-]*$/.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {}
  throw new Error(image ? 'Choose an image or an HTTPS image URL.' : 'Use an HTTPS URL or a section link such as #contact.');
}

export function validateContent(input, { draft = false } = {}) {
  const text = (value, name, limit, optional = false) => {
    if (typeof value !== 'string' || value.length > limit || (!optional && !value.trim())) throw new Error(`${name} is required and must be under ${limit} characters.`);
    return value.trim();
  };
  const data = { schemaVersion: 1, settings: {}, services: [], brands: [] };
  const settings = input?.settings;
  if (!settings) throw new Error('Site settings are missing.');
  for (const [key, limit] of Object.entries({ siteName: 120, description: 1000, intro: 500, about: 3000, brandsHeading: 120 })) {
    data.settings[key] = text(settings[key], key, limit);
  }
  for (const key of ['logo', 'wordmark', 'heroImage']) data.settings[key] = safeURL(settings[key], { image: true, draft });
  data.settings.contactUrl = safeURL(settings.contactUrl);
  if (!/^#[a-fA-F0-9]{6}$/.test(settings.backgroundColor)) throw new Error('Choose a valid background color.');
  data.settings.backgroundColor = settings.backgroundColor;
  for (const key of ['services', 'brands']) {
    if (!Array.isArray(input[key]) || input[key].length > 100) throw new Error(`A maximum of 100 ${key} is supported.`);
    const ids = new Set();
    data[key] = input[key].map(item => {
      const id = text(item.id, 'ID', 100);
      if (!/^[\w-]+$/.test(id) || ids.has(id)) throw new Error('Items must have unique IDs.');
      ids.add(id);
      const result = { id, [key === 'services' ? 'title' : 'name']: text(item[key === 'services' ? 'title' : 'name'], 'Name', 160),
        image: safeURL(item.image, { image: true, draft }), url: safeURL(item.url || '') };
      if (key === 'services') result.description = text(item.description, 'Description', 2000);
      return result;
    });
  }
  return data;
}

export function renderSite(template, input, options) {
  const { settings, services, brands } = validateContent(input, options);
  const serviceHTML = services.map(item => `<li class="home-services-item">
    <div class="home-services-item-content">
      <img class="home-services-item-icon" src="${escapeHTML(item.image)}" alt="" width="102" height="102" loading="lazy">
      <h3 class="home-services-item-title">${escapeHTML(item.title)}</h3>
      <p class="home-services-item-description">${escapeHTML(item.description)}</p>
      ${item.url ? `<a class="home-services-item-link" href="${escapeHTML(item.url)}" aria-label="Learn about ${escapeHTML(item.title)}"><img class="home-services-item-link-icon" src="assets/icons/home-services-item-arrow.svg" alt="" width="42" height="42"></a>` : ''}
    </div><div class="home-services-item-bottom-line"></div></li>`).join('\n');
  const brandHTML = brands.length ? `<section class="client-brands" id="brands" aria-labelledby="brands-title">
    <h2 id="brands-title">${escapeHTML(settings.brandsHeading)}</h2><div class="client-brands-grid">
    ${brands.map(item => {
      const image = `<img src="${escapeHTML(item.image)}" alt="${escapeHTML(item.name)}" loading="lazy" width="220" height="100">`;
      return `<div class="client-brand">${item.url ? `<a href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer">${image}</a>` : image}<p>${escapeHTML(item.name)}</p></div>`;
    }).join('\n')}</div></section>` : '';
  const values = { ...Object.fromEntries(Object.entries(settings).map(([key, value]) => [key, escapeHTML(value)])), services: serviceHTML, brands: brandHTML };
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!(key in values)) throw new Error(`Unknown template field: ${key}`);
    return values[key];
  });
}

export async function prepareUploads(input) {
  const data = validateContent(input, { draft: true });
  const uploads = new Map();
  const images = [[data.settings, 'logo'], [data.settings, 'wordmark'], [data.settings, 'heroImage'],
    ...data.services.map(item => [item, 'image']), ...data.brands.map(item => [item, 'image'])];
  for (const [object, key] of images) {
    if (!object[key].startsWith('data:')) continue;
    const [, mime, base64] = object[key].match(/^data:(image\/\w+);base64,(.+)$/);
    const binary = atob(base64);
    if (binary.length > 2 * 1024 * 1024) throw new Error('Each uploaded image must be 2 MB or smaller.');
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const matches = mime === 'image/png' ? bytes[0] === 137 && binary.slice(1,4) === 'PNG'
      : mime === 'image/jpeg' ? bytes[0] === 255 && bytes[1] === 216
      : mime === 'image/gif' ? binary.startsWith('GIF8')
      : mime === 'image/webp' ? binary.startsWith('RIFF') && binary.slice(8,12) === 'WEBP' : false;
    if (!matches) throw new Error('The uploaded file is not a supported image. Use PNG, JPG, WebP, or GIF.');
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join('');
    const extension = mime.split('/')[1].replace('jpeg', 'jpg');
    const file = `assets/uploads/${hash}.${extension}`;
    uploads.set(file, base64);
    object[key] = file;
  }
  if (uploads.size > 12) throw new Error('Publish at most 12 new images at a time.');
  return { data: validateContent(data), uploads };
}
