# Deploying RetailGuard AI

Backend (FastAPI + SQLite + background scheduler) → **Render**.
Frontend (React/Vite) → **Vercel**.

Both steps below need your own login on each platform — nothing here
can be done on your behalf without your credentials.

## 1. Backend — Render

1. Push this repo to GitHub (already done if you're reading this from
   there).
2. Render dashboard → **New → Blueprint** → connect this repo. It
   reads `render.yaml` at the repo root automatically and creates the
   `retailguard-backend` web service on the **free** plan — no card
   required.
3. Before the first deploy finishes, set these two env vars on the
   service (Render dashboard → the service → **Environment** — they're
   marked `sync: false` in the blueprint specifically so they're never
   committed to git):
   - `RETAILGUARD_SECRET_KEY` — a long random string. Signs every
     login token; if this is ever the placeholder dev value, tokens
     are forgeable. Generate one with:
     `python -c "import secrets; print(secrets.token_hex(32))"`
   - `RETAILGUARD_FRONTEND_ORIGINS` — your Vercel URL once you have it
     (step 2 below), e.g. `https://retailguard.vercel.app`. Comma-
     separate more than one if you have preview deploys too.
4. Once live, note the backend's URL — Render names it
   `https://retailguard-backend.onrender.com` unless that's taken, in
   which case it appends a random suffix. You'll need this for the
   frontend.
5. **No persistence on this plan.** The free tier has no persistent
   disk, so the SQLite database and every uploaded/clean/error CSV
   live on Render's regular filesystem and are wiped on every restart,
   redeploy, or scale-to-zero sleep. Fine for a demo; re-seed accounts
   and re-upload sample data after any restart. To keep data between
   sessions, add a paid plan + `disk:` block back to `render.yaml` and
   set `RETAILGUARD_DATA_ROOT` to the mount path.

## 2. Frontend — Vercel

1. Vercel dashboard → **Add New → Project** → import this repo.
2. Set **Root Directory** to `frontend` (Vercel auto-detects the Vite
   framework preset once you do — build command `vite build`, output
   `dist`, nothing else to configure).
3. Add an environment variable: `VITE_API_BASE_URL` = the Render
   backend URL from step 1.4 above (e.g.
   `https://retailguard-backend.onrender.com`). See
   `frontend/.env.example` for the local-dev equivalent.
4. Deploy. Once you have the real `*.vercel.app` URL, go back to
   Render and set `RETAILGUARD_FRONTEND_ORIGINS` to it (step 1.3) —
   the backend's CORS will reject the frontend's requests until that's
   set, since only localhost is allowed by default.

## Accounts

Every demo account's password was rotated right before this repo was
prepared for deployment (the originals were short, ad-hoc test
passwords — not safe once a URL is public). New credentials were
handed to you directly in chat, not committed anywhere in this repo.

## What NOT to do

- Don't commit `RETAILGUARD_SECRET_KEY` or real passwords anywhere in
  this repo — both Render and Vercel's dashboards are the only places
  they should live.
- Don't expect data to survive a restart on the free plan — the app
  has no other durable storage, so every restart silently erases the
  database and all CSVs (this already happened once during
  development, which is how this limitation was found). Re-seed
  accounts and re-upload demo data after any redeploy or sleep cycle.
