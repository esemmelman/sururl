alter table public.surapk_medicines add column quantity text check(length(quantity)<=80);
create or replace function public.daydose_save(previous jsonb, replacement jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare
 batch uuid := gen_random_uuid();
 current_rows jsonb;
begin
 if previous->0->>'quantity' is not null and jsonb_array_length(replacement)>0 and not ((replacement->0) ? 'quantity')
 then raise exception 'Reload DayDose before editing this entry.'; end if;
 with locked as (
 select m.* from public.surapk_medicines m
 where owner_id=auth.uid() and id in (select (v->>'id')::uuid from jsonb_array_elements(previous) v)
 order by id for update
 )
 select coalesce(jsonb_agg(to_jsonb(l) order by id),'[]') into current_rows from locked l;
 if current_rows <> (select coalesce(jsonb_agg(v order by v->>'id'),'[]') from jsonb_array_elements(previous) v)
 then raise exception 'Schedule changed. Refresh and try again.'; end if;
 delete from public.surapk_medicines where owner_id=auth.uid() and id in (select (v->>'id')::uuid from jsonb_array_elements(previous) v);
 insert into public.surapk_medicines(schedule_id,name,quantity,description,instruction,start_date,end_date,reminder_time,period,checked_days)
 select batch,r.name,nullif(trim(r.quantity),''),r.description,r.instruction,r.start_date,r.end_date,r.reminder_time,case when r.reminder_time is null then r.period end,
 array(select distinct d from jsonb_populate_recordset(null::public.surapk_medicines,previous) p,unnest(p.checked_days) d
 where d between r.start_date and r.end_date and
 coalesce(width_bucket(extract(hour from p.reminder_time)::int,array[0,12,18]), p.period+1)=coalesce(width_bucket(extract(hour from r.reminder_time)::int,array[0,12,18]), r.period+1))
 from jsonb_populate_recordset(null::public.surapk_medicines,replacement) r;
end $$;
revoke execute on function public.daydose_save(jsonb,jsonb) from public,anon;
grant execute on function public.daydose_save(jsonb,jsonb) to authenticated;
