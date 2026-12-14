-- USTED SMART ATTENDANCE DATABASE SETUP
-- Run this entire script in Supabase Dashboard > SQL Editor.
-- Then create an administrator account in Authentication > Users.
-- Finally run the ADMIN PROMOTION statement at the bottom with that user's UUID.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'student' check (role in ('admin','student')),
  created_at timestamptz not null default now()
);

create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  index_number text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  class_name text not null,
  lecturer_name text not null,
  topic text,
  session_date date not null,
  token uuid not null unique,
  expires_at timestamptz not null,
  is_open boolean not null default true,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.attendance_sessions(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique(session_id, student_id)
);

alter table public.profiles enable row level security;
alter table public.students enable row level security;
alter table public.attendance_sessions enable row level security;
alter table public.attendance_records enable row level security;

-- A profile is created automatically for newly registered Auth users.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles(id, role) values (new.id, 'student')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Admins can read their profile; users cannot promote themselves.
drop policy if exists "Users read own profile" on public.profiles;
create policy "Users read own profile" on public.profiles
for select to authenticated using (id = auth.uid());

-- Admin-only management policies.
drop policy if exists "Admins manage students" on public.students;
create policy "Admins manage students" on public.students
for all to authenticated
using (exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
with check (exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

drop policy if exists "Admins manage sessions" on public.attendance_sessions;
create policy "Admins manage sessions" on public.attendance_sessions
for all to authenticated
using (exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
with check (exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

drop policy if exists "Admins read attendance" on public.attendance_records;
create policy "Admins read attendance" on public.attendance_records
for select to authenticated
using (exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

-- Public QR session lookup returns only the session information needed by students.
create or replace function public.get_public_attendance_session(p_session_id uuid, p_token uuid)
returns table(class_name text, lecturer_name text, topic text, expires_at timestamptz)
language sql security definer set search_path = public
as $$
  select s.class_name, s.lecturer_name, s.topic, s.expires_at
  from public.attendance_sessions s
  where s.id = p_session_id and s.token = p_token
    and s.is_open = true and s.expires_at > now()
  limit 1;
$$;

-- First attendance creates the student's directory record.
-- Returning students must submit the same registered name for their index number.
create or replace function public.submit_attendance(
  p_session_id uuid, p_token uuid, p_student_name text, p_index_number text
)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_session public.attendance_sessions%rowtype;
  v_student public.students%rowtype;
  v_name text := trim(coalesce(p_student_name, ''));
  v_index text := upper(trim(coalesce(p_index_number, '')));
  v_inserted integer;
begin
  if length(v_name) < 2 or length(v_name) > 100 then
    raise exception 'Enter a valid full name.';
  end if;
  if length(v_index) < 3 or length(v_index) > 40 or v_index !~ '^[A-Z0-9/-]+$' then
    raise exception 'Enter a valid index number.';
  end if;

  select * into v_session from public.attendance_sessions
  where id = p_session_id and token = p_token
    and is_open = true and expires_at > now();
  if not found then raise exception 'This attendance session is closed, expired or invalid.'; end if;

  select * into v_student from public.students where index_number = v_index;
  if not found then
    insert into public.students(full_name, index_number)
    values (v_name, v_index)
    returning * into v_student;
  elsif lower(trim(v_student.full_name)) <> lower(v_name) then
    raise exception 'The name does not match the name first registered with this index number. Contact your lecturer.';
  end if;

  insert into public.attendance_records(session_id, student_id)
  values (p_session_id, v_student.id)
  on conflict (session_id, student_id) do nothing;
  get diagnostics v_inserted = row_count;

  if v_inserted = 0 then
    return jsonb_build_object('status', 'already_recorded');
  end if;
  return jsonb_build_object('status', 'recorded');
end;
$$;

grant execute on function public.get_public_attendance_session(uuid, uuid) to anon, authenticated;
grant execute on function public.submit_attendance(uuid, uuid, text, text) to anon, authenticated;

-- IMPORTANT: After creating your administrator user in Supabase Auth,
-- copy that user's UUID and run this command separately:
-- insert into public.profiles (id, role)
-- values ('PASTE-ADMIN-USER-UUID-HERE', 'admin')
-- on conflict (id) do update set role = 'admin';
