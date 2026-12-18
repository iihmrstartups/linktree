/**
 * Link page admin — Google Apps Script backend.
 *
 * Saves your link page (config.json) and images (assets/…) straight into your GitHub repo.
 * The public page on GitHub Pages reads those files; visitors never touch this script.
 *
 * SETUP (Project Settings → Script properties):
 *   GITHUB_TOKEN    fine-grained token, only this repo, "Contents: Read and write"
 *   GITHUB_REPO     e.g.  iihmrstartups-dev/links
 *   GITHUB_BRANCH   optional, default "main"
 *   PAGE_URL        optional, default https://<owner>.github.io/<repo>/
 *   ALLOWED_EMAILS  optional, comma-separated Google accounts allowed to edit
 *
 * DEPLOY: Deploy → New deployment → Web app → Execute as: Me → Who has access: Only myself.
 */

const CONFIG_PATH = 'config.json';
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Admin')
    .setTitle('Link page admin')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/* ---------------- called from the admin page ---------------- */

function getInitial() {
  const me = guard_();
  const c = settings_();
  const res = gh_('GET', CONFIG_PATH);
  if (res.code === 404) checkRepo_();   // tells "no config.json yet" apart from "wrong repo"
  if (res.code === 404) return { config: null, sha: null, pageUrl: c.pageUrl, repo: c.repo, user: me };
  if (res.code !== 200) throw new Error(ghError_(res, 'read your page'));
  const text = Utilities.newBlob(Utilities.base64Decode(res.data.content.replace(/\s/g, ''))).getDataAsString('UTF-8');
  let config;
  try { config = JSON.parse(text); } catch (e) { throw new Error('config.json in your repo is not valid JSON. Fix or delete it on GitHub, then reload.'); }
  return { config: sanitize_(config), sha: res.data.sha, pageUrl: c.pageUrl, repo: c.repo, user: me };
}

function saveConfig(configJson, sha) {
  guard_();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('Someone else is publishing right now. Try again in a few seconds.');
  try {
    const clean = sanitize_(JSON.parse(configJson));
    clean.updated = new Date().toISOString();
    const body = {
      message: 'Update link page',   // no email here: the repo's history is public
      content: Utilities.base64Encode(JSON.stringify(clean, null, 2) + '\n', Utilities.Charset.UTF_8),
      branch: settings_().branch
    };
    if (sha) body.sha = sha;
    const res = gh_('PUT', CONFIG_PATH, body);
    if (res.code === 409 || (res.code === 422 && /sha/i.test(JSON.stringify(res.data || {})))) {
      throw new Error('Your page was changed somewhere else (on GitHub or in another tab). Reload this admin page to get the latest version, then redo your edit.');
    }
    if (res.code !== 200 && res.code !== 201) throw new Error(ghError_(res, 'publish'));
    return { sha: res.data.content.sha, updated: clean.updated, config: clean };
  } finally {
    lock.releaseLock();
  }
}

/** base64: image data without the "data:...;base64," prefix. kind: "logo" or "thumb". */
function uploadImage(base64, kind) {
  guard_();
  const bytes = Utilities.base64Decode(String(base64 || ''));
  if (!bytes.length) throw new Error('That image is empty.');
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error('That image is too large (over 1.5 MB) even after resizing. Try a smaller one.');
  const ext = sniffImage_(bytes);
  if (!ext) throw new Error('Only PNG, JPG or WebP images can be uploaded.');
  const safeKind = kind === 'logo' ? 'logo' : 'thumb';
  const name = 'assets/' + safeKind + '-' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMdd-HHmmss') +
               '-' + Math.random().toString(36).slice(2, 6) + '.' + ext;
  const res = gh_('PUT', name, {
    message: 'Add image ' + name,
    content: Utilities.base64Encode(bytes),
    branch: settings_().branch
  });
  if (res.code !== 201 && res.code !== 200) throw new Error(ghError_(res, 'upload the image'));
  return name;
}

/* ---------------- helpers ---------------- */

function settings_() {
  const p = PropertiesService.getScriptProperties().getProperties();
  if (!p.GITHUB_TOKEN || !p.GITHUB_REPO) {
    throw new Error('SETUP: Add GITHUB_TOKEN and GITHUB_REPO under Project Settings → Script properties, then reload.');
  }
  const repo = p.GITHUB_REPO.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\/$/, '').replace(/\.git$/, '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new Error('SETUP: GITHUB_REPO should look like owner/repo, e.g. iihmrstartups-dev/links. Fix it under Project Settings → Script properties, then reload.');
  }
  const [owner, name] = repo.split('/');
  const pageUrl = (p.PAGE_URL || ('https://' + owner.toLowerCase() + '.github.io/' + name + '/')).trim();
  return {
    token: p.GITHUB_TOKEN.trim(),
    repo: repo,
    branch: (p.GITHUB_BRANCH || 'main').trim(),
    pageUrl: pageUrl.replace(/\/*$/, '/')   // image paths are added to this, so it must end in "/"
  };
}

/** Returns the signed-in email. Blocks anyone not in ALLOWED_EMAILS when that property is set. */
function guard_() {
  const me = (Session.getActiveUser().getEmail() || '').toLowerCase();
  const list = (PropertiesService.getScriptProperties().getProperty('ALLOWED_EMAILS') || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(String);
  if (list.length && list.indexOf(me) === -1) {
    throw new Error('Your Google account (' + (me || 'unknown') + ') is not allowed to edit this page.');
  }
  return me;
}

function gh_(method, path, body) {
  const c = settings_();
  let url = '/contents/' + path.split('/').map(encodeURIComponent).join('/');
  if (method === 'GET') url += '?ref=' + encodeURIComponent(c.branch);
  return api_(method, url, body);
}

function checkRepo_() {
  const c = settings_();
  const res = api_('GET', '/branches/' + encodeURIComponent(c.branch));
  if (res.code === 404) {
    const repo = api_('GET', '');
    if (repo.code !== 200) throw new Error(ghError_(repo, 'find your repo'));
    throw new Error('Your repo has no branch called "' + c.branch + '". Check GITHUB_BRANCH.');
  }
  if (res.code !== 200) throw new Error(ghError_(res, 'read your repo'));
}

function api_(method, path, body) {
  const c = settings_();
  const url = 'https://api.github.com/repos/' + c.repo + path;
  const opts = {
    method: method.toLowerCase(),
    headers: {
      Authorization: 'Bearer ' + c.token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    muteHttpExceptions: true
  };
  if (body) { opts.contentType = 'application/json'; opts.payload = JSON.stringify(body); }
  const res = UrlFetchApp.fetch(url, opts);
  let data = null;
  try { data = JSON.parse(res.getContentText()); } catch (e) {}
  return { code: res.getResponseCode(), data: data };
}

function ghError_(res, action) {
  console.error('GitHub ' + res.code + ' while trying to ' + action + ': ' + JSON.stringify(res.data));
  if (res.code === 401) return 'GitHub rejected the token (it may be wrong or expired). Make a new token and update GITHUB_TOKEN.';
  if (res.code === 403) return 'The token isn\'t allowed to ' + action + '. Give it "Contents: Read and write" on this repo.';
  if (res.code === 404) return 'Repo not found. Check GITHUB_REPO and that the token has access to this repo.';
  return 'GitHub couldn\'t ' + action + ' (error ' + res.code + '). Try again in a minute.';
}

function sniffImage_(b) {
  const u = i => b[i] & 255;
  if (u(0) === 0x89 && u(1) === 0x50 && u(2) === 0x4E && u(3) === 0x47) return 'png';
  if (u(0) === 0xFF && u(1) === 0xD8 && u(2) === 0xFF) return 'jpg';
  if (u(0) === 0x52 && u(1) === 0x49 && u(2) === 0x46 && u(3) === 0x46 &&
      u(8) === 0x57 && u(9) === 0x45 && u(10) === 0x42 && u(11) === 0x50) return 'webp';
  return null;
}

/** Same rules as the public page: anything that doesn't pass is dropped, never published. */
function sanitize_(c) {
  c = c || {};
  const str = (v, max) => (typeof v === 'string' ? v : '').trim().slice(0, max);
  const hex = v => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) ? v : '';
  const img = v => { v = str(v, 500); return (/^assets\/[A-Za-z0-9._-]+$/.test(v) || /^https:\/\/[^\s"'<>]+$/.test(v)) ? v : ''; };
  const url = v => { v = str(v, 2000); return /^(https?:\/\/[^\s"'<>\/?#]+\.[^\s"'<>]+|(mailto|tel):[^\s"'<>]+)$/i.test(v) ? v : ''; };
  const p = c.profile || {}, t = c.theme || {};
  const seen = Object.create(null);
  const links = (Array.isArray(c.links) ? c.links : []).slice(0, 60).map(l => {
    l = l || {};
    let slug = str(l.slug, 40).toLowerCase();
    if (!/^[a-z0-9-]{1,40}$/.test(slug) || seen[slug]) slug = '';
    if (slug) seen[slug] = true;
    return { title: str(l.title, 120), url: url(l.url), slug: slug, thumbnail: img(l.thumbnail), visible: l.visible !== false };
  }).filter(l => l.title && l.url);
  return {
    profile: { name: str(p.name, 80), bio: str(p.bio, 300), logo: img(p.logo), logoStyle: p.logoStyle === 'plain' ? 'plain' : 'circle',
               website: /^https?:/i.test(url(p.website)) ? url(p.website) : '' },
    theme: {
      background: hex(t.background) || '#f6f7fb',
      background2: hex(t.background2),
      accent: hex(t.accent) || '#2f6df6',
      buttonStyle: ['light', 'solid', 'outline'].indexOf(t.buttonStyle) > -1 ? t.buttonStyle : 'light'
    },
    links: links
  };
}
