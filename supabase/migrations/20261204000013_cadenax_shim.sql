-- CadenaX front end on our database (web/cadenax): what its routes need that the tables don't give a client.
--
-- Posting draft disbursements. CadenaX keeps a disbursement as a draft until it is posted; our disbursements can be
-- draft, but clients can't update the status column (billing hardening), so posting goes through this function.
--   * only drafts are posted; the whole batch is refused if one isn't a draft or isn't found
--   * the person who entered it, or someone with billing prepare
create function post_disbursements(p_ids uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := current_staff_id(); n int; r disbursements;
begin
  if me is null then raise exception 'Not signed in as staff'; end if;
  if coalesce(cardinality(p_ids), 0) = 0 then raise exception 'Select at least one disbursement'; end if;
  perform 1 from disbursements where id = any(p_ids) for update;
  select count(*) into n from disbursements where id = any(p_ids);
  if n <> (select count(distinct x) from unnest(p_ids) x) then raise exception 'Some selected disbursements were not found'; end if;
  for r in select * from disbursements where id = any(p_ids) loop
    if r.status <> 'draft' then raise exception 'Only a draft disbursement can be posted'; end if;
    if r.created_by is distinct from me and not can_bill('prepare') then
      raise exception 'You do not have permission to post other people''s disbursements';
    end if;
  end loop;
  update disbursements set status = 'posted' where id = any(p_ids) and status = 'draft';
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function post_disbursements(uuid[]) from public, anon;
grant execute on function post_disbursements(uuid[]) to authenticated;
