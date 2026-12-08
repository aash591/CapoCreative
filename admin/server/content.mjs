export const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));

export const SOCIAL_PLATFORMS = [
  { key:'instagram', label:'Instagram', icon:'instagram.svg', width:28, height:28, placeholder:'https://www.instagram.com/yourbrand/' },
  { key:'facebook', label:'Facebook', icon:'facebook.svg', width:15, height:28, placeholder:'https://www.facebook.com/yourbrand' },
  { key:'linkedin', label:'LinkedIn', icon:'linkedin.svg', width:27, height:27, placeholder:'https://www.linkedin.com/company/yourbrand/' },
  { key:'youtube', label:'YouTube', icon:'youtube.svg', width:37, height:26, placeholder:'https://www.youtube.com/@yourbrand' },
  { key:'whatsapp', label:'WhatsApp', icon:'whatsapp.svg', width:28, height:28, inputType:'tel', placeholder:'+91 98765 43210' },
];

export function normalizeWhatsAppNumber(value) {
  if (!value.trim()) return '';
  let number=value.trim();
  if (/^https:\/\//i.test(number)) {
    const url=new URL(number);
    if(url.hostname!=='wa.me'||url.username||url.password)throw new Error('Use a WhatsApp number with country code or a https://wa.me/ link.');
    number=url.pathname.replace(/^\/|\/$/g,'');
  }
  if(!/^\+?[\d\s().-]+$/.test(number))throw new Error('Enter a valid WhatsApp number with country code.');
  number=number.replace(/\D/g,'');
  if(!/^[1-9]\d{7,14}$/.test(number))throw new Error('WhatsApp numbers need a country code and 8–15 digits.');
  return number;
}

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
  data.settings.seoTitle=text(settings.seoTitle??'', 'Search title',120,true);
  data.settings.seoDescription=text(settings.seoDescription??'', 'Search description',320,true);
  if(!data.settings.seoTitle)data.settings.seoTitle=`${data.settings.siteName} | Branding & Digital Marketing`;
  if(!data.settings.seoDescription)data.settings.seoDescription=`Build your brand with ${data.settings.siteName}. Explore branding, advertising, social media marketing, content creation and digital marketing services.`;
  const siteUrl=new URL(settings.siteUrl || 'https://capocreative.in/');
  if(siteUrl.protocol!=='https:'||siteUrl.username||siteUrl.password||siteUrl.search||siteUrl.hash||siteUrl.pathname!=='/')throw new Error('Public website URL must be an HTTPS domain without a path, query, or fragment.');
  data.settings.siteUrl=siteUrl.href;
  data.settings.contactUrl = '#contact';
  if (!/^#[a-fA-F0-9]{6}$/.test(settings.backgroundColor)) throw new Error('Choose a valid background color.');
  data.settings.backgroundColor = settings.backgroundColor;
  const social = settings.socialLinks ?? {};
  if (typeof social !== 'object' || Array.isArray(social)) throw new Error('Social links must contain platform settings.');
  data.settings.socialLinks = {};
  for (const platform of SOCIAL_PLATFORMS) {
    const item = social[platform.key] ?? {};
    if (typeof item !== 'object' || Array.isArray(item)) throw new Error(`Invalid ${platform.label} settings.`);
    if (item.enabled !== undefined && typeof item.enabled !== 'boolean') throw new Error(`The ${platform.label} toggle must be on or off.`);
    if(platform.key==='whatsapp') {
      // Older editors saved WhatsApp in url while newer ones also supplied a
      // blank number field. Preserve that entered value during migration.
      const enteredNumber=text(item.number ?? '', 'WhatsApp number',2000,true);
      const enteredURL=text(item.url ?? '', 'WhatsApp link',2000,true);
      const number=normalizeWhatsAppNumber(enteredNumber || enteredURL);
      const message=`Hi ${data.settings.siteName}, I would like to discuss a project.`;
      data.settings.socialLinks.whatsapp={number,url:number?`https://wa.me/${number}?text=${encodeURIComponent(message)}`:'',enabled:item.enabled??true};
      data.settings.contactUrl=data.settings.socialLinks.whatsapp.url || '#contact';
      continue;
    }
    const value = text(item.url ?? '', `${platform.label} link`, 2000, true);
    if (value && !/^https:\/\//i.test(value)) throw new Error(`${platform.label} requires a full HTTPS link.`);
    data.settings.socialLinks[platform.key] = { url:value ? safeURL(value) : '', enabled:item.enabled ?? true };
  }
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

export function renderSEOFiles(input) {
  const {settings}=validateContent(input);
  return {
    'robots.txt':`User-agent: *\nAllow: /\n\nSitemap: ${settings.siteUrl}sitemap.xml\n`,
    'sitemap.xml':`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${escapeHTML(settings.siteUrl)}</loc></url></urlset>\n`,
  };
}

export function renderSEOHead(settings,services) {
  const title=settings.seoTitle || `${settings.siteName} | Branding & Digital Marketing`;
  const description=settings.seoDescription || settings.description.replace(/\s+/g,' ').slice(0,160);
  const absolute=value=>new URL(value,settings.siteUrl).href;
  const image=absolute(settings.heroImage);
  const organization={ '@type':'Organization','@id':settings.siteUrl+'#organization',name:settings.siteName,url:settings.siteUrl,
    logo:absolute(settings.logo),description,knowsAbout:services.map(item=>item.title),
    sameAs:SOCIAL_PLATFORMS.filter(p=>p.key!=='whatsapp'&&settings.socialLinks[p.key].enabled&&settings.socialLinks[p.key].url).map(p=>settings.socialLinks[p.key].url) };
  const json=JSON.stringify({'@context':'https://schema.org','@graph':[organization,
    {'@type':'WebSite','@id':settings.siteUrl+'#website',url:settings.siteUrl,name:settings.siteName,inLanguage:'en',publisher:{'@id':organization['@id']}}]})
    .replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');
  return `<title>${escapeHTML(title)}</title>
  <meta name="description" content="${escapeHTML(description)}">
  <meta name="robots" content="index,follow,max-image-preview:large">
  <link rel="canonical" href="${escapeHTML(settings.siteUrl)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${escapeHTML(settings.siteName)}">
  <meta property="og:title" content="${escapeHTML(title)}">
  <meta property="og:description" content="${escapeHTML(description)}">
  <meta property="og:url" content="${escapeHTML(settings.siteUrl)}">
  <meta property="og:image" content="${escapeHTML(image)}">
  <meta property="og:image:alt" content="${escapeHTML(settings.siteName)} creative agency banner">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHTML(title)}">
  <meta name="twitter:description" content="${escapeHTML(description)}">
  <meta name="twitter:image" content="${escapeHTML(image)}">
  <meta name="twitter:image:alt" content="${escapeHTML(settings.siteName)} creative agency banner">
  <script type="application/ld+json">${json}</script>`;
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
  const brandCards = brands.map(item => {
    const image=`<img src="${escapeHTML(item.image)}" alt="${escapeHTML(item.name)}" loading="lazy" width="220" height="100" draggable="false">`;
    return `<li class="client-brand"><button class="client-brand-logo-wrap" type="button" aria-label="Show ${escapeHTML(item.name)} in color" aria-pressed="false">${image}</button>${item.url ? `<a class="client-brand-website" href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="Visit ${escapeHTML(item.name)} website">Visit website</a>` : ''}</li>`;
  });
  const brandPages=[];
  for(let index=0;index<brandCards.length;index+=9)brandPages.push(brandCards.slice(index,index+9));
  const brandHTML = brands.length ? `<section class="client-brands" id="brands" aria-labelledby="brands-title" data-brand-carousel>
    <div class="client-brands-heading"><div><p class="client-brands-eyebrow">Trusted by</p><h2 id="brands-title">${escapeHTML(settings.brandsHeading)}</h2></div>
    <a class="client-brands-work" href="#portfolio">See the work<span aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14"><path d="M5 12h14m-5-5 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></span></a></div>
    <div class="client-brands-pages" role="region" aria-label="Brand partner logo pages" tabindex="0">
      ${brandPages.map((cards,index)=>`<ul class="client-brands-page" id="brand-page-${index+1}" aria-label="Brand partners page ${index+1}" role="list">${cards.join('\n')}</ul>`).join('\n')}
    </div>
    ${brandPages.length>1?`<nav class="client-brands-dots" aria-label="Brand partner pages">${brandPages.map((_,index)=>`<button type="button" data-brand-page="${index}" aria-label="Show brand partners page ${index+1} of ${brandPages.length}" aria-controls="brand-page-${index+1}"${index===0?' aria-current="true"':''}><span></span></button>`).join('')}</nav>`:''}
    <script defer src="assets/js/brand-carousel.js"></script>
    </section>` : '';
  const socialItems = SOCIAL_PLATFORMS.filter(platform=>settings.socialLinks[platform.key].enabled && settings.socialLinks[platform.key].url)
    .map(platform=>`<a class="footer-social-media-link" href="${escapeHTML(settings.socialLinks[platform.key].url)}" aria-label="${platform.label}" target="_blank" rel="noopener noreferrer"><img class="footer-social-media-link-icon" src="assets/icons/${platform.icon}" alt="${platform.label}" width="${platform.width}" height="${platform.height}" loading="lazy" decoding="async"></a>`).join('\n');
  const socialHTML = socialItems ? `<div class="footer-social-media-links" aria-label="Social media">${socialItems}</div>` : '';
  const whatsapp=settings.socialLinks.whatsapp;
  const chatWidget=whatsapp.enabled&&whatsapp.url ? `<details class="chat-widget" open>
    <summary aria-label="Toggle WhatsApp chat"><img class="chat-open-icon" src="assets/icons/whatsapp.svg" alt="" width="30" height="30"><svg class="chat-close-icon" viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></summary>
    <div class="chat-widget-panel" role="region" aria-label="Chat with ${escapeHTML(settings.siteName)}">
      <div class="chat-widget-message"><strong>Welcome to ${escapeHTML(settings.siteName)}!</strong><p>Have any questions? We're here to help.</p></div>
      <a class="chat-widget-button" href="${escapeHTML(whatsapp.url)}" target="_blank" rel="noopener noreferrer">Chat with us</a>
    </div></details><script defer src="assets/js/chat-widget.js"></script>` : '';
  const values = { ...Object.fromEntries(Object.entries(settings).filter(([,value])=>typeof value==='string').map(([key, value]) => [key, escapeHTML(value)])), seoHead:renderSEOHead(settings,services), services: serviceHTML, brands: brandHTML, socialLinks:socialHTML, chatWidget };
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
