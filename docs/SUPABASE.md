# Supabase setup

The app runs without cloud credentials. For a shared cloud project, provision a Supabase project through your account, then apply `supabase/migrations/202610130001_tenant_isolation.sql` using Supabase SQL Editor or your migration pipeline. The migration uses Supabase Auth and Storage schemas and is not intended for a plain SQLite database.

Copy `.env.example` to `.env`; set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from the project's public client settings. Restart Vite. Owner sign-in uses Supabase password authentication and never reuses local demo staff identities. Create an owner through Supabase Auth. In trusted server/admin SQL, create the tenant, outlet and matching `tenant_members` row. Provision tenant memberships only with server-side admin privileges. The desktop/cloud event adapter must use the authenticated owner's valid tenant/outlet, not demo fixture IDs.

`outlet-files` is private. Upload/read files under `<tenant UUID>/<outlet UUID>/<filename>`. RLS uses memberships for the first path segment. File upload management UI is future work. Service-role credentials and database passwords must remain on trusted servers; never use them as Vite variables or embed them in Electron packages.

## Execute isolation tests

Use a **disposable local Supabase database**, with the migration applied and no pre-existing fixture UUIDs. The supplied SQL creates two owners and tenants, impersonates one authenticated owner and checks tenant/outlet/event visibility and a forbidden cross-tenant insert. It rolls back all fixtures. Tests need admin access to create fixture users; do not expose that credential to the app.

```powershell
psql '<disposable Supabase PostgreSQL connection string>' -v ON_ERROR_STOP=1 -f supabase/tests/isolation.sql
```

The SQL assertions are provided but **were not executed in this environment**, which has no configured Supabase/PostgreSQL database. Extend them with storage policies and mutation/delete checks before deployment. The local transaction tests do not prove PostgreSQL RLS isolation.

`SupabaseEventAdapter` only demonstrates idempotent event delivery. Full tenant-aware synchronization, durable acknowledgment cursors and retry handling remain incomplete; the application never drains the outbox automatically. Leave unsynced records queued until that lifecycle is implemented and tested.
