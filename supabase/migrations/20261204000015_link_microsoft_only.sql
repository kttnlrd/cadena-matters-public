-- Link a new account to its staff row only when it signed in with Microsoft (the Entra app is single-tenant, so
-- the email is the firm's own account). An email-and-password sign-up using a colleague's address would otherwise
-- be linked to that colleague's staff row before they first sign in, and get their access.
create or replace function link_staff_on_signup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.raw_app_meta_data->>'provider', '') = 'azure' then
    update staff set user_id = new.id where email = lower(new.email) and user_id is null;
  end if;
  return new;
end $$;
revoke execute on function link_staff_on_signup() from public, anon, authenticated;
