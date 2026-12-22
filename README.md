# Dinner Droid

[![Tests](https://github.com/jdreid5/dinner-droid/actions/workflows/test.yml/badge.svg)](https://github.com/jdreid5/dinner-droid/actions/workflows/test.yml)

Dinner Droid is a full-stack meal-planning web application for browsing recipes, building weekly meal plans, and generating supermarket-ready shopping lists.

**Live site:** [https://dinnerdroid.vercel.app](https://dinnerdroid.vercel.app)

## Features

- **Recipe Browsing & Search** — Browse recipes or search across titles and ingredients using typo-tolerant, prefix-enabled Typesense search (with title matches weighted above ingredient matches). Recipe detail pages display cook times, numbered cooking steps, per-portion nutritional information (calories, protein, carbohydrate, fat, fibre, and salt), and an interactive portion selector (1–5 portions) that scales ingredient quantities while separating pantry staples.
- **Meal Planning** — Create meal plans with optional notes by searching recipes in the plan builder or adding recipes directly from recipe cards and detail pages. In-progress drafts persist in browser `localStorage` across navigation, and saved plans can be viewed, reviewed from the home page, or deleted.
- **Shopping Lists & Supermarket Integration** — Generate an aggregated shopping list from any meal plan with live portion scaling (1–10 portions). Ingredients are split into main shopping items and pantry staples, with checkboxes for tracking progress, a toggle to hide pantry items, CSV export, and plain-text copy or native Web Share support. A **Shop at Tesco** mode adds a checked-item progress indicator and per-ingredient Tesco search links built from normalized ingredient names (stripping quantities, units, and preparation qualifiers). Underlying retailer utilities and database models (`Retailer`, `RetailerProduct`, `UserProductChoice`) are structured to support additional UK supermarkets.
- **Accounts & Favourites** — Email/password registration and login using Argon2 password hashing and HTTP-only database-backed `SameSite=Lax` session cookies (`Secure` in production, proxied same-origin via Next.js `/api/*` rewrites). To prevent email enumeration, `POST /api/auth/signup` always hashes the submitted password and returns an identical `202` response without setting a session cookie whether or not the email is already registered; users then sign in via `/login`. Auth endpoints (`/api/auth/login` and `/api/auth/signup`) are rate-limited per IP. Authenticated users can save and manage favourite recipes alongside their personal meal plans.
- **Responsive & Installable UI** — Light, dark, and system theme switching, responsive mobile navigation, and a web app manifest for installability.

## Tech Stack

- **Frontend (`frontend/`)**: Next.js 16 (App Router, React 19, React Compiler), TypeScript, Tailwind CSS v4 — hosted on **Vercel**
- **Backend (`backend/`)**: Node.js 22, Express 5, TypeScript, Prisma ORM, SQLite, Argon2 — hosted on **Fly.io**
- **Search (`backend/search/`)**: Typesense (v27.1) — run locally via Docker Compose and in production on **Fly.io**
- **Testing & CI**: Vitest with V8 coverage, automated via GitHub Actions

## Project Structure

```text
dinner-droid/
├── .github/workflows/   # CI test suite and Fly.io backend deployment workflows
├── backend/             # Express API, Prisma schema & migrations, Typesense search, retailer utilities
├── frontend/            # Next.js App Router frontend
├── docker-compose.yml   # Local Typesense service
└── package.json         # Root local development scripts
```

## Local Setup

### Prerequisites

- Node.js 22+ and npm
- Docker (for running Typesense locally)

### 1. Install dependencies

Install dependencies at the repository root (for running services concurrently), in `backend/`, and in `frontend/`:

```bash
npm install
cd backend && npm install
cd ../frontend && npm install
```

### 2. Configure environment variables

Create `backend/.env` from `backend/.env.example` and populate the variables listed in [Environment Variables](#environment-variables). If the frontend needs to target a non-default backend URL, configure the frontend variables in `frontend/.env.local`.

### 3. Set up the database

From `backend/`, run Prisma migrations to initialize the local SQLite schema and generate the Prisma client:

```bash
cd backend
npm run prisma:migrate
```

> **Note on relative `DATABASE_URL` paths (Prisma 7):** With Prisma 7, relative SQLite paths in `DATABASE_URL` resolve relative to `backend/prisma.config.ts` (for Prisma CLI commands) and the process working directory (for the runtime SQLite driver adapter), rather than relative to `backend/prisma/schema.prisma`. For example, `DATABASE_URL="file:./dev.db"` resolves to `backend/dev.db` (not `backend/prisma/dev.db`). To store the local dev database at `backend/prisma/dev.db`, set `DATABASE_URL="file:./prisma/dev.db"` (as in `backend/.env.example`) and run backend commands from `backend/`. Absolute paths such as `file:/data/dev.db` in production are unaffected.

### 4. Start the development environment

From the repository root, start Typesense, the backend API, and the Next.js frontend together:

```bash
npm run dev
```

Or run each service separately:

```bash
# Start Typesense (from repository root)
npm run dev:typesense

# Start backend API (from backend/)
npm run dev

# Start frontend (from frontend/)
npm run dev
```

### 5. Index recipes in Typesense

To create or rebuild the Typesense search index from the database, run:

```bash
cd backend
npm run search:reindex
```

## Environment Variables

Configure the following environment variables as appropriate for your environment.

### Backend (`backend/.env` / Fly.io)

| Name | Purpose |
| --- | --- |
| `DATABASE_URL` | SQLite database connection string used by Prisma |
| `PORT` | HTTP port the Express server listens on |
| `NODE_ENV` | Runtime mode (enables proxy trust and `Secure` `SameSite=Lax` session cookies in production) |
| `TRUST_PROXY` | Optional non-negative integer hop count for Express `trust proxy` (defaults to `1` in production / on Fly.io) |
| `PROXY_SHARED_SECRET` | Shared secret sent by the Next.js `/api/*` proxy (`x-proxy-secret`) so the backend trusts Vercel's client-IP headers only for proxied traffic |
| `FRONTEND_ORIGIN` | Allowed frontend origin for CORS and credentialed requests |
| `TYPESENSE_HOST` | Typesense server hostname |
| `TYPESENSE_PORT` | Typesense server port |
| `TYPESENSE_PROTOCOL` | Protocol used to connect to Typesense |
| `TYPESENSE_API_KEY` | Admin API key for Typesense indexing and collection management (also used by the Typesense container) |
| `TYPESENSE_SEARCH_API_KEY` | Scoped search-only API key for recipe search queries (required in production; falls back to `TYPESENSE_API_KEY` in development) |
| `IMPORT_API_KEY` | Shared secret (`Authorization: Bearer`) required for `POST /api/import` (endpoint is disabled when unset) |
| `BUCKET_NAME` | Fly Tigris bucket name for uploaded recipe photos. Create a **private** bucket (`fly storage create`, without `--public`) because user recipes are owner-only and photos are served through the authenticated backend. Leave unset to keep photo uploads disabled |
| `AWS_ACCESS_KEY_ID` | Tigris access key ID from `fly storage create` |
| `AWS_SECRET_ACCESS_KEY` | Tigris secret access key from `fly storage create` |
| `AWS_ENDPOINT_URL_S3` | Tigris S3 endpoint, typically `https://fly.storage.tigris.dev` |
| `AWS_REGION` | Tigris region; use `auto` when unset |

### Frontend (`frontend/.env.local` / Vercel)

| Name | Purpose |
| --- | --- |
| `API_BASE_URL` | Backend API base URL used by Next.js `/api/*` rewrites and server-side requests |
| `NEXT_PUBLIC_API_BASE_URL` | Fallback backend API base URL for server-side requests when `API_BASE_URL` is unset |
| `PROXY_SHARED_SECRET` | Shared secret attached as `x-proxy-secret` by `frontend/src/proxy.ts` on `/api/*` requests so the backend can attribute proxied traffic to the real client IP |

### CI / Deployment (GitHub Actions)

| Name | Purpose |
| --- | --- |
| `FLY_API_TOKEN` | Fly.io API token used by the backend deployment workflow |

## Running Tests

Both `backend/` and `frontend/` use [Vitest](https://vitest.dev/) for unit tests and `@vitest/coverage-v8` for coverage reporting.

### Backend

```bash
cd backend
npx prisma generate
npm test
```

### Frontend

```bash
cd frontend
npm test
```

Additional scripts available in both `backend/` and `frontend/`:

- `npm run test:watch` — run Vitest in watch mode
- `npm run test:ui` — launch the Vitest UI
- `npm test -- --coverage` — run tests with a coverage report
- `npm run lint` (`frontend/` only) — run ESLint

GitHub Actions (`.github/workflows/test.yml`) runs both test suites with coverage automatically on pushes and pull requests targeting `main`.

## Deployment

- **Frontend (Vercel)**: Deployed from `frontend/` to [https://dinnerdroid.vercel.app](https://dinnerdroid.vercel.app). Next.js rewrites proxy `/api/*` requests to the backend URL configured via `API_BASE_URL`.
- **Backend (Fly.io)**: Built from `backend/Dockerfile` and configured in `backend/fly.toml`. Because SQLite is file-based, the backend runs on a single Fly.io machine with a persistent volume mounted for the database file. On startup, `backend/docker-entrypoint.sh` applies pending migrations (`prisma migrate deploy`) before starting the Express server. Pushes to `main` touching `backend/**` automatically deploy via `.github/workflows/deploy-backend.yml`.
- **Typesense (Fly.io)**: Deployed as a separate Fly.io app using `backend/Dockerfile.typesense` and `backend/fly.typesense.toml` with a dedicated persistent volume. It can be deployed manually via the `workflow_dispatch` trigger in `.github/workflows/deploy-backend.yml` or directly with `flyctl`.
