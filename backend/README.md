# CareMate backend

Node 22.5+ only. No `npm install` needed (uses the built-in SQLite).

    cd backend
    npm start          # http://localhost:3000  (serves the website and the API)
    npm test           # runs the API checks

Open the site at **http://localhost:3000**, not by double-clicking index.html.
If the server is not running the site still works on that device only and syncs once it is.

The database file is created at `backend/data/caremate.db` (schema in `schema.sql`).
Optional environment variables: `PORT`, `DB_PATH`, `SESSION_DAYS` (default 30), `CORS_ORIGIN`.

## Endpoints
`POST /api/register`, `POST /api/login`, `POST /api/logout`, `GET /api/me`, `GET /api/sync`,
`GET|PUT /api/profile`, `GET|PUT /api/plan`, `GET|PUT /api/log`, `PUT /api/log/:day`,
`GET /api/dashboard`, `GET|PUT /api/reminders`, `PUT /api/kv/:key`, `DELETE /api/data`, `DELETE /api/me`, `GET /api/health`.
Protected routes need the header `Authorization: Bearer <token>` (returned by login/register).

## Owner (admin) access
Set `ADMIN_EMAIL=you@example.com` in Render > Environment, create an account with that email, then open `/admin.html`.
Only that account can list users and view their details; every other account only ever sees its own data.

## Render notes
The free plan sleeps when idle (slow first load) and its disk is erased on redeploy. Use a paid plan with a persistent disk
(set `DB_PATH` to a path on that disk) so user accounts are kept.

## Forgot password (email code)
`POST /api/forgot`, `POST /api/reset` and `POST /api/change-password` are included. All email (reset code, contact form, dietitian question) is sent by the server with EmailJS. Setup:
1. EmailJS > Account: copy the Public Key and Private Key. In Security, allow API requests from non-browser applications and require the private key.
2. Email Template > Settings: set **To Email** to `{{to_email}}`.
3. Vercel > Environment Variables: `EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY`, `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID`. Optional: `EMAILJS_RESET_TEMPLATE_ID`.

## Forgot the admin password
Render > Environment: set `ADMIN_RESET_PASSWORD` to a new password (6+ characters). Your email must already be in `ADMIN_EMAIL`.
Save (Render redeploys), log in with that email and the new password, then **delete `ADMIN_RESET_PASSWORD`** so it is not left behind.
All sessions of that account are signed out when the password changes.

## Admin panel, blocking, free trial and subscriptions
- **Admin:** log in on the normal website with the `ADMIN_EMAIL` account and use the app like any user. Only that account sees an extra **Admin** link (website menu and profile header) that opens `/admin.html` (user count, status, profile details). Every other email never sees it.
- **Block / unblock:** open a user in the admin panel and press *Block user*. They are signed out on their next request and cannot log in until unblocked.
- **Free trial:** every new account gets 3 days (`TRIAL_DAYS`). Existing accounts get a fresh 3 days when this version first starts. The owner is never limited.
- **Subscription:** after the trial a payment screen appears. Prices and lengths are in `PLANS` in `server.js` (monthly 199, 3 months 499, yearly 1499 rupees: change as you like).
- **Your scanner:** put your UPI QR image in the website folder as **`payment-qr.png`** (next to `index.html`). Until then the screen shows an empty "Payment scanner will appear here" box. Optional: set `UPI_ID` and `UPI_NAME` in Render to show your UPI ID under the scanner.
- **Approving payments:** the user pays, types the UTR/reference and presses *I have paid*. It appears under *Payments* in the admin panel. Check it in your UPI app and press *Approve*. You can also give or remove days by hand on a user's page.

## "Incorrect email or password" on the admin page
The admin page uses the same accounts as the website. The message means that email has no account on the server (very common on Render's free plan, whose disk is erased on every deploy) or the password is wrong.
Fix: in Render > Environment set `ADMIN_EMAIL` (your email) and `ADMIN_RESET_PASSWORD` (a new password, 6+ characters), save, wait for the redeploy, then log in. The account is created (or its password reset) automatically.
On the free plan keep `ADMIN_RESET_PASSWORD` set, otherwise the account disappears at the next redeploy. With a persistent disk you can delete it after the first login.

## Log out vs Delete all my data
- **Log out:** clears this device only (the temporary copy). Any edit not yet saved is sent to the server first. Log in again with the same email and password and everything comes back from the account.
- **Delete all my data:** after a clear warning, the profile, plan, progress, reminders and PIN are erased from this device and permanently from the database (deleted rows are overwritten, `secure_delete`), and every device is signed out. The login itself still works but starts empty. If the server cannot be reached nothing is deleted and the user is told to try again.

## Reminders when the app is closed

CareMate sends **Web Push** notifications from the server, so a reminder rings even when the app or browser tab is closed.

- Works on Android (Chrome/Edge/Samsung Internet) and desktop browsers. On iPhone (iOS 16.4+) the person must first use *Share > Add to Home Screen* and open CareMate from the home screen.
- Needs **HTTPS** (Render gives this) and the person must tap **Turn on** in *Reminders > Reminders when CareMate is closed* and allow notifications.
- The server checks every 20 seconds which reminders are due, in each person's own time zone, and sends the push.
- **The server must be awake at reminder time.** Render's free plan puts the service to sleep after about 15 minutes without visitors. Use a paid always-on instance, or ping `/api/health` every 5 minutes (for example with UptimeRobot) so it stays awake.
- Keys are created automatically on first start and kept in the database. To keep them fixed, set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and optionally `VAPID_SUBJECT` (`mailto:you@example.com`).

## Keep all data after a restart (free Render plan) - IMPORTANT
Render's free plan erases the disk every time the server sleeps or restarts. Without a fix, every user, login, subscription payment and
reminder device disappears (the Admin page then shows almost nobody, and "log in again" appears). Pick ONE of these:

**A. Free: automatic backup to a private GitHub repository (built in)**
1. On github.com create a **private** repository, e.g. `caremate-data` (leave it empty, add a README so it has a branch).
2. GitHub > Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate:
   repository access = only `caremate-data`; permission **Contents: Read and write**. Copy the token.
3. Render > your service > Environment, add:
   - `BACKUP_GITHUB_REPO` = `yourname/caremate-data`
   - `BACKUP_GITHUB_TOKEN` = the token
4. Deploy. The log shows `backup: on`. From now on the database is saved within 15 seconds of every change and restored automatically at start.
   The repository MUST stay private (it holds password hashes).

**B. Paid: Persistent Disk** - mount at `/var/data` and set `DB_PATH=/var/data/caremate.db`.

## Reminders when the app is closed
The server sends them, so it must be awake. The free plan sleeps after 15 minutes without visits: create a free monitor at uptimerobot.com
(HTTP, URL `https://YOUR-APP.onrender.com/api/health`, every 5 minutes). Free plans have enough hours to run one service all month.

## Optional settings
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`: adds "Pay online"; the plan starts automatically. Turn on automatic capture in Razorpay. Try test keys first.
- `FREE_QUESTIONS`: dietitian questions a free-trial user may send (default 1, 0 = subscribers only).

## Running on Vercel instead of Render
Files used: `vercel.json`, `api/index.js`, `backend/turso.js`. Keep `package.json` settings as they are.
Vercel variables: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `NODEJS_HELPERS=0`, plus the ones you had on Render.
Keep `BACKUP_GITHUB_REPO` and `BACKUP_GITHUB_TOKEN` for the first start only, to copy existing accounts.
Phone reminders: set `CRON_SECRET` and call `/api/cron/push?key=YOUR_SECRET` every minute from a cron service.

## Security notes
- Passwords: Argon2id (needs Node 24.7+, set in package.json). Check /api/health: it should say "argon2id".
- Website login is an HttpOnly cookie (30 days, renewed while used; owner page 1 day). API clients can still use a Bearer token.
- Forgot password gives the same answer for every email. If no email arrives, look in the server logs.
- Secrets belong only in environment variables. Never commit a .env file.
- Cron: better send the header "Authorization: Bearer CRON_SECRET" than ?key= in the address.
- Owner account: registering with the ADMIN_EMAIL address is blocked. To create it, set ADMIN_RESET_PASSWORD once, redeploy, log in, then delete that variable.
