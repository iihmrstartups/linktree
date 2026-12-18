# Link page (ad-free Linktree alternative)

## What this is
A link-in-bio page for Instagram etc. with **no ads**, plus **app-opener** behaviour: when a visitor taps a link inside Instagram's in-app browser, the page pushes them out to Chrome/Safari (where they're signed in to Google) or into the native app (YouTube, WhatsApp, Spotify, Telegram).

## Architecture
```
Admin (Google Apps Script web app)  --GitHub Contents API-->  repo: config.json + assets/*
                                                                    |
Visitors  -->  GitHub Pages (index.html)  --fetch-->  config.json, assets/*
```
- **Public page:** `index.html`, served by GitHub Pages from repo `iihmrstartups-dev/links` (branch `main`, root). Live URL: https://iihmrstartups-dev.github.io/links/
- **Data:** `config.json` (profile, theme, links). Images live in `assets/`. YouTube thumbnails are hotlinked from `i.ytimg.com`, not stored.
- **Admin:** `apps-script/Code.gs` + `apps-script/Admin.html`, deployed as an Apps Script web app (Execute as: Me, Access: Only myself). It commits to the repo using a fine-grained GitHub token stored in **Script Properties**.
- Visitors never touch Apps Script. The public page must keep working even if Apps Script is down.

## Files
| File | Role |
|---|---|
| `index.html` | Public page: renders config, opener logic, `?go=<url>` redirect, `?to=<slug>` short links, `#make` opener-link maker. Has `FALLBACK_CONFIG` used if config.json fails to load. |
| `config.json` | Page content. Written by the admin. Schema below. |
| `assets/` | Uploaded logo/thumbnail images (`logo-*.png`, `thumb-*.jpg`). |
| `apps-script/Code.gs` | Server: `getInitial()`, `saveConfig(json, sha)`, `uploadImage(base64, kind)`, `sanitize_()`, GitHub API helper, `ALLOWED_EMAILS` guard, LockService on save. |
| `apps-script/Admin.html` | Admin UI: profile, logo upload, colours, button style, links (add/edit/reorder/hide/delete+undo), thumbnails (YouTube auto or upload), live phone preview, inline validation, draft restore, publish. |
| `apps-script/appsscript.json` | Manifest for clasp (V8, scopes, webapp = USER_DEPLOYING / MYSELF). |
| `_config.yml` | Excludes `apps-script/` and notes from the GitHub Pages site. |

## config.json schema
```json
{
  "profile": { "name": "", "bio": "", "logo": "assets/logo-….png | https://…", "logoStyle": "circle|plain", "website": "https?://… or empty (button under the bio)" },
  "theme":   { "background": "#rrggbb", "background2": "#rrggbb or empty", "accent": "#rrggbb", "buttonStyle": "light|solid|outline" },
  "links":   [ { "title": "", "url": "https://…|mailto:…|tel:…", "slug": "a-z0-9-", "thumbnail": "", "visible": true } ],
  "updated": "ISO date (set by server)"
}
```

## Opener logic (index.html → openSmart)
- Not in an in-app browser → normal navigation (the OS hands https links to installed apps).
- Android in-app → `intent://host/path#Intent;scheme=https;S.browser_fallback_url=…;end`.
- iOS in-app → custom app scheme if known (youtube://, whatsapp://, spotify:, tg://), then `x-safari-https://…`.
- If still on the page after ~1.8 s → bottom sheet: Try again / Open in Chrome / Copy link / Continue here, plus a pointer to the ••• menu.
- iOS escape is **not guaranteed** (Meta can block it); Android intent is reliable.

## Rules (don't break these)
- **Never commit secrets.** The GitHub token lives only in Apps Script Script Properties. The user enters it themselves; don't ask them to paste it in chat.
- **Validation lives in three places and must match:** `normalize()`/`safeUrl()`/`safeImg()` in index.html, `sanitize_()` in Code.gs, `validUrl()`/`linkErrors()` in Admin.html. Allowed links: `https?://` (the host must contain a dot), `mailto:`, `tel:`. Max 60 links. Allowed images: `assets/[A-Za-z0-9._-]+` or `https://…`. Slugs: `[a-z0-9-]{1,40}`, unique.
- Render user content with `textContent`, never `innerHTML`.
- Keep `index.html` a single static file with no build step and no dependency on Apps Script.
- The admin preview (`renderPreview` in Admin.html) mirrors the public page's rendering. Change both together.
- The repo is public: anything in config.json, assets/ and git history is public. Never put the editor's email in commit messages.
- Uploads: server checks magic bytes (PNG/JPG/WebP), max 1.5 MB. The client resizes first (logo 512 px PNG, thumbnails 1280×720 JPEG).
- `config.json` is fetched with a per-minute query string to get around the GitHub Pages CDN cache, so edits go live within about a minute.
- Admin UX follows the team's form/dashboard rules: visible labels, inline fix-it errors, 44 px targets, 16 px inputs, visible focus, toasts with undo, disabled publish while invalid/saving, empty states.
- Don't name IIHMR Startups / IIHMR Foundation / IIHMR University as owner in code or copy unless the user says so. Page content comes from config.json.
