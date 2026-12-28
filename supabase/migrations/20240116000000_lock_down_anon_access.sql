-- Close the demo-era anon policies (docs/CODE_REVIEW.md §1).
-- "anon manage clues" let anyone read every clue code and rewrite clues, so no
-- server-side check could be trusted. The admin UI signs in through
-- public.admins and is covered by the is_admin() policies from 20240114;
-- players only use SECURITY DEFINER RPCs and published quests.

drop policy if exists "anon manage quests"    on public.quests;
drop policy if exists "anon manage clues"     on public.clues;
drop policy if exists "anon read attempt_log" on public.attempt_log; -- code_entered holds correct codes

-- "anon read all sessions" stays: Realtime cannot send the x-device-id header,
-- so solo players would stop receiving updates of their own session.

-- reorder_clues bypasses RLS (SECURITY DEFINER), so it needs its own check.
create or replace function public.reorder_clues(
  p_quest_id uuid,
  p_orders   jsonb   -- [{ "id": "uuid", "order": int }, …]
) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Pass 1: shift everything out of the way so the unique(quest_id, "order")
  -- constraint is never violated mid-transaction.
  update public.clues
     set "order" = ("order" + 10000)
   where quest_id = p_quest_id;

  -- Pass 2: apply the requested target orders.
  update public.clues c
     set "order" = (e->>'order')::int
    from jsonb_array_elements(p_orders) e
   where c.id = (e->>'id')::uuid
     and c.quest_id = p_quest_id;
end $$;
