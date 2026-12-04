# Setup

## 1. Supabase project

1. Create a project at supabase.com. Choose region **Sydney (ap-southeast-2)** and save the database password.
2. Apply the migrations in `supabase/migrations/`, in order:
   - Either paste each file into the SQL editor and run it (core first, then trust), or
   - run `npx supabase link --project-ref <project-ref>` then `npx supabase db push` from the repo root.
3. Insert the first admin. The email must be lower case and match the Microsoft account used to sign in; the row is linked to the auth user on first sign-in.

   ```sql
   insert into staff (email, display_name, initials, role)
   values ('you@yourfirm.com.au', 'Your Name', 'YN', 'admin');
   ```

   If you have already signed in once before inserting the row, link it by hand:

   ```sql
   update staff set user_id = (select id from auth.users where email = 'you@yourfirm.com.au')
   where email = 'you@yourfirm.com.au';
   ```
4. Add a trust account (admin only, via the SQL editor) before using the Trust screen:

   ```sql
   insert into trust_accounts (name, bank, bsb, account_number)
   values ('General trust account', 'Bank name', '000-000', '00000000');
   ```

## 2. Microsoft Entra app registration

1. Entra admin centre > App registrations > New registration.
   - Supported account types: **single tenant**.
   - Redirect URI (platform **Web**): `https://<project-ref>.supabase.co/auth/v1/callback`
2. Certificates & secrets > New client secret. Copy the value now.
3. Authentication > Add a platform > **Single-page application**, redirect URI `http://localhost:5173`
   (add the production URL later). This is in addition to the Web redirect above: Supabase uses the
   Web one for app login, and the browser uses the SPA one to get Microsoft Graph tokens (MSAL).
4. API permissions > Add a permission > Microsoft Graph > **Delegated**:
   `openid`, `email`, `profile`, `offline_access`, `Files.ReadWrite.All`, `Sites.Read.All`.
   Grant admin consent for the tenant.
5. Note the Application (client) ID and the Directory (tenant) ID.

## 3. Supabase Auth

1. Authentication > Providers > **Azure**: enable, enter the client ID and secret, and set the
   Azure tenant URL to `https://login.microsoftonline.com/<tenant-id>`.
2. Authentication > URL Configuration: add `http://localhost:5173` to the redirect URLs
   (and the production URL when there is one).

## 4. Run the web app

```
cd web
cp .env.example .env     # set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (Project settings > API),
                         # and VITE_ENTRA_CLIENT_ID / VITE_ENTRA_TENANT_ID from step 2
npm i
npm run dev
```

Open http://localhost:5173 and sign in with Microsoft.

Tests and build: `npm test`, `npm run build`.

## Notes

- Supabase sign-in requests only `email`. SharePoint access uses MSAL (`web/src/lib/msal.ts`): tokens are
  refreshed silently, and a popup appears only if Microsoft requires interaction (allow popups for the site).
  A 401 from Graph is retried once with a forced refresh.
- Phase 2 (Tauri) will use the same getter (`acquireGraphToken`) with a different MSAL flow behind it.
- Uploads are limited to 4 MB.
