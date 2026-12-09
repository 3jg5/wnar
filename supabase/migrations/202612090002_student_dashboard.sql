-- WNAR student dashboard and personal practice centre
-- Apply this migration in the Supabase SQL Editor after 202612090001_study_workspace.sql.
create extension if not exists pgcrypto;

create table if not exists public.study_goals (
  user_id uuid primary key references auth.users(id) on delete cascade,
  weekly_target_minutes integer not null default 300 check (weekly_target_minutes between 60 and 1800),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.study_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 120),
  subject text,
  due_date date,
  is_done boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists study_tasks_user_due_idx on public.study_tasks(user_id, is_done, due_date);

create table if not exists public.study_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  study_file_id uuid references public.study_files(id) on delete set null,
  duration_minutes integer not null check (duration_minutes between 1 and 240),
  studied_on date not null default current_date,
  created_at timestamptz not null default now()
);
create index if not exists study_sessions_user_day_idx on public.study_sessions(user_id, studied_on desc);

create table if not exists public.study_quizzes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 100),
  subject text not null check (char_length(trim(subject)) between 1 and 60),
  source_file_id uuid references public.study_files(id) on delete set null,
  question_count integer not null default 0 check (question_count between 1 and 200),
  created_at timestamptz not null default now()
);
create index if not exists study_quizzes_user_recent_idx on public.study_quizzes(user_id, created_at desc);

create table if not exists public.study_quiz_questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.study_quizzes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  prompt text not null check (char_length(trim(prompt)) between 1 and 600),
  options text[] not null check (cardinality(options) between 2 and 4),
  correct_index integer not null check (correct_index >= 0 and correct_index < cardinality(options)),
  explanation text,
  order_index integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists study_quiz_questions_order_idx on public.study_quiz_questions(quiz_id, order_index);

create table if not exists public.study_quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.study_quizzes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  score integer not null check (score >= 0),
  total integer not null check (total > 0 and score <= total),
  answers jsonb not null default '[]'::jsonb,
  completed_at timestamptz not null default now()
);
create index if not exists study_quiz_attempts_user_recent_idx on public.study_quiz_attempts(user_id, completed_at desc);

create or replace function public.set_dashboard_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists study_goals_updated_at on public.study_goals;
create trigger study_goals_updated_at before update on public.study_goals
for each row execute function public.set_dashboard_updated_at();
drop trigger if exists study_tasks_updated_at on public.study_tasks;
create trigger study_tasks_updated_at before update on public.study_tasks
for each row execute function public.set_dashboard_updated_at();

alter table public.study_goals enable row level security;
alter table public.study_tasks enable row level security;
alter table public.study_sessions enable row level security;
alter table public.study_quizzes enable row level security;
alter table public.study_quiz_questions enable row level security;
alter table public.study_quiz_attempts enable row level security;

drop policy if exists "Students manage own study goals" on public.study_goals;
create policy "Students manage own study goals" on public.study_goals
for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "Students manage own study tasks" on public.study_tasks;
create policy "Students manage own study tasks" on public.study_tasks
for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "Students manage own study sessions" on public.study_sessions;
create policy "Students manage own study sessions" on public.study_sessions
for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "Students manage own study quizzes" on public.study_quizzes;
create policy "Students manage own study quizzes" on public.study_quizzes
for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "Students manage own quiz questions" on public.study_quiz_questions;
create policy "Students manage own quiz questions" on public.study_quiz_questions
for all to authenticated
using (
  user_id = auth.uid()
  and exists (select 1 from public.study_quizzes q where q.id = quiz_id and q.user_id = auth.uid())
)
with check (
  user_id = auth.uid()
  and exists (select 1 from public.study_quizzes q where q.id = quiz_id and q.user_id = auth.uid())
);

drop policy if exists "Students read own quiz attempts" on public.study_quiz_attempts;
create policy "Students read own quiz attempts" on public.study_quiz_attempts
for select to authenticated using (user_id = auth.uid());

drop policy if exists "Students add own quiz attempts" on public.study_quiz_attempts;
create policy "Students add own quiz attempts" on public.study_quiz_attempts
for insert to authenticated
with check (
  user_id = auth.uid()
  and exists (select 1 from public.study_quizzes q where q.id = quiz_id and q.user_id = auth.uid())
);

grant select, insert, update, delete on public.study_goals to authenticated;
grant select, insert, update, delete on public.study_tasks to authenticated;
grant select, insert, update, delete on public.study_sessions to authenticated;
grant select, insert, update, delete on public.study_quizzes to authenticated;
grant select, insert, update, delete on public.study_quiz_questions to authenticated;
grant select, insert on public.study_quiz_attempts to authenticated;
