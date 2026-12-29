create table if not exists public.transportation (id uuid primary key default gen_random_uuid(), city_id uuid references public.cities(id), mode text not null, price numeric(14,2) not null, currency text not null default 'INR', is_synthetic boolean not null default true);
alter table public.transportation enable row level security;
