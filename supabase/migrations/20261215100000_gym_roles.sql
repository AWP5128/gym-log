-- Step 124: who sees a gym, and hiding a gym from your own view.
-- 1. gym_member.hidden: a person hides a gym from their own lists (everyone else still sees it; their past sessions still count).
--    Nullable (true or blank), so nothing existing changes.
alter table public.gym_member add column hidden boolean;

-- 2. A person may save their own membership row again when their role and status are unchanged (the app sends a whole row, as an
--    upsert, whenever one column such as hidden or off_types changes). Without this the insert rule, which only lets an owner in, refuses it.
--    It cannot add a row: the person must already be an active or pending member with exactly that role and status.
create function app.my_membership_is(g text, r text, s text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.gym_member where gym_id = g and person_id = app.my_person_id() and role = r and status = s)
$$;
drop policy member_insert on public.gym_member;
create policy member_insert on public.gym_member for insert to authenticated
  with check (app.is_gym_owner(gym_id) or (person_id = app.my_person_id() and app.my_membership_is(gym_id, role, status)));

-- 3. A person who is not in any gym yet can be seen by every signed-in person (name and id only), so a gym's owner can find them and add
--    them. Once they are in a gym, the old rule applies again: you and the people who share an active gym with you.
create function app.has_gym(p text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.gym_member where person_id = p and status = 'active')
$$;
drop policy person_select on public.person;
create policy person_select on public.person for select to authenticated
  using (id = app.my_person_id() or app.shares_gym(id) or not app.has_gym(id));
