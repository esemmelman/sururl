alter table public.surapk_medicines add column schedule_id uuid, add column instruction boolean not null default false;
create function public.daydose_save(previous jsonb, replacement jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare
 batch uuid := gen_random_uuid();
 current_rows jsonb;
begin
 with locked as (
 select m.* from public.surapk_medicines m
 where owner_id=auth.uid() and id in (select (v->>'id')::uuid from jsonb_array_elements(previous) v)
 order by id for update
 )
 select coalesce(jsonb_agg(to_jsonb(l) order by id),'[]') into current_rows from locked l;
 if current_rows <> (select coalesce(jsonb_agg(v order by v->>'id'),'[]') from jsonb_array_elements(previous) v)
 then raise exception 'Schedule changed. Refresh and try again.'; end if;
 delete from public.surapk_medicines where owner_id=auth.uid() and id in (select (v->>'id')::uuid from jsonb_array_elements(previous) v);
 insert into public.surapk_medicines(schedule_id,name,description,instruction,start_date,end_date,reminder_time,checked_days)
 select batch,r.name,r.description,r.instruction,r.start_date,r.end_date,r.reminder_time,
 array(select distinct d from jsonb_populate_recordset(null::public.surapk_medicines,previous) p,unnest(p.checked_days) d
 where d between r.start_date and r.end_date and
 width_bucket(extract(hour from p.reminder_time)::int,array[0,12,18])=width_bucket(extract(hour from r.reminder_time)::int,array[0,12,18]))
 from jsonb_populate_recordset(null::public.surapk_medicines,replacement) r;
end $$;
revoke execute on function public.daydose_save(jsonb,jsonb) from public,anon;
grant execute on function public.daydose_save(jsonb,jsonb) to authenticated;
