-- Replace the legacy income/conditional-grant application with the
-- data-minimized practice-score model. Existing rows remain readable, while
-- every new protected submission uses only the new allowlist below.
begin;

alter table public.levelup_applications
  add column if not exists career_impact text;
alter table public.levelup_applications
  add column if not exists practice_score_screenshot text;
alter table public.levelup_applications
  add column if not exists financial_need_confirmed boolean;

-- Legacy columns stay available for historical test records, but new records
-- no longer need them. Do not delete existing rows as part of this migration.
alter table public.levelup_applications alter column exam_provider drop not null;
alter table public.levelup_applications alter column certification_url drop not null;
alter table public.levelup_applications alter column essay drop not null;
alter table public.levelup_applications alter column amount drop not null;
alter table public.levelup_applications alter column agreement drop not null;

drop trigger if exists levelup_income_rules on public.levelup_applications;
drop trigger if exists levelup_require_test_date on public.levelup_applications;
drop trigger if exists levelup_validate_submission on public.levelup_applications;
drop policy if exists application_submit on public.levelup_applications;

-- The old practice-test-sent state is obsolete because every applicant now
-- submits a qualifying score with the application.
update public.levelup_applications
  set status = 'In review'
  where status = 'Practice test sent';
alter table public.levelup_applications
  drop constraint if exists levelup_applications_status_check;
alter table public.levelup_applications
  add constraint levelup_applications_status_check
  check (status in ('Pending', 'In review', 'Approved', 'Rejected'));

-- Public visitors never insert directly. The protected Edge Function receives
-- only the fields on this allowlist.
revoke insert on public.levelup_applications from anon, authenticated, service_role;
revoke insert (
  id, created_at, name, email, exam_provider, certification,
  certification_url, test_date, essay, amount, agreement, status,
  practice_score, notes, age_confirmed, household_income, submission_key,
  career_impact, practice_score_screenshot, financial_need_confirmed
) on public.levelup_applications from anon, authenticated, service_role;
grant insert (
  submission_key, name, email, certification, career_impact,
  practice_score, practice_score_screenshot, financial_need_confirmed
) on public.levelup_applications to service_role;

-- ON CONFLICT retry protection needs read access to only its conflict key.
revoke select on public.levelup_applications from service_role;
revoke select (
  id, created_at, name, email, exam_provider, certification,
  certification_url, test_date, essay, amount, agreement, status,
  practice_score, notes, age_confirmed, household_income, submission_key,
  career_impact, practice_score_screenshot, financial_need_confirmed
) on public.levelup_applications from service_role;
grant select (submission_key) on public.levelup_applications to service_role;

-- Admins may record a decision and internal notes, but cannot rewrite any
-- answer or the applicant-supplied score/screenshot.
revoke update on public.levelup_applications from authenticated;
revoke update (
  id, created_at, name, email, exam_provider, certification,
  certification_url, test_date, essay, amount, agreement, status,
  practice_score, notes, age_confirmed, household_income, submission_key,
  career_impact, practice_score_screenshot, financial_need_confirmed
) on public.levelup_applications from authenticated;
grant update (status, notes) on public.levelup_applications to authenticated;

create or replace function public.levelup_validate_minimal_application()
returns trigger language plpgsql set search_path = '' as $$
declare
  screenshot_bytes bytea;
  screenshot_type text;
  response_text text;
begin
  if new.name !~ '[^[:space:]]' or new.certification !~ '[^[:space:]]' then
    raise exception 'Application text fields must not be empty.';
  end if;
  if new.email !~ '^[^[:space:]@]+@[^[:space:]@]+$' then
    raise exception 'Enter a valid email address.';
  end if;
  if new.practice_score is null or new.practice_score < 85 or new.practice_score > 100 then
    raise exception 'Practice test score must be between 85 and 100.';
  end if;
  if new.financial_need_confirmed is distinct from true then
    raise exception 'Financial need confirmation is required.';
  end if;

  response_text := regexp_replace(coalesce(new.career_impact, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if response_text = '' or length(response_text) > 2000
     or array_length(regexp_split_to_array(response_text, '[[:space:]]+'), 1) > 200 then
    raise exception 'Career or education response must be 200 words or fewer.';
  end if;

  if new.practice_score_screenshot is null
     or length(new.practice_score_screenshot) > 700000
     or new.practice_score_screenshot !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$' then
    raise exception 'Use a PNG, JPEG, or WebP screenshot no larger than 500 KB.';
  end if;
  screenshot_type := split_part(split_part(new.practice_score_screenshot, ';', 1), '/', 2);
  begin
    screenshot_bytes := decode(split_part(new.practice_score_screenshot, ',', 2), 'base64');
  exception when others then
    raise exception 'The screenshot data is invalid.';
  end;
  if octet_length(screenshot_bytes) > 512000
     or (screenshot_type = 'png' and substring(screenshot_bytes from 1 for 8) <> decode('89504e470d0a1a0a', 'hex'))
     or (screenshot_type = 'jpeg' and substring(screenshot_bytes from 1 for 3) <> decode('ffd8ff', 'hex'))
     or (screenshot_type = 'webp' and (substring(screenshot_bytes from 1 for 4) <> decode('52494646', 'hex')
                               or substring(screenshot_bytes from 9 for 4) <> decode('57454250', 'hex'))) then
    raise exception 'The screenshot does not match its format or is larger than 500 KB.';
  end if;

  new.status := 'Pending';
  new.notes := '';
  return new;
end;
$$;
revoke all on function public.levelup_validate_minimal_application() from public;
drop trigger if exists levelup_validate_minimal_application on public.levelup_applications;
create trigger levelup_validate_minimal_application
  before insert on public.levelup_applications
  for each row execute function public.levelup_validate_minimal_application();

commit;
