-- Mock exams, past question sales and event tickets.
-- Additive only. Run once in the Supabase SQL editor. Needs profiles, debit_wallet,
-- credit_wallet and is_admin from supabase-schema.sql.

create table if not exists public.mock_questions (
  id uuid primary key default gen_random_uuid(),
  exam text not null check (exam in ('JAMB','WAEC')),
  course text not null,
  topic text not null default 'General',
  question text not null,
  options jsonb not null check (jsonb_array_length(options) = 4),
  answer int not null check (answer between 0 and 3),
  explanation text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.mock_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  exam text not null,
  course text not null,
  questions jsonb not null,   -- snapshot including answers; never readable by clients
  answers jsonb,
  score int,
  total int not null,
  created_at timestamptz not null default now(),
  submitted_at timestamptz
);
create unique index if not exists mock_one_open on public.mock_attempts(user_id, exam, course) where submitted_at is null;

create table if not exists public.past_papers (
  id uuid primary key default gen_random_uuid(),
  exam text not null check (exam in ('JAMB','WAEC')),
  course text not null,
  year int not null check (year between 1978 and 2100),
  price numeric(14,2) not null default 500 check (price > 0),
  active boolean not null default true,
  unique (exam, course, year)
);
create table if not exists public.past_paper_content (
  paper_id uuid primary key references public.past_papers(id) on delete cascade,
  content text not null
);
create table if not exists public.paper_purchases (
  user_id uuid not null references public.profiles(id) on delete cascade,
  paper_id uuid not null references public.past_papers(id),
  amount numeric(14,2) not null,
  created_at timestamptz not null default now(),
  primary key (user_id, paper_id)
);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  venue text not null,
  event_date timestamptz not null,
  price numeric(14,2) not null check (price >= 100),
  quantity int not null check (quantity between 1 and 100000),
  sold int not null default 0 check (sold <= quantity),
  pickup_address text not null,
  image_url text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now()
);
create table if not exists public.event_payouts (
  event_id uuid primary key references public.events(id) on delete cascade,
  bank_name text not null,
  account_number text not null check (account_number ~ '^[0-9]{10}$'),
  account_name text not null,
  paid_at timestamptz
);
create table if not exists public.ticket_orders (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id),
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  quantity int not null check (quantity between 1 and 10),
  amount numeric(14,2) not null,
  code text not null unique,
  created_at timestamptz not null default now()
);

alter table public.mock_questions enable row level security;
alter table public.mock_attempts enable row level security;
alter table public.past_papers enable row level security;
alter table public.past_paper_content enable row level security;
alter table public.paper_purchases enable row level security;
alter table public.events enable row level security;
alter table public.event_payouts enable row level security;
alter table public.ticket_orders enable row level security;

drop policy if exists mq_admin on public.mock_questions;
create policy mq_admin on public.mock_questions for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists pp_read on public.past_papers;
create policy pp_read on public.past_papers for select using (active or public.is_admin());
drop policy if exists pp_admin on public.past_papers;
create policy pp_admin on public.past_papers for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists ppc_admin on public.past_paper_content;
create policy ppc_admin on public.past_paper_content for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists pur_own on public.paper_purchases;
create policy pur_own on public.paper_purchases for select using (user_id = auth.uid() or public.is_admin());
drop policy if exists ev_read on public.events;
create policy ev_read on public.events for select using (status = 'approved' or seller_id = auth.uid() or public.is_admin());
drop policy if exists pay_read on public.event_payouts;
create policy pay_read on public.event_payouts for select using (public.is_admin() or exists (select 1 from public.events e where e.id = event_id and e.seller_id = auth.uid()));
drop policy if exists pay_admin on public.event_payouts;
create policy pay_admin on public.event_payouts for update using (public.is_admin()) with check (public.is_admin());
drop policy if exists to_read on public.ticket_orders;
create policy to_read on public.ticket_orders for select using (buyer_id = auth.uid() or public.is_admin() or exists (select 1 from public.events e where e.id = event_id and e.seller_id = auth.uid()));

create or replace function public.require_user() returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not exists (select 1 from profiles where id = auth.uid() and not suspended) then
    raise exception 'Please log in to continue';
  end if;
  return auth.uid();
end $$;

-- What a candidate sees while writing: no answers, no explanations.
create or replace function public.mock_paper(a public.mock_attempts) returns jsonb
language sql immutable as $$
  select jsonb_build_object('id', a.id, 'exam', a.exam, 'course', a.course,
    'questions', (select jsonb_agg(jsonb_build_object('question', q->'question', 'options', q->'options') order by n)
                  from jsonb_array_elements(a.questions) with ordinality t(q, n)))
$$;

create or replace function public.mock_courses() returns table(exam text, course text, questions bigint)
language sql stable security definer set search_path = public as $$
  select exam, course, count(*) from mock_questions where active group by 1, 2 order by 1, 2
$$;

create or replace function public.start_mock(p_exam text, p_course text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := require_user(); a mock_attempts; q jsonb;
begin
  -- one request per user and subject at a time, so a double tap cannot charge twice
  perform pg_advisory_xact_lock(hashtext(uid::text || p_exam || p_course));
  select * into a from mock_attempts where user_id = uid and exam = p_exam and course = p_course and submitted_at is null;
  if found then return mock_paper(a); end if;   -- resume an unfinished paid exam
  select jsonb_agg(to_jsonb(x)) into q from (
    select question, options, answer, explanation, topic from mock_questions
    where exam = p_exam and course = p_course and active order by random() limit 40) x;
  if coalesce(jsonb_array_length(q), 0) < 20 then raise exception 'This mock exam is not ready yet'; end if;
  perform debit_wallet(uid, 1000, 'Mock exam ' || p_exam || ' ' || p_course, 'mock:' || gen_random_uuid(), null);
  insert into mock_attempts(user_id, exam, course, questions, total)
    values (uid, p_exam, p_course, q, jsonb_array_length(q)) returning * into a;
  return mock_paper(a);
end $$;

create or replace function public.submit_mock(p_attempt uuid, p_answers jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := require_user(); a mock_attempts;
begin
  select * into a from mock_attempts where id = p_attempt and user_id = uid for update;
  if not found then raise exception 'Exam not found'; end if;
  if a.submitted_at is null then
    a.answers := coalesce(p_answers, '[]'::jsonb);
    select count(*) into a.score from jsonb_array_elements(a.questions) with ordinality t(q, n)
      where a.answers->>(n::int - 1) = q->>'answer';
    update mock_attempts set answers = a.answers, score = a.score, submitted_at = now() where id = a.id;
  end if;
  return jsonb_build_object('course', a.course, 'exam', a.exam, 'score', a.score, 'total', a.total,
    'failed', coalesce((select jsonb_agg(q || jsonb_build_object('chosen', a.answers->(n::int - 1)) order by n)
      from jsonb_array_elements(a.questions) with ordinality t(q, n)
      where coalesce(a.answers->>(n::int - 1), '') <> q->>'answer'), '[]'::jsonb));
end $$;

create or replace function public.open_paper(p_paper uuid) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := require_user(); p past_papers; body text;
begin
  select * into p from past_papers where id = p_paper;
  if not found then raise exception 'Paper not found'; end if;
  select content into body from past_paper_content where paper_id = p.id;
  if body is null then raise exception 'This paper is not ready yet'; end if;
  perform pg_advisory_xact_lock(hashtext(uid::text || p.id::text));
  if not exists (select 1 from paper_purchases where user_id = uid and paper_id = p.id) then
    if not p.active then raise exception 'This paper is no longer on sale'; end if;
    perform debit_wallet(uid, p.price, 'Past questions ' || p.exam || ' ' || p.course || ' ' || p.year, 'paper:' || uid || ':' || p.id, null);
    insert into paper_purchases(user_id, paper_id, amount) values (uid, p.id, p.price);
  end if;
  return body;
end $$;

create or replace function public.list_event(p_title text, p_venue text, p_date timestamptz, p_price numeric,
  p_quantity int, p_address text, p_image text, p_bank text, p_account text, p_account_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid := require_user(); eid uuid;
begin
  if p_date <= now() then raise exception 'The event date must be in the future'; end if;
  if trim(coalesce(p_title,'')) = '' or trim(coalesce(p_venue,'')) = '' or trim(coalesce(p_address,'')) = ''
     or trim(coalesce(p_bank,'')) = '' or trim(coalesce(p_account_name,'')) = '' or coalesce(p_image,'') !~ '^https://'
     then raise exception 'Fill in every field'; end if;
  insert into events(seller_id, title, venue, event_date, price, quantity, pickup_address, image_url)
    values (uid, trim(p_title), trim(p_venue), p_date, p_price, p_quantity, trim(p_address), p_image) returning id into eid;
  insert into event_payouts(event_id, bank_name, account_number, account_name) values (eid, trim(p_bank), p_account, trim(p_account_name));
  perform debit_wallet(uid, 10000, 'Event listing fee: ' || p_title, 'listing:' || eid, null);
  return eid;
end $$;

-- Approve a listing, or reject it and return the listing fee.
create or replace function public.review_event(p_event uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare e events;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  select * into e from events where id = p_event for update;
  if not found or e.status <> 'pending' then raise exception 'Listing already reviewed'; end if;
  update events set status = case when p_approve then 'approved' else 'rejected' end where id = e.id;
  if not p_approve then
    perform credit_wallet(e.seller_id, 10000, 'Listing fee refund', 'listing-refund:' || e.id, null);
  end if;
end $$;

create or replace function public.buy_ticket(p_event uuid, p_quantity int) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := require_user(); e events; v_code text; total numeric;
begin
  if p_quantity is null or p_quantity < 1 or p_quantity > 10 then raise exception 'Choose 1 to 10 tickets'; end if;
  select * into e from events where id = p_event for update;
  if not found or e.status <> 'approved' or e.event_date <= now() then raise exception 'This event is not on sale'; end if;
  if e.quantity - e.sold < p_quantity then raise exception 'Not enough tickets left'; end if;
  total := e.price * p_quantity;
  v_code := 'TKT-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  perform debit_wallet(uid, total, 'Ticket ' || e.title, 'ticket:' || v_code, null);
  insert into ticket_orders(event_id, buyer_id, quantity, amount, code) values (e.id, uid, p_quantity, total, v_code);
  update events set sold = sold + p_quantity where id = e.id;
  return v_code;
end $$;

do $$
declare f text;
begin
  foreach f in array array['require_user()','mock_paper(public.mock_attempts)','mock_courses()','start_mock(text,text)',
    'submit_mock(uuid,jsonb)','open_paper(uuid)','list_event(text,text,timestamptz,numeric,int,text,text,text,text,text)',
    'review_event(uuid,boolean)','buy_ticket(uuid,int)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
grant execute on function public.mock_courses() to anon;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tickets', 'tickets', true, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
drop policy if exists tickets_insert on storage.objects;
create policy tickets_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'tickets' and (storage.foldername(name))[1] = auth.uid()::text);
