-- Per-person settings the CadenaX front end keeps (favourite matters, calendar blocks, timer work type, billing
-- switches). CadenaX stored them on the computer; here they follow the person to any browser.
create table user_prefs (
  staff_id uuid not null default current_staff_id() references staff(id) on delete cascade,
  key text not null check (length(key) between 1 and 100),
  value jsonb,
  updated_at timestamptz not null default now(),
  primary key (staff_id, key)
);
alter table user_prefs enable row level security;
create policy user_prefs_own on user_prefs for all to authenticated
  using (staff_id = current_staff_id()) with check (staff_id = current_staff_id());
revoke all on user_prefs from anon;
grant select, insert, update, delete on user_prefs to authenticated;
