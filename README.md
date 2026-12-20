# ClassCards

Flashcards for any class, shown on a public, read-only website. There are **no logins**: cards, classes and layouts are only added or changed through an **MCP connector** (`/mcp`), so an AI assistant (Claude, for example) can read the existing cards, copy their style and write new ones.

- **Classes**: each class (APUSH, AP Bio, Spanish…) has its own name, color, and card layout. It ships with a built-in **APUSH** class that has 219 cards (Periods 1–5).
- **Layouts** set which fields a card has and where each one shows. There are 5 built-in layouts: APUSH, Term & Definition, Vocabulary, Question & Answer, and Formula. More can be made through the connector.
- Search, section filters (from the layout's "Sections" fields), a year filter (for Date fields), and Study Mode with shuffle (← → move, Space flip, Esc close).

The original static APUSH page is kept in `legacy/index.html`.

## The MCP connector
`POST /mcp` speaks MCP (streamable HTTP, JSON-RPC, stateless). Every request needs `Authorization: Bearer <MCP_TOKEN>`.

| Tool | What it does |
|---|---|
| `list_classes`, `list_layouts` | See what exists (ids, names, card counts, layout fields) |
| `get_cards` | Read the cards of a class (by name or id), with optional `filters` like `{"period": 3}`, paged with `next_after` |
| `search_cards` | Search the text of every card, or one class |
| `create_layout`, `create_class` | Make a layout (fields + where they show) and a class that uses it |
| `add_cards` | Add up to 200 cards at once, keyed by the layout's field keys; duplicates are skipped and a bad card rejects the whole batch |
| `update_card`, `delete_card` | Fix or remove one card |

Built-in APUSH cards are read back as the same color markup that new cards are written in, so "look at how my APUSH cards are and write new ones" works directly.

Add it to Claude Code:
```bash
claude mcp add --transport http cards https://your-cards-site.example/mcp --header "Authorization: Bearer $MCP_TOKEN"
```

## Layouts
Each field has:

| Setting | Options |
|---|---|
| Type | Short text · Long text (supports color markup) · Number · Date / year |
| Shows on | Front – big · Front – small line · Back – top line ("Label: value") · Back – main text |
| Sections | Groups cards into headed sections and adds a filter (Number or Short text; up to 3) |

Color markup in long text: `**key term**` → blue, `!!core fact!!` → red, `__significance__` → purple.


## Run locally
```bash
npm install
cp .env.example .env      # fill in values (see below)
npm start                 # http://localhost:3000
```

## Settings
| Variable | Default | Purpose |
|---|---|---|
| `MCP_TOKEN` | – | Password of the `/mcp` connector, at least 32 characters. Without it the connector is off and no cards can be added. |
| `BASE_URL` | `PUBLIC_URL`, then `http://localhost:PORT` | Public address of the site |
| `DB_PATH` / `DATA_DIR` | `./data/classcards.db` | SQLite file location |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Listen address |
| `TRUST_PROXY` | `loopback, uniquelocal` | Which reverse proxies may set `X-Forwarded-For` / `X-Forwarded-Proto` (Express [`trust proxy`](https://expressjs.com/en/guide/behind-proxies.html) values: `false`, a hop count, or a comma-separated list of IPs, CIDRs or `loopback`/`linklocal`/`uniquelocal`). The default covers nginx on the same machine, Docker and a proxy or tunnel on a private network, and stops clients that connect directly from faking their address. `true` (what WebManager passes) means the same as the default, not "trust every hop". Set your proxy's address if it is elsewhere. |

> Put HTTPS in front of it for anything but localhost (Caddy, nginx, or a Cloudflare Tunnel), because the connector token travels in a header.

## Deploy with Docker / WebManager
The repo ships a `Dockerfile` and `webmanager.json`. The image listens on port `8080` and keeps the database in `/data` (`PORT=8080`, `DATA_DIR=/data`); both can be overridden. The app reads `PORT`, `HOST`, `DATA_DIR`, and `PUBLIC_URL`, all of which WebManager sets automatically. Set `MCP_TOKEN` on the app's Variables page.

To run it manually with plain Docker (the named volume keeps the database when the container is recreated):
```bash
docker build -t classcards .
docker run -p 8080:8080 -v classcards-data:/data \
  -e MCP_TOKEN=$(openssl rand -hex 32) \
  -e PUBLIC_URL=http://localhost:8080 \
  classcards
```

## Deploy in a Proxmox LXC (Debian 12 / Ubuntu 24.04)
```bash
git clone https://github.com/coolguy1333/Cards.git && cd Cards
sudo ./deploy/install-lxc.sh             # installs Node 22, copies the app to /opt/classcards, sets up the systemd service
sudo nano /opt/classcards/.env           # set BASE_URL (MCP_TOKEN is generated for you)
sudo systemctl restart classcards
journalctl -u classcards -f
```
To update, run `git pull && sudo ./deploy/install-lxc.sh`. Your `.env` and database are kept.

The database is at `/var/lib/classcards/classcards.db`. To back it up:
```bash
sqlite3 /var/lib/classcards/classcards.db ".backup '/root/classcards-$(date +%F).db'"
```

## Public API (read-only)
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/layouts` | All layouts |
| GET | `/api/classes` | All classes with card counts |
| GET | `/api/classes/:id/cards` | Cards in a class (paged, see below) |

`GET /api/classes/:id/cards` returns up to `limit` cards (default 500, max 1000) ordered by id. When there are more, the `X-Next-After` response header holds the value to pass as `?after=` for the next page.

## Upgrading from the sign-in version
Anything accounts made before is kept and becomes shared content on the first start (a copy of the old database is saved next to it as `*.before-no-signin`). The old accounts table is left untouched and unused.

## Tests
```bash
npm test     # node --test, uses a throwaway database
```

## Files
```
server.js              Express app: read-only API, static site
mcp.js                 The /mcp connector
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
