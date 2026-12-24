-- HIVEDX project tracker: database set-up. Safe to run again; it keeps existing data.
-- Tables live in a private schema. The web app can only call public.tracker_api(),
-- which checks the private code carried in the link.

create extension if not exists pg_cron;
create extension if not exists pg_net;

create schema if not exists app;
revoke all on schema app from public;

create table if not exists app.settings (
  id int primary key default 1 check (id = 1),
  client text not null default 'Pernod Ricard',
  edit_key text not null default replace(gen_random_uuid()::text, '-', ''),
  view_key text not null default replace(gen_random_uuid()::text, '-', ''),
  site_url text not null default 'https://chiragsoni2-dot.github.io/pr-project-tracker/',
  owner_name text not null default 'Gaurav',
  owner_mobile text,
  remind_at time not null default '10:00',
  wa_token text,
  wa_phone_id text,
  wa_template text not null default 'project_tracker_reminder',
  wa_lang text not null default 'en',
  last_sent_on date,
  last_request_id bigint,
  last_result text
);
-- People who get a copy of the owner's reminder: [{"name": "...", "mobile": "+91 ..."}]
alter table app.settings add column if not exists cc jsonb not null default '[]';
alter table app.settings add column if not exists wa_cc_template text not null default 'project_tracker_copy';
-- One row per message, so each person's delivery request can be checked
create table if not exists app.sends (
  id bigint generated always as identity primary key,
  name text not null, mobile text not null, request_id bigint, result text not null default 'Sending',
  sent_at timestamptz not null default now()
);
insert into app.settings (id) values (1) on conflict do nothing;

create table if not exists app.contacts (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  designation text not null,
  mobile text not null,
  email text not null,
  last_used_at timestamptz not null default now()
);
create unique index if not exists contacts_email_key on app.contacts (lower(email));

create table if not exists app.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 200),
  contact_id uuid not null references app.contacts (id),
  event_date date not null,
  design_date date,
  design_sent_on date,
  design_asked_on date,
  cost_date date,
  cost_sent_on date,
  cost_asked_on date,
  status text not null default 'pitch'
    check (status in ('pitch','execution','po_awaited','invoice_due','invoice_raised','closed')),
  status_changed_at timestamptz not null default now(),
  remarks text not null default '' check (length(remarks) <= 4000),
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table app.settings enable row level security;
alter table app.contacts enable row level security;
alter table app.projects enable row level security;
alter table app.sends enable row level security;

create or replace function app.today() returns date language sql stable set search_path = ''
as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

-- Every design / cost submission still open on a live project
create or replace view app.open_items as
  select p.id, p.name, i.item, i.due
  from app.projects p
  cross join lateral (values ('Design', p.design_date, p.design_sent_on),
                             ('Cost',   p.cost_date,   p.cost_sent_on)) i(item, due, sent)
  where p.removed_at is null and p.status in ('pitch','execution')
    and i.due is not null and i.sent is null;

-- What the remarks ask for. 'daily' = follow-ups and anything pending, every day until the remark changes, the project
-- closes or, for a PO, the status moves past it. 'event' = jobs "to be" done, from 3 days before the event.
create or replace view app.remark_items as
  select p.id, p.name, p.event_date, 'daily' as kind, l.n,
    left(case when l.said ~* '\m(the |our )?client\M(?! (servicing|meeting|brief))'
                then regexp_replace(l.said, '\m(the |our )?client\M(?! (servicing|meeting|brief))', replace(c.full_name, '\', ''), 'i')
              when position(lower(split_part(c.full_name, ' ', 1)) in lower(l.said)) > 0 then l.said
              else l.said || ' (client: ' || c.full_name || ')' end, 160) as todo,
    l.said ~* '\m(p\.?o\.?|purchase order)\M' as about_po
  from app.projects p join app.contacts c on c.id = p.contact_id
  cross join lateral (select n, rtrim(trim(regexp_replace(x, '\s+', ' ', 'g')), '.;, ') as said
    from regexp_split_to_table(p.remarks, '\n+|;\s+|(?<=[.!?])\s+(?=[[:upper:][:digit:]])') with ordinality q(x, n)) l
  where p.removed_at is null and p.status <> 'closed'
    and l.said ~* '\m(follow(ing)?[ -]?ups?|chase|remind(er)?|needs? to|pending|awaiting|awaited|waiting (for|on)|(check|confirm|speak|coordinate) with|(call|ask) (the )?client)\M'
    and l.said !~* '\m(no need|not (needed|required|pending)|no longer|(nothing|no|none) (is )?(pending|follow)|(do not|don.?t) (follow|chase|remind))|\m(done|completed)\W*$'
    and not (l.said ~* '\m(p\.?o\.?|purchase order)\M' and p.status in ('invoice_due','invoice_raised'))
  union all
  select p.id, p.name, p.event_date, 'event', 1, left(rtrim(trim(regexp_replace(p.remarks, '\s+', ' ', 'g')), '. '), 160), false
  from app.projects p
  where p.removed_at is null and p.status in ('pitch','execution') and p.event_date >= app.today() and p.remarks ~* '\mto be \w+';

-- The daily reminder. sep = line break for a chat message, ' | ' for a WhatsApp template.
create or replace function app.reminder_body(flat boolean) returns text
language plpgsql stable set search_path = '' as $$
declare
  t date := app.today();
  b text := case when flat then '' else '*' end;
  dot text := case when flat then '' else '• ' end;
  sep text := case when flat then '; ' else E'\n' end;
  gap text := case when flat then ' | ' else E'\n\n' end;
  parts text[] := '{}';
  s text;
begin
  select string_agg(dot || name || ': ' || item || ' was due ' || to_char(due, 'FMDD Mon')
    || ' (' || (t - due) || case when t - due = 1 then ' day late)' else ' days late)' end, sep order by due, name)
    into s from app.open_items where due < t;
  if s is not null then parts := parts || (b || 'Pending, please send or update' || b || case when flat then ': ' else sep end || s); end if;

  select string_agg(dot || name || ': ' || item, sep order by name, item desc) into s from app.open_items where due = t;
  if s is not null then parts := parts || (b || 'Due today' || b || case when flat then ': ' else sep end || s); end if;

  select string_agg(dot || name || ': ' || todo, sep order by event_date, name, n) into s from app.remark_items where kind = 'daily';
  if s is not null then parts := parts || (b || 'Follow up today' || b || case when flat then ': ' else sep end || s); end if;

  select string_agg(dot || name || ': ' || item || ' on ' || to_char(due, 'Dy, FMDD Mon'), sep order by due, name)
    into s from app.open_items where due > t and due <= t + 3;
  if s is not null then parts := parts || (b || 'Coming up in 3 days' || b || case when flat then ': ' else sep end || s); end if;

  select string_agg(dot || name || ' (' || to_char(event_date, 'FMDD Mon') || '): ' || todo, sep order by event_date, name)
    into s from (select distinct name, event_date, todo from app.remark_items r where kind = 'event' and event_date <= t + 3
      and not exists (select 1 from app.remark_items d where d.id = r.id and d.kind = 'daily')) e;
  if s is not null then parts := parts || (b || 'To do for events in 3 days' || b || case when flat then ': ' else sep end || s); end if;

  select string_agg(dot || name || ' (event was ' || to_char(event_date, 'FMDD Mon') || ')', sep order by event_date, name)
    into s from app.projects where removed_at is null and status in ('pitch','execution') and event_date < t;
  if s is not null then parts := parts || (b || 'Event date over, please change the status' || b || case when flat then ': ' else sep end || s); end if;

  select string_agg(dot || p.name || case p.status when 'po_awaited' then ': follow up with ' || c.full_name || ' for the PO' else ': invoice to be raised' end, sep order by p.event_date, p.name)
    into s from app.projects p join app.contacts c on c.id = p.contact_id where p.removed_at is null and (p.status = 'invoice_due'
      or p.status = 'po_awaited' and not exists (select 1 from app.remark_items r where r.id = p.id and r.about_po));
  if s is not null then parts := parts || (b || 'PO and invoice follow-up' || b || case when flat then ': ' else sep end || s); end if;

  if cardinality(parts) = 0 then return 'No deadlines in the next 3 days and nothing pending.'; end if;
  s := array_to_string(parts, gap);
  -- WhatsApp templates refuse line breaks and long text in a field
  if flat then
    s := regexp_replace(s, '\s+', ' ', 'g');
    if length(s) > 700 then s := regexp_replace(left(s, 670), '\s+\S*$', '') || ' ... and more in the tracker'; end if;
  end if;
  return s;
end $$;

create or replace function app.reminder_text() returns text
language sql stable set search_path = '' as $$
  select '*Good morning ' || s.owner_name || '*' || E'\n' || s.client || ' tracker, '
    || to_char(app.today(), 'Dy, FMDD Mon') || E'\n\n' || app.reminder_body(false)
    || E'\n\n' || 'Please update the tracker today:' || E'\n' || s.site_url || '#k=' || s.edit_key
  from app.settings s
$$;

-- Sends through the official WhatsApp Business (Cloud) API. The owner gets the reminder, everyone on cc
-- gets a copy with a view-only link. Pass a mobile number to send to that person alone.
-- Returns false if WhatsApp isn't connected yet.
drop function if exists app.send_reminder();
create or replace function app.send_reminder(only_to text default null) returns boolean
language plpgsql set search_path = '' as $$
declare s app.settings; r record; rid bigint; vals text[]; day text := to_char(app.today(), 'Dy, FMDD Mon');
begin
  select * into s from app.settings where id = 1;
  if s.wa_token is null or s.wa_phone_id is null or s.owner_mobile is null then return false; end if;
  for r in
    select s.owner_name as name, s.owner_mobile as mobile, true as is_owner
    union all select c ->> 'name', c ->> 'mobile', false from jsonb_array_elements(s.cc) c
  loop
    continue when only_to is not null and regexp_replace(only_to, '\D', '', 'g') <> regexp_replace(r.mobile, '\D', '', 'g');
    vals := case when r.is_owner then array[r.name, day, app.reminder_body(true), s.site_url || '#k=' || s.edit_key]
                 else array[r.name, s.owner_name, day, app.reminder_body(true), s.site_url || 'tracker.html#k=' || s.view_key] end;
    select net.http_post(
      url := 'https://graph.facebook.com/v23.0/' || s.wa_phone_id || '/messages',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || s.wa_token),
      body := jsonb_build_object(
        'messaging_product', 'whatsapp', 'to', regexp_replace(r.mobile, '\D', '', 'g'), 'type', 'template',
        'template', jsonb_build_object('name', case when r.is_owner then s.wa_template else s.wa_cc_template end,
          'language', jsonb_build_object('code', s.wa_lang),
          'components', jsonb_build_array(jsonb_build_object('type', 'body', 'parameters',
            (select jsonb_agg(jsonb_build_object('type', 'text', 'text', v) order by n) from unnest(vals) with ordinality u(v, n))))))
    ) into rid;
    insert into app.sends (name, mobile, request_id) values (r.name, r.mobile, rid);
  end loop;
  return true;
end $$;

-- Runs every 10 minutes: records how earlier sends went, then sends once a day at the chosen time.
create or replace function app.tick() returns void
language plpgsql set search_path = '' as $$
declare s app.settings; r record; n timestamp := now() at time zone 'Asia/Kolkata';
begin
  select * into s from app.settings where id = 1;
  if s.last_request_id is not null then  -- number registration
    select status_code, content::text as content, error_msg into r from net._http_response where id = s.last_request_id;
    if found then
      update app.settings set last_request_id = null, last_result =
        case when r.status_code between 200 and 299 then 'Number registered, ' || to_char(n, 'FMDD Mon HH24:MI')
             else 'Registration failed: ' || left(coalesce(r.error_msg, r.content, 'no reply'), 300) end where id = 1;
    end if;
  end if;
  update app.sends d set request_id = null, result =
      case when h.status_code between 200 and 299 then 'Accepted by WhatsApp'
           else 'Failed: ' || left(coalesce(h.error_msg, h.content::text, 'no reply'), 300) end
    from net._http_response h where h.id = d.request_id;
  delete from app.sends where sent_at < now() - interval '30 days';
  if s.last_sent_on is distinct from n::date and n::time >= s.remind_at then
    if app.send_reminder() then update app.settings set last_sent_on = n::date where id = 1; end if;
  end if;
end $$;

-- One-time step Meta requires before a number can send: registers it with a 6 digit PIN. The PIN is not stored.
create or replace function app.register_number(pin text) returns boolean
language plpgsql set search_path = '' as $$
declare s app.settings; rid bigint;
begin
  select * into s from app.settings where id = 1;
  if s.wa_token is null or s.wa_phone_id is null then return false; end if;
  select net.http_post(
    url := 'https://graph.facebook.com/v23.0/' || s.wa_phone_id || '/register',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || s.wa_token),
    body := jsonb_build_object('messaging_product', 'whatsapp', 'pin', pin)) into rid;
  update app.settings set last_request_id = rid, last_result = 'Registering' where id = 1;
  return true;
end $$;

create or replace function app.state(role text) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'role', role, 'client', s.client, 'today', app.today(), 'view_key', s.view_key,
    'projects', coalesce((select jsonb_agg(to_jsonb(p) - 'contact_id'
        || jsonb_build_object('nudge', (select min(r.kind) from app.remark_items r where r.id = p.id), 'contact', to_jsonb(c) - 'last_used_at') order by p.event_date, p.created_at)
        from app.projects p join app.contacts c on c.id = p.contact_id), '[]'::jsonb),
    'contacts', case when role = 'edit' then coalesce((select jsonb_agg(to_jsonb(c) order by c.last_used_at desc) from app.contacts c), '[]'::jsonb) end,
    'settings', case when role = 'edit' then jsonb_build_object('owner_name', s.owner_name, 'owner_mobile', s.owner_mobile,
        'remind_at', to_char(s.remind_at, 'HH24:MI'), 'connected', s.wa_token is not null and s.wa_phone_id is not null,
        'wa_phone_id', s.wa_phone_id, 'wa_template', s.wa_template, 'wa_lang', s.wa_lang, 'last_result', s.last_result,
        'cc', s.cc, 'wa_cc_template', s.wa_cc_template,
        'sends', coalesce((select jsonb_agg(jsonb_build_object('name', q.name, 'result', q.result, 'at', q.sent_at) order by q.id desc)
          from (select * from app.sends order by id desc limit 5) q), '[]'::jsonb)) end,
    'reminder', case when role = 'edit' then app.reminder_text() end)
  from app.settings s where s.id = 1
$$;

create or replace function public.tracker_api(k text, action text default 'load', p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s app.settings; role text; c jsonb := p -> 'contact'; cid uuid; pid uuid := nullif(p ->> 'id', '')::uuid;
  t date := app.today();
begin
  select * into s from app.settings where id = 1;
  role := case k when s.edit_key then 'edit' when s.view_key then 'view' end;
  if role is null then raise exception 'bad_key' using errcode = 'P0001'; end if;
  if action <> 'load' and role <> 'edit' then raise exception 'read_only' using errcode = 'P0001'; end if;

  if action = 'save' then
    if coalesce(trim(p ->> 'name'), '') = '' or coalesce(p ->> 'event_date', '') = '' then raise exception 'missing_project'; end if;
    if coalesce(trim(c ->> 'full_name'), '') !~ '\S+\s+\S+' or coalesce(trim(c ->> 'designation'), '') = ''
       or length(regexp_replace(coalesce(c ->> 'mobile', ''), '\D', '', 'g')) < 10
       or coalesce(c ->> 'email', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'missing_contact'; end if;
    cid := nullif(c ->> 'id', '')::uuid;
    if cid is null then select id into cid from app.contacts where lower(email) = lower(trim(c ->> 'email')); end if;
    if cid is null then
      insert into app.contacts (full_name, designation, mobile, email)
      values (trim(c ->> 'full_name'), trim(c ->> 'designation'), trim(c ->> 'mobile'), trim(c ->> 'email')) returning id into cid;
    else
      update app.contacts set full_name = trim(c ->> 'full_name'), designation = trim(c ->> 'designation'),
        mobile = trim(c ->> 'mobile'), email = trim(c ->> 'email'), last_used_at = now() where id = cid;
    end if;
    if pid is null then
      insert into app.projects (name, contact_id, event_date, design_date, cost_date, status, remarks)
      values (trim(p ->> 'name'), cid, (p ->> 'event_date')::date, nullif(p ->> 'design_date', '')::date,
        nullif(p ->> 'cost_date', '')::date, coalesce(p ->> 'status', 'pitch'), coalesce(p ->> 'remarks', ''));
    else
      update app.projects set name = trim(p ->> 'name'), contact_id = cid, event_date = (p ->> 'event_date')::date,
        design_date = nullif(p ->> 'design_date', '')::date, cost_date = nullif(p ->> 'cost_date', '')::date,
        remarks = coalesce(p ->> 'remarks', remarks), updated_at = now() where id = pid;
    end if;

  elsif action = 'status' then
    update app.projects set status = p ->> 'status', status_changed_at = now(), updated_at = now() where id = pid;

  elsif action = 'remarks' then
    update app.projects set remarks = coalesce(p ->> 'remarks', ''), updated_at = now() where id = pid;

  elsif action = 'answer' then  -- item: design | cost, answer: sent | pending
    if p ->> 'item' = 'design' then
      update app.projects set design_sent_on = case when p ->> 'answer' = 'sent' then t end, design_asked_on = t, updated_at = now() where id = pid;
    elsif p ->> 'item' = 'cost' then
      update app.projects set cost_sent_on = case when p ->> 'answer' = 'sent' then t end, cost_asked_on = t, updated_at = now() where id = pid;
    end if;

  elsif action = 'remove' then
    update app.projects set removed_at = now(), updated_at = now() where id = pid;

  elsif action = 'restore' then
    update app.projects set removed_at = null, updated_at = now() where id = pid;

  elsif action = 'settings' then
    if p ? 'cc' and (jsonb_typeof(p -> 'cc') <> 'array' or jsonb_array_length(p -> 'cc') > 4 or exists (
        select 1 from jsonb_array_elements(p -> 'cc') e where coalesce(trim(e ->> 'name'), '') = ''
          or length(regexp_replace(coalesce(e ->> 'mobile', ''), '\D', '', 'g')) < 10)) then raise exception 'bad_cc'; end if;
    update app.settings set
      owner_name = coalesce(nullif(trim(p ->> 'owner_name'), ''), owner_name),
      owner_mobile = nullif(trim(p ->> 'owner_mobile'), ''),
      remind_at = coalesce(nullif(p ->> 'remind_at', '')::time, remind_at),
      wa_token = coalesce(nullif(trim(p ->> 'wa_token'), ''), wa_token),
      wa_phone_id = nullif(regexp_replace(coalesce(p ->> 'wa_phone_id', ''), '\D', '', 'g'), ''),
      wa_template = coalesce(nullif(trim(p ->> 'wa_template'), ''), wa_template),
      wa_lang = coalesce(nullif(trim(p ->> 'wa_lang'), ''), wa_lang),
      wa_cc_template = coalesce(nullif(trim(p ->> 'wa_cc_template'), ''), wa_cc_template),
      cc = coalesce(p -> 'cc', cc)
    where id = 1;

  elsif action = 'test_reminder' then
    if not app.send_reminder(nullif(p ->> 'mobile', '')) then raise exception 'not_connected'; end if;

  elsif action = 'register' then
    if coalesce(p ->> 'pin', '') !~ '^[0-9]{6}$' then raise exception 'bad_pin'; end if;
    if not app.register_number(p ->> 'pin') then raise exception 'not_connected'; end if;

  elsif action <> 'load' then
    raise exception 'unknown_action';
  end if;

  return app.state(role);
end $$;

revoke all on all functions in schema app from public;
revoke all on function public.tracker_api(text, text, jsonb) from public;
grant execute on function public.tracker_api(text, text, jsonb) to anon;

select cron.schedule('tracker-daily-reminder', '*/10 * * * *', 'select app.tick()');
