-- Idempotent synthetic Ariva AI seed. All records are explicitly synthetic.
insert into public.currencies(code,name) values ('INR','Indian Rupee'),('USD','US Dollar'),('GBP','British Pound'),('EUR','Euro') on conflict (code) do nothing;
insert into public.countries(name,code) values ('India','IN'),('United Kingdom','GB'),('United States','US'),('United Arab Emirates','AE'),('Germany','DE'),('Canada','CA') on conflict (code) do nothing;
insert into public.medical_specialties(name) values ('Cardiology'),('Neurology'),('Orthopaedics'),('Oncology'),('Gastroenterology') on conflict (name) do nothing;
do $$ declare country_rec record; i int; h_id uuid; d_id uuid; q_id uuid; r_id uuid; s_id uuid; begin
  for country_rec in select id,name from public.countries where code='IN' loop
    foreach i in array array[1,2,3,4,5] loop
      insert into public.cities(country_id,name,code) values (country_rec.id,(array['Hyderabad','Bengaluru','Delhi','Chennai','Mumbai'])[i],('CITY'||i)) on conflict (country_id,name) do nothing;
    end loop;
  end loop;
  for i in 1..5 loop
    insert into public.airports(city_id,code,name) select id,(array['HYD','BLR','DEL','MAA','BOM'])[i],(name||' Synthetic Airport') from public.cities where code=('CITY'||i) on conflict (code) do nothing;
  end loop;
  for i in 1..15 loop
    insert into public.hospitals(name,city,facilities,is_synthetic) select 'Synthetic '||name||' Medical Centre '||((i-1)%3+1),name,'["ICU","Diagnostics","Rehabilitation"]',true from public.cities where code=('CITY'||((i-1)%5+1)) and not exists(select 1 from public.hospitals h where h.name='Synthetic '||name||' Medical Centre '||((i-1)%3+1));
  end loop;
  for i in 1..30 loop
    insert into public.doctors(name,specialty,city,hospital_id,consultation_fee,is_synthetic) select 'Dr. Synthetic '||lpad(i::text,2,'0'),(array['Cardiology','Neurology','Orthopaedics','Oncology','Gastroenterology'])[((i-1)%5)+1],c.name,h.id,1500+(i*100),true from public.hospitals h join public.cities c on c.name=h.city where h.name='Synthetic '||c.name||' Medical Centre '||(((i-1)%3)+1) limit 1;
  end loop;
  for i in 1..150 loop insert into public.appointment_slots(doctor_id,starts_at,status,is_synthetic) select id,now()+((10+(i/3)::int)||' days')::interval,'available',true from public.doctors order by name limit 1 offset ((i-1)%30); end loop;
  for i in 1..25 loop insert into public.hotels(name,city,stars,nightly_rate,distance_km,is_synthetic) select 'Synthetic '||c.name||' Stay '||(((i-1)%5)+1),c.name,3+((i-1)%3),2500+(((i-1)%5)*1800),1+((i-1)%5),true from public.cities c where c.code=('CITY'||((i-1)%5+1)); end loop;
  for i in 1..75 loop insert into public.hotel_room_categories(hotel_id,name,accessible,nightly_rate) select id,(array['Standard','Deluxe','Accessible'])[((i-1)%3)+1],((i-1)%3)=2,nightly_rate from public.hotels order by name limit 1 offset ((i-1)%25); end loop;
  insert into public.hotel_availability(room_category_id,available_from,available_to,units) select id,current_date+20,current_date+180,3 from public.hotel_room_categories;
  for i in 1..100 loop insert into public.flights(origin,destination,departure_date,return_date,price,currency,is_synthetic) values ((array['LHR','JFK','DXB','FRA','YYZ'])[((i-1)%5)+1],'HYD',current_date+20+i,current_date+40+i,550+(((i-1)%7)*90),'USD',true); end loop;
  for i in 1..25 loop insert into public.treatment_packages(hospital_id,specialty_id,name,duration_days,price,currency,is_synthetic) select h.id,s.id,'Synthetic Treatment Package '||i,14,250000+(i*10000),'INR',true from public.hospitals h cross join public.medical_specialties s order by h.name,s.name limit 1 offset ((i-1)%15); end loop;
  for i in 1..40 loop insert into public.hospital_quotations(hospital_id,quote_version,status,is_synthetic) select id,'synthetic-v1','received',true from public.hospitals order by name limit 1 offset ((i-1)%15) returning id into q_id;
    for j in 1..7 loop insert into public.quotation_items(quotation_id,category,label,amount,currency,inclusion_status,notes) values(q_id,(array['consultation','treatment','diagnostics','room_icu','medication_anaesthesia','rehabilitation_follow_up','additional_services'])[j],initcap(replace((array['consultation','treatment','diagnostics','room_icu','medication_anaesthesia','rehabilitation_follow_up','additional_services'])[j],'_',' ')),case when (i+j)%5=0 then null else 25000+(j*7500)+(i*1000) end,'INR',case when (i+j)%5=0 then 'unspecified' when j%3=0 then 'excluded' else 'included' end,'Synthetic quotation'); end loop;
  end loop;
  for i in 1..5 loop insert into public.visa_requirements(nationality,visa_type,is_synthetic) values ((array['United Kingdom','United States','United Arab Emirates','Germany','Canada'])[i],'medical',true) on conflict (nationality,visa_type) do nothing; end loop;
  insert into public.visa_checklist_items(requirement_id,label,required) select r.id,x.label,true from public.visa_requirements r cross join (values('Passport copy'),('Medical invitation letter'),('Hospital appointment confirmation'),('Proof of funds'),('Travel insurance')) x(label) on conflict do nothing;
  for i in 1..15 loop insert into public.transportation(city_id,mode,price,currency,is_synthetic) select id,(array['airport_transfer','taxi','accessible_van'])[((i-1)%3)+1],800+(i*50),'INR',true from public.cities order by name limit 1 offset ((i-1)%5); end loop;
  for i in 1..5 loop insert into public.patient_profiles(full_name,nationality,origin_city,is_synthetic) values('Synthetic Patient '||i,(array['United Kingdom','United States','United Arab Emirates','Germany','Canada'])[i],(array['London','New York','Dubai','Frankfurt','Toronto'])[i],true) on conflict do nothing; end loop;
  insert into public.patient_cases(patient_id,status,preferred_city,budget_amount,budget_currency) select id,'intake',(array['Hyderabad','Bengaluru','Delhi','Chennai','Mumbai'])[row_number() over(order by full_name)::int],800000,'INR' from public.patient_profiles p where p.is_synthetic and not exists(select 1 from public.patient_cases pc where pc.patient_id=p.id);
  insert into public.home_country_cost_estimates(country_id,specialty_id,treatment_name,amount,currency,is_synthetic) select c.id,s.id,'Synthetic '||s.name||' Treatment Estimate',25000,'GBP',true from public.countries c cross join public.medical_specialties s where c.code in ('GB','US','AE','DE','CA') and s.name in ('Cardiology','Neurology','Orthopaedics','Oncology','Gastroenterology') and not exists(select 1 from public.home_country_cost_estimates e where e.country_id=c.id and e.specialty_id=s.id);
end $$;
