# Portfolio

A portfolio site with a private visual editor. You place text, photos, video and embeds straight on a grid, and what you see is what visitors get.
Edit everything in `/admin` and press **Publish** to make it live. A new install opens on a starter layout with placeholder text to replace.

## How publishing to GitHub Pages works

```
your computer                                   GitHub
┌──────────────────────────┐   Push to GitHub   ┌──────────────────────────────┐
│ npm start → /admin editor │ ─────────────────▶ │ Action builds site-data/ into │
│ Publish → site-data/      │   (git push)       │ static HTML → GitHub Pages    │
└──────────────────────────┘                    └──────────────────────────────┘
```

1. Clone the repo and run the editor on your computer (below). The editor only listens on `127.0.0.1`, so nobody else can reach it.
2. Edit, **Preview**, then **Publish**. This writes the published site to `site-data/` (content + only the files it uses) and pushes it to GitHub.
3. Only the `main` branch goes live, so the editor refuses to publish from any other branch.
4. The workflow in `.github/workflows/pages.yml` builds static pages with `scripts/build.js` and deploys them. Live in about a minute.

Drafts, contact messages, version history and your password hash stay in `data/`, which is git-ignored and never leaves your computer.

**Contact form on GitHub Pages:** a static host can't receive messages. In Site settings, paste the URL of a form service
(for example Formspree) to switch the form on; leave it empty and the form is hidden on the static site.
If you later host the full app on a server (see "Deploying with a server"), the built-in inbox and spam protection are used instead.

## Run it

Requires Node.js 20 or newer.

```bash
npm install
npm start            # http://127.0.0.1:3000
```

First run: the terminal prints a **setup code**. Open `http://127.0.0.1:3000/admin`, enter the code, and choose a password (8+ characters).
Forgot the password? Run `npm run set-password` on the server.

## The editor (`/admin`)

| | |
|---|---|
| Place | Drag anything: it snaps to the columns and rows. Hold Ctrl/Cmd to place it freely. Arrow keys move by one grid step, Alt+arrows by 1 px. Exact values are in **Position**. |
| Write | Double-click text and type. Select letters to change just those. |
| Type | Typeface (33 built in, or upload your own), size, weight, leading, tracking, word space, alignment, case, italic, underline, color, hover color. Alt+Left/Right with the cursor between two letters kerns that pair. |
| Photo, video | Upload, drop onto the page, or paste. JPG, PNG, WebP, GIF up to 20 MB; MP4, WebM up to 60 MB. |
| Embed | Paste a YouTube, Vimeo or Figma link. |
| Table | Ruled rows. Double-click a cell, Tab moves on. Rows can be links and cells can start on any grid column. |
| Page | Background color, photo and tint, text color, address, search text. |
| Whole site | Typeface, colors, number of columns, row height, gap and margin. Items marked **Show on every page** are shared. |
| Phone | Stacks by itself. Switch to the phone view and drag something to arrange it by hand. |
| Every size | Pages stretch with the window. Columns, photos and large type scale together; small type stops shrinking at a readable size, wraps, and its box grows and moves what is below it. Under 640 px the phone layout takes over. |

Edits autosave to a **draft** and undo works across everything. **Settings** (`/admin/manage`) has page order, projects, media, messages, versions, contact form, web address and password.
Every publish is kept (last 20) under Versions.

### On your phone, with one link

```bash
npm run share
```

Starts the editor and prints a private link that opens it from any device with no login. **Anyone with the link can edit and publish the site**, so treat it like a password. `npm run share -- --new` makes a new link and stops the old one.
It needs [cloudflared](https://developers.cloudflare.com/tunnel/downloads/) (free, no account). The link works while the computer is awake and the command is running, and its address changes on every start.

On a phone: swipe to scroll, tap to select, drag what is selected, tap again to type.

Layout, CSS and markup for grid pages come from one file, `public/canvas.js`, used by the editor, the server and the static build. Item settings are field specs there; the server rebuilds everything from those specs (`lib/canvas.js`).
Typefaces are self-hosted in `public/fonts/` (open licenses, see `LICENSES.txt`) and only the ones in use are shipped.

## Block pages

Pages made with the first version of the editor are lists of blocks and keep working. Open one in `/admin` to move it onto the grid. The two sections below apply to them.

## Motion

- Blocks reveal as they scroll into view (rise, fade, zoom, slide, blur), with grid items and photos cascading in one after another.
- Masthead titles rise in word by word, or use a parallax background.
- Page-to-page cross-fade or slide using the browser's View Transitions (browsers without it just navigate normally).
- Hover: covers zoom gently, titles can slide in over covers, menu links underline from the left, buttons lift.
- Moving text (marquee) block, pauses on hover.
- Everything is off for visitors who set "reduce motion" on their device, and content is never hidden if JavaScript fails.

## Adding components later (animation, experimental layouts)

Everything on a page is a block, defined in one place: `lib/blocks.js`.
To add a component, add an entry with `label`, `fields` and `render`. The editor builds its form from `fields` automatically, and the server validates against them.
Rendered blocks carry `data-block="<type>"`, so client-side behaviour (scroll animation, WebGL, etc.) can be attached from `public/site.js` or a module in `public/components/`.
Styles live in `public/site.css`; theme choices arrive as CSS classes on `<body>` and the `--accent` variable.
Keep the CSP in mind: scripts and styles must be files served from this site (no inline `<script>`/`style=""`, no CDNs). Animations should respect `prefers-reduced-motion`.

## Security and privacy

- **Login**: one owner account. Password hashed with scrypt (N=2^16, r=8, p=2, per-password salt). 5 failed logins per 15 min per IP, then blocked. Setup requires a one-time code printed on the server.
- **Sessions**: random 256-bit id, server-side, `HttpOnly`, `SameSite=Strict`, scoped to `/admin`, `Secure` in production. 2 h idle / 12 h max. Changing the password signs out every device.
- **CSRF**: per-session token on every editor request, plus Origin / `Sec-Fetch-Site` checks. Login and setup forms use a double-submit token.
- **Headers** (Helmet): strict Content-Security-Policy (`'self'` only, no inline script, `frame-ancestors 'none'`), HSTS (2 years), `nosniff`, `Referrer-Policy: same-origin`, `Permissions-Policy` turning off camera/mic/location, and `noindex` + `no-store` on all admin pages.
- **Input**: every save is rebuilt server-side from a whitelist schema (unknown fields dropped, lengths capped, enums/slugs/colours checked). All text is HTML-escaped on output; links only allow `https://`, `http://`, `mailto:` and `/paths` (no `javascript:`).
- **Uploads**: file type decided by the file's bytes, not its name. SVG/HTML refused. Random file names. **EXIF/GPS location, XMP and comments are stripped** from JPG/PNG/WebP. Served with a sandbox CSP.
- **Contact form**: honeypot field, signed time token (rejects bots that submit in under 3 s or replay old forms), 5 messages/hour/IP, link-heavy messages flagged as spam. Your email address is never on the site; messages land in the editor inbox. Visitor IPs are not stored.
- **No trackers**: no analytics, no external fonts, no CDNs. Nothing on the page talks to another domain.
- **On GitHub Pages**: the editor never goes online, so there is no login page to attack. Pages serves HTTPS; the static pages carry a strict Content-Security-Policy `<meta>` tag and `Referrer-Policy: same-origin`. The build re-validates `site-data/published.json` before rendering.
- `robots.txt` blocks `/admin`. Errors never show stack traces.

## Deploying with a server (optional, instead of GitHub Pages)

The app listens on `127.0.0.1` only. Put it behind a reverse proxy that handles HTTPS, e.g. [Caddy](https://caddyserver.com):

```
yourdomain.com {
  reverse_proxy 127.0.0.1:3000
}
```

and start the app with:

```bash
NODE_ENV=production TRUST_PROXY=1 PORT=3000 npm start
```

Environment variables: `PORT` (3000), `HOST` (127.0.0.1), `DATA_DIR` (./data), `NODE_ENV=production` (secure cookies + upgrade-insecure-requests), `TRUST_PROXY` (number of proxies in front, so rate limits see real IPs), `COOKIE_SECURE` (override).

## Data and backups

Everything lives in `data/` (back this folder up): `draft.json`, `published.json`, `history/`, `media/`, `messages.json`, `auth.json` (password hash), `secret.key`. No database needed.

## Tests

```bash
npm test                         # unit tests (validation, escaping, upload sniffing)
node test/e2e-canvas.js          # grid editor → publish → static site matches the editor
node test/e2e-starter.js         # starter layout, tables, typefaces, paste and drop
node test/e2e.js                 # block tools + server browser test (see the usage note at the top of the file)
node test/e2e-static.js          # edit → publish → static build → browse, like GitHub Pages
```

## Assumptions (change any of these)

1. Single owner account; no multi-user roles.
2. Contact messages: editor inbox when running on a server; on GitHub Pages only via an optional form service you choose.
3. Sessions are in memory, so restarting the server signs you out.
4. One server process (file storage is not shared across multiple instances).
5. System font stacks only, to avoid third-party font requests.
6. Images are stored as uploaded (minus metadata); no automatic resizing.

## Your own domain (no "github" in the address)

1. Buy a domain from any registrar (Cloudflare, Porkbun, Namecheap, Squarespace Domains, GoDaddy…), about $10–15/year.
2. Optional but recommended: verify it at https://github.com/settings/pages (add the TXT record GitHub shows). This stops anyone else from claiming it on GitHub.
3. In the editor, **Site settings → Your web address**, type the domain. The card shows the exact DNS records to add:

   | Type | Name | Value |
   |---|---|---|
   | A | @ | 185.199.108.153, 185.199.109.153, 185.199.110.153, 185.199.111.153 (four records) |
   | AAAA | @ | 2606:50c0:8000::153, 2606:50c0:8001::153, 2606:50c0:8002::153, 2606:50c0:8003::153 (four records) |
   | CNAME | www | `<your-github-username>.github.io` |

   Registrar notes: in **Cloudflare** set the records to "DNS only" (grey cloud) until HTTPS is working. **Namecheap**: Advanced DNS tab, Host `@`. **Porkbun / GoDaddy / Squarespace**: DNS settings, leave the host empty or `@` for the root. Remove any "parking" or forwarding records the registrar added.
4. **Publish**, **Push to GitHub**, then run `npm run connect-domain` (add `-- --wait` to keep checking). It sets the domain on GitHub Pages and turns on "Enforce HTTPS" once the certificate is ready (minutes, up to 24 h).

With a domain set, the build always serves from the root, writes a `CNAME` file, a `sitemap.xml` with your domain, and canonical links on every page.
Source: [GitHub Docs: managing a custom domain](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site).
