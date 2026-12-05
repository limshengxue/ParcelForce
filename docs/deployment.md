# Vercel deployment

The application uses two projects in the `parcel10` Vercel team:

| Component | Project | Production URL |
| --- | --- | --- |
| Next.js application | `rforce` | https://rforce-chi.vercel.app |
| FastAPI optimizer and agents | `rforce-optimizer` | https://rforce-optimizer.vercel.app |

The web application uses Node.js 22. The optimizer uses Python 3.12.
The route optimizer UI follows commit `36a1d5b7a6666ae4d70bc39088ccfbdfc9744643`.

## Environment variables

Production variables were imported from the repository-root `.env` into Vercel's
project settings. Server variables use the Secret type. The existing
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are public
browser configuration.

Production overrides `OPTIMIZER_URL` and `APP_URL` with the hosted URLs above.
The empty local `ADMIN_KEY` was replaced in production with a generated key.
A generated `AGENT_SERVICE_SECRET` authenticates web-to-agent requests.
Generated credentials are saved locally in the ignored
`.vercel/production-secrets.json`; keep that file private. The source `.env`
was left unchanged.

Both projects have `.vercelignore` rules excluding environment files, backups,
local project metadata, and development artifacts. Do not pass secret values as
command-line arguments or put them in `vercel.json`. Configure changed values
through Vercel's environment settings and redeploy the affected project.

## Redeploy

From the repository root, deploy the web application:

```powershell
vercel deploy --prod --scope parcel10
```

Deploy the Python service from its own directory:

```powershell
Set-Location services/optimizer
vercel deploy --prod --scope parcel10
```

The local `.vercel/project.json` in each directory links the correct project.
If those files are missing, run `vercel link --yes --scope parcel10 --project`
with `rforce` at the root or `rforce-optimizer` in the optimizer directory.

In Vercel, chat-title work runs as ASGI background work attached to authenticated
wake requests. Local development retains the continuously running heading worker.

## Verify

- Open `/fleet`, `/routes`, `/tower`, `/driver`, and `/customer`.
- `/api/db-status` checks Supabase connectivity and reference tables.
- `/api/solver-status` checks the hosted optimizer.
- `/api/llm-status` reports model readiness without credentials or endpoint URLs.
- Requests to `/api/admin/seed` without the production admin key must return 401.

Vercel CLI and the user-wide Vercel guidance plugin are installed. The shared
Codex MCP endpoint is `https://mcp.vercel.com`, with OAuth authentication stored
by Codex. Refresh or restart the Codex session to load newly installed tools.
