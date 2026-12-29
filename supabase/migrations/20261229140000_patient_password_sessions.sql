create table public.patient_credentials (
 email text primary key check(email=lower(email)),
 case_id uuid not null unique references public.patient_cases(id) on delete cascade,
 phone text not null,
 password_hash text not null,
 created_at timestamptz not null default now()
);
create table public.patient_sessions (
 token_hash text primary key,
 email text not null references public.patient_credentials(email) on delete cascade,
 expires_at timestamptz not null
);
alter table public.patient_credentials enable row level security;
alter table public.patient_sessions enable row level security;
revoke all on public.patient_credentials, public.patient_sessions from public,anon,authenticated;
grant select,insert,update,delete on public.patient_credentials, public.patient_sessions to service_role;
create function public.register_password_patient(contact_name text, contact_email text, contact_phone text, country text, city text, hashed_password text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare profile uuid; cid uuid;
begin
 insert into public.patient_profiles(full_name,email,nationality,origin_city,is_synthetic)
 values(contact_name,lower(contact_email),country,city,true) returning id into profile;
 insert into public.patient_cases(patient_id) values(profile) returning id into cid;
 insert into public.patient_credentials(email,case_id,phone,password_hash)
 values(lower(contact_email),cid,contact_phone,hashed_password);
 return cid;
end $$;
revoke execute on function public.register_password_patient(text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.register_password_patient(text,text,text,text,text,text) to service_role;
