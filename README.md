# Homelight Archive

The site at [homelightarchive.com](https://homelightarchive.com): a home page,
a catalog of **games** and one of **tools**, and **one login** that works in
all of them.

- **Home page** (`/`): the original bouncing-ball background, with links to
  Games and Tools. Balls grow in, fly about at their own speeds and shrink
  away when they collide. Click one to speed it up.
- **Catalogs** (`/games/`, `/tools/`): searchable cards built from each
  folder's `catalog.json`, replacing Apache's "Index of /games" page.
- **Accounts** (`/account/`): sign in, create an account, change your display
  name or password, sign out everywhere, delete the account.
- **Site bar** (`<hla-bar>`): home link, Games, Tools and the account menu.
  Any game or tool can add it with one script tag.
- **Saved data**: games and tools without a server can save JSON per user
  (settings, progress, high scores) under the same login.

Light and dark themes follow the system setting. People who prefer reduced
motion see still balls instead of moving ones.

## Run it locally

Needs Node.js 20.12 or newer.

```powershell
npm install
npm run dev
```

Open http://localhost:4100. In development the account service also serves
`public/`, so the whole site runs on one port. Accounts are stored in
`server/data/hla.db` (SQLite), created on first run. Delete it to start over.

```powershell
npm test
```

runs the account service tests.

## Layout

```
public/                  the web root (Apache's DocumentRoot)
  index.html, .css, .js  home page
  games/                 index.html + catalog.json; each game is a cloned repo here
  tools/                 index.html + catalog.json; each tool is a cloned repo here
  account/               sign-in and account settings
  shared/
    hla.js               login API, saved-data API and <hla-bar>
    hla.css              site styles for the pages above
    balls.js             the bouncing-ball background
    catalog.js           renders a catalog.json
  404.html, .htaccess
server/                  account service: Express 5 + better-sqlite3
scripts/catalog.js       checks catalogs against the folders on disk
deploy/                  Apache site config and systemd unit
```

## Adding a game or tool

Games and tools are separate repos. This repo ignores everything inside
`public/games/*/` and `public/tools/*/`, so a clone there stays its own repo.

1. Clone it into place:

   ```powershell
   git clone https://github.com/AkionQuazson/DoubleDown public/games/DoubleDown
   ```

2. Give it a card. Either edit `public/games/catalog.json` by hand, or put an
   `hla.json` in the game's repo and run `npm run catalog:add`:

   ```json
   {
     "name": "Double Down",
     "description": "One or two sentences for the card.",
     "tags": ["cards", "local multiplayer"],
     "status": "ready",
     "account": "optional",
     "color": "#9a3412",
     "thumbnail": "/games/DoubleDown/thumb.png"
   }
   ```

   | Field | Values |
   |---|---|
   | `status` | `ready`, `beta` (badge) or `coming-soon` (badge, not linked) |
   | `account` | `none`, `optional` ("Saves with your account") or `required` ("Needs an account") |
   | `thumbnail` | optional; 16:9. Without one the card gets generated ball art in `color` |

   `npm run catalog` lists folders that have no card and cards that have no
   folder. Order in `catalog.json` is the order on the page.

3. On the server, `git pull` inside the game's folder updates it.

### Using the login in a game or tool

Every page on the site shares the login, because the session cookie is set
for the whole domain. Add the script, and the bar if you want it:

```html
<script src="/shared/hla.js"></script>
<hla-bar></hla-bar>   <!-- optional; add the "sticky" attribute to pin it -->
```

```js
const user = await HLA.auth.ready;       // { id, username, displayName, createdAt } or null
HLA.auth.onChange((user) => redraw());   // fires on sign-in/out, in any tab
await HLA.auth.requireUser();            // sends signed-out people to sign in, then back

// Per-user saved data: any JSON, up to 64 KB a key and 5 MB per user.
await HLA.data.set('DoubleDown', 'settings', { sound: false });
const settings = await HLA.data.get('DoubleDown', 'settings');  // undefined if none saved
await HLA.data.list('DoubleDown');                               // [{ key, bytes, updatedAt }]
await HLA.data.remove('DoubleDown', 'settings');
```

`HLA.data` needs a signed-in user; check `HLA.auth.user` first, or keep using
`localStorage` for guests. Errors are `HLA.HLAError` with a `status` and a
message you can show.

The bar draws inside a shadow root, so it won't pick up a game's CSS or
change it.

### Tools with their own server

A tool like Budgetary runs its own Node process. Its repo is cloned
**outside** `public/` (so Apache can't serve its source or database), it
serves itself under its site path, and Apache forwards that path to it
unchanged (see `deploy/homelightarchive.conf`). Its catalog entry has
`"ownServer": true`, so `npm run catalog` doesn't look for a folder.

To use the site login, its server asks this one who is signed in, passing on
only the session cookie, and caches the answer briefly:

```js
const token = /* the hla_session cookie from req.get('Cookie') */;
const res = await fetch('http://localhost:4100/api/auth/me', {
  headers: { Cookie: `hla_session=${encodeURIComponent(token)}` },
});
const { user } = await res.json();   // null when signed out
// If res has a Set-Cookie (the session was renewed), pass it on to the browser.
```

Its pages load `/shared/hla.js` for the site bar and send signed-out people
to `HLA.auth.signInUrl()`. Budgetary's `server/src/hla.js` and
`client/src/auth.jsx` are a working example. In development, a Vite app can
stand in for the whole site by forwarding every path outside its own to this
server with `changeOrigin: false` (see Budgetary's `client/vite.config.js`).

## API

All under `/api`. Responses are JSON; errors are `{ "error": "message" }`.
Every `POST`, `PUT`, `PATCH` and `DELETE` must send a JSON body (`{}` if
there's nothing to send); requests from other sites are refused.

| Method | Path | Body → response |
|---|---|---|
| GET | `/auth/me` | → `{ user }`, `user` is `null` when signed out |
| POST | `/auth/register` | `{ username, password, displayName? }` → `{ user }`, signs in |
| POST | `/auth/login` | `{ username, password }` → `{ user }` |
| POST | `/auth/logout` | `{ everywhere? }` → 204 |
| PATCH | `/auth/me` | `{ displayName }` → `{ user }` |
| POST | `/auth/password` | `{ currentPassword, newPassword }`; signs out other browsers |
| DELETE | `/auth/me` | `{ password }`; deletes the account and its saved data |
| GET | `/data/:app` | → `{ app, keys: [{ key, bytes, updatedAt }] }` |
| GET | `/data/:app/:key` | → `{ key, value, updatedAt }`, 404 if nothing saved |
| PUT | `/data/:app/:key` | `{ value }` → `{ key, value, updatedAt }` |
| DELETE | `/data/:app/:key` | → 204 |

How accounts are kept safe:

- Passwords are hashed with bcrypt. Wrong passwords and unknown usernames get
  the same message and take the same time.
- The session is a random token in an `HttpOnly`, `SameSite=Lax` cookie
  (`Secure` in production). Only its SHA-256 hash is stored. Sessions last 30
  days and renew while in use. Signing out deletes the session on the server.
- Ten wrong passwords for one username from one address, or fifty from one
  address, block sign-in there for 15 minutes. Sign-ups are limited to ten an
  hour per address.

## Deploying (Apache on Ubuntu)

The live site is Apache serving this repo's `public/`. The account service
runs beside it on port 4100, reachable only from the machine itself.

```bash
cd /var/www/homelightarchive          # this repo
git pull && npm install --omit=dev
sudo a2enmod proxy proxy_http headers
# Merge deploy/homelightarchive.conf into the site's HTTPS VirtualHost, then:
sudo apachectl configtest && sudo systemctl reload apache2
sudo cp deploy/hla-server.service /etc/systemd/system/
sudo chown -R www-data:www-data server/data 2>/dev/null || sudo install -d -o www-data -g www-data server/data
sudo systemctl daemon-reload && sudo systemctl enable --now hla-server
```

`Options -Indexes` (in the site config and `public/.htaccess`) turns off
Apache's folder listings, so `/games/` shows the catalog. Back up
`server/data/hla.db` along with the site.

Settings go in `server/.env`; see `server/.env.example`.
