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
`POST /api/forgot`, `POST /api/reset` and `POST /api/change-password` are included. The 6-digit code is emailed to the user's own address.

**Option A (recommended, works on Render free): Brevo**
1. Make a free account at brevo.com > Senders, domains & dedicated IPs > Senders > add and verify the email you want codes to come from.
2. SMTP & API > API Keys > create a key.
3. Render > Environment: `BREVO_API_KEY` = the key, `MAIL_FROM` = the verified sender email (optional `MAIL_FROM_NAME`). Redeploy.

**Option B: EmailJS** (used if the Brevo variables are not set). Tick Account > Security > "Allow EmailJS API for non-browser applications" and set the template's **To Email** to `{{to_email}}`; otherwise the code goes to the template's fixed address and not to the user.

The Render logs say what happened: "emailed to ... via Brevo", "no account has this email", or why the provider refused.

## Forgot the admin password
Render > Environment: set `ADMIN_RESET_PASSWORD` to a new password (6+ characters). Your email must already be in `ADMIN_EMAIL`.
Save (Render redeploys), log in with that email and the new password, then **delete `ADMIN_RESET_PASSWORD`** so it is not left behind.
All sessions of that account are signed out when the password changes.
