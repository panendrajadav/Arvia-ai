create table public.admins (
 user_id uuid primary key references auth.users(id) on delete cascade,
 created_at timestamptz not null default now()
);
create table public.clients (
 user_id uuid primary key references auth.users(id) on delete cascade,
 case_id uuid not null unique references public.patient_cases(id) on delete cascade,
 phone text not null check(length(phone) between 8 and 16),
 created_at timestamptz not null default now()
);
alter table public.admins enable row level security;
alter table public.clients enable row level security;
revoke all on public.admins, public.clients from public,anon,authenticated;
grant select,insert,delete on public.admins,public.clients to service_role;
revoke insert,update,delete,truncate on public.patient_profiles,public.patient_cases from public,anon,authenticated;
alter table public.coordinator_handoffs add column submission_key text unique;
create index arvia_messages_time on public.messages(conversation_id, created_at);
create index arvia_chat_case on public.conversations(case_id);
create index arvia_requests_case on public.coordinator_handoffs(case_id);
create index arvia_booking_case on public.simulated_bookings(case_id);
create function public.register_client(uid uuid, contact_name text, contact_email text, contact_phone text, country text, city text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare profile uuid; cid uuid;
begin
 perform pg_advisory_xact_lock(hashtext(uid::text));
 select case_id into cid from public.clients where user_id=uid;
 if found then return cid; end if;
 if exists(select 1 from public.admins where user_id=uid) then raise exception 'Invalid role'; end if;
 insert into public.patient_profiles(auth_user_id, full_name,email,nationality,origin_city,is_synthetic)
 values(uid,contact_name,contact_email,country,city,true) returning id into profile;
 insert into public.patient_cases(patient_id) values(profile) returning id into cid;
 insert into public.clients(user_id,case_id,phone) values(uid,cid,contact_phone);
 return cid;
end $$;
revoke execute on function public.register_client(uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.register_client(uuid,text,text,text,text,text) to service_role;
