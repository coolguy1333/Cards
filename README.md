# ClassCards

Flashcards for any class. It has **Google sign-in**, a **local SQLite database**, **multiple classes**, and **custom card layouts**.

- **Classes**: each class (APUSH, AP Bio, Spanish…) has its own name, color, and card layout. It ships with a built-in **APUSH** class that has 219 cards (Periods 1–5).
- **Layouts** set which fields a card has and where each one shows. There are 5 built-in layouts: APUSH, Term & Definition, Vocabulary, Question & Answer, and Formula. You can also build your own or duplicate and change a built-in one.
- **Make and save cards**: sign in with Google, pick a class, and click **+ New card**. You get a live preview while you type. Your cards and classes are private to your account.
- Search, section filters (from the layout's "Sections" fields), a year filter (for Date fields), and Study Mode with shuffle (← → move, Space flip, Esc close).
- **Export my cards** (footer) downloads everything you made as JSON.

The original static APUSH page is kept in `legacy/index.html`.

## Layouts
Each field has:

| Setting | Options |
|---|---|
| Type | Short text · Long text (supports color markup) · Number · Date / year |
| Shows on | Front – big · Front – small line · Back – top line ("Label: value") · Back – main text |
| Sections | Groups cards into headed sections and adds a filter (Number or Short text; up to 3) |

Color markup in long text: `**key term**` → blue, `!!core fact!!` → red, `__significance__` → purple.

You can edit a layout after cards use it. Renaming or reordering fields keeps the card data. A class's layout can only be switched while the class has no cards.

## Run locally
```bash
npm install
cp .env.example .env      # fill in values (see below)
npm start                 # http://localhost:3000
```
To test without Google, run `npm run dev`, then click **Dev sign-in**. It's disabled when `NODE_ENV=production`.

## Google OAuth setup
1. Go to https://console.cloud.google.com and create or pick a project.
2. Open **APIs & Services → OAuth consent screen**. Choose External, add the scopes `openid`, `email`, and `profile`, and add yourself as a test user (or publish the app).
3. Open **Credentials → Create credentials → OAuth client ID → Web application**.
   Authorized redirect URI: `<BASE_URL>/auth/google/callback`. For example:
   `http://localhost:3000/auth/google/callback` or `https://cards.yourdomain.com/auth/google/callback`
4. Put the client ID and secret in `.env`, and set `BASE_URL` to the exact URL people use.

`ALLOWED_EMAILS` (optional) limits sign-in to a comma-separated list of accounts. `ALLOWED_DOMAINS` (optional) also lets in every account in the listed email domains, for example `school.org`. Leave both empty to allow anyone with a Google account.

Sign-in uses the authorization code flow with `state`, PKCE (S256) and an ID-token `nonce`. **Sign out** ends that account's sessions on every device.

## Settings
| Variable | Default | Purpose |
|---|---|---|
| `SESSION_SECRET` | – (random per start outside production) | Signs session cookies. Required with `NODE_ENV=production` (the Docker image and systemd unit set it): the app refuses to start without it. In development a random one is used and everyone is signed out on restart. |
| `BASE_URL` | `PUBLIC_URL`, then `http://localhost:PORT` | Public address; must match the Google redirect URI. With `https://` the session cookie is `__Host-classcards_session` (Secure); over plain http it stays `classcards_session`. Existing sessions are moved over automatically. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | – | Google sign-in (disabled without them) |
| `ALLOWED_EMAILS` | – | Accounts allowed to sign in (comma-separated) |
| `ALLOWED_DOMAINS` | – | Email domains allowed to sign in (comma-separated) |
| `MAX_USER_STORAGE_MB` | `10` | Total size of one user's cards, classes and layouts. Over the limit, users can still edit to make things smaller or delete. `0` = no limit. |
| `WRITE_LIMIT_PER_MINUTE` | `120` | Create/edit/delete requests per user per minute (per address when signed out). `0` = no limit. |
| `DB_PATH` / `DATA_DIR` | `./data/classcards.db` | SQLite file location |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Listen address |
| `TRUST_PROXY` | `loopback, uniquelocal` | Which reverse proxies may set `X-Forwarded-For` / `X-Forwarded-Proto` (Express [`trust proxy`](https://expressjs.com/en/guide/behind-proxies.html) values: `false`, a hop count, or a comma-separated list of IPs, CIDRs or `loopback`/`linklocal`/`uniquelocal`). The default covers nginx on the same machine, Docker and a proxy or tunnel on a private network, and stops clients that connect directly from faking their address. `true` (what WebManager passes) means the same as the default, not "trust every hop". Set your proxy's address if it is elsewhere. |

> Google only allows `http://` for `localhost`. For anything else, use HTTPS on a real domain, for example with Caddy, nginx, or a Cloudflare Tunnel in front of the LXC.

## Deploy with Docker / WebManager
The repo ships a `Dockerfile` and `webmanager.json`. The image listens on port `8080` and keeps the database in `/data` (`PORT=8080`, `DATA_DIR=/data`); both can be overridden. The app reads `PORT`, `HOST`, `DATA_DIR`, and `PUBLIC_URL` (used as `BASE_URL` when `BASE_URL` isn't set) — all of which WebManager sets automatically. Set `SESSION_SECRET` (required) and, to enable Google sign-in, `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, in the app's Variables page. The OAuth redirect URI is `<PUBLIC_URL>/auth/google/callback`.

To run it manually with plain Docker (the named volume keeps the database when the container is recreated):
```bash
docker build -t classcards .
docker run -p 8080:8080 -v classcards-data:/data \
  -e SESSION_SECRET=$(openssl rand -hex 32) \
  -e PUBLIC_URL=http://localhost:8080 \
  classcards
```

## Deploy in a Proxmox LXC (Debian 12 / Ubuntu 24.04)
```bash
git clone https://github.com/coolguy1333/Cards.git && cd Cards
sudo ./deploy/install-lxc.sh             # installs Node 22, copies the app to /opt/classcards, sets up the systemd service
sudo nano /opt/classcards/.env           # set BASE_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
sudo systemctl restart classcards
journalctl -u classcards -f
```
To update, run `git pull && sudo ./deploy/install-lxc.sh`. Your `.env` and database are kept.

The database is at `/var/lib/classcards/classcards.db`. To back it up:
```bash
sqlite3 /var/lib/classcards/classcards.db ".backup '/root/classcards-$(date +%F).db'"
```

## API
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/me` | – | Current user and sign-in config |
| GET / POST | `/api/layouts` | POST ✔ | List (built-in + yours) / create |
| PUT / DELETE | `/api/layouts/:id` | ✔ owner | Edit / delete (blocked while a class uses it) |
| GET / POST | `/api/classes` | POST ✔ | List / create |
| PUT / DELETE | `/api/classes/:id` | ✔ owner | Edit / delete (deletes its cards) |
| GET / POST | `/api/classes/:id/cards` | POST ✔ | Cards in a class (paged, see below) / add a card |
| PUT / DELETE | `/api/cards/:id` | ✔ owner | Edit / delete a card |
| GET | `/api/export` | ✔ | Your layouts, classes, and cards as JSON (streamed) |

`GET /api/classes/:id/cards` returns up to `limit` cards (default 500, max 1000) ordered by id. When there are more, the `X-Next-After` response header holds the value to pass as `?after=` for the next page. Write requests over the rate limit get `429` with `Retry-After`; writes past the storage limit get `413`.

## Tests
```bash
npm test     # node --test, uses a throwaway database
```

## Files
```
server.js              Express app: Google OAuth, sessions, API
db.js                  SQLite schema and migrations, built-in layouts, APUSH seed
test/                  node --test suite
seed/apush-cards.json  Built-in APUSH cards
public/                index.html, app.js, style.css
deploy/                install-lxc.sh, classcards.service
legacy/index.html      Original static APUSH page
```

## Releases
Versions (`vMAJOR.MINOR.PATCH`) and `CHANGELOG.md` are made automatically by [release-please](https://github.com/googleapis/release-please):
- Start every commit message and PR title with `fix:` (patch) or `feat:` (minor); use `feat!:` for a breaking change. Other types (`docs:`, `chore:`, `ci:`, `test:`, `refactor:`…) don't make a release.
- Merge PRs with a **merge commit** (not squash), so every commit is counted.
- release-please keeps one open release PR with the next version and changelog. Merge it to ship: that updates `package.json`, tags `vX.Y.Z` and publishes the GitHub release.
