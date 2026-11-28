-- =====================================================================
-- CarpoolBoard Phase 0 Step 3, script 1 of 3 (READ-ONLY)
-- Database inventory, RLS policies, table and column privileges
-- =====================================================================
--
-- How to run
--   Supabase Dashboard -> SQL Editor -> paste this whole file -> Run.
--   The file is ONE select statement, so the editor shows one result
--   table. Works on the Free plan. Needs no extension.
--
-- Read-only by construction
--   * One SELECT. No INSERT/UPDATE/DELETE, DDL, GRANT, SET or COMMENT.
--   * Only catalog reads and has_*_privilege() checks, plus count(*)
--     run through query_to_xml(). The query text for each count is built
--     here from a catalog table name, and only for tables the current
--     role can already read.
--
-- What is NOT returned
--   * No row data from app tables: only row counts.
--   * From auth.users, only aggregate counts by email-domain bucket
--     (smu.edu / smu.edu subdomain / other / none). No addresses, user
--     IDs, names, tokens or password hashes.
--   * Policy expressions are shown because they are configuration.
--     Before display, any UUID, email address or key-like string in
--     them is replaced with <uuid>, <email> or <key>.
--
-- Result labels (column "result")
--   FAIL          Confirmed vulnerability. Catalog metadata alone shows
--                 that a role can reach rows or columns the design
--                 forbids: privilege + (RLS off or an unconditional
--                 permissive policy) on data that is meant to be private.
--   NEEDS REVIEW  Possibly serious, but metadata alone can't establish
--                 exploitability, e.g. an object not in the repo, or a
--                 conditional policy whose logic needs reading.
--   WARN          Known or design-level risk, or a defence layer that
--                 is missing while another layer still blocks access.
--   INFO          Inventory or context. No judgement.
--   PASS          Matches the repo's intended state.
--
-- Note: "board" tables are readable by every signed-in user BY DESIGN
-- today (threat model TM-001, rated high). Those rows show as WARN with
-- ref TM-001, not FAIL: whether outsiders can get an account depends on
-- Auth settings that SQL can't see (U-1, U-2).
-- =====================================================================

with
app_roles(role_name) as (
  values ('anon'::name), ('authenticated'::name)
),

-- Design intent for each relation the repo creates in public.
design(relname, intent) as (
  values ('profiles', 'board'),
         ('rides', 'board'),
         ('ride_requests', 'board'),
         ('driver_reviews', 'board'),
         ('driver_rating_summary', 'board'),
         ('ride_conversations', 'private'),
         ('ride_messages', 'private'),
         ('sign_in_attempts', 'internal'),
         ('auth_migration_policy_backup', 'internal')
),

-- Table privileges the repo lockdown grants (auth-2-lockdown.sql,
-- messaging-1-tables.sql). anon gets nothing.
expected_priv(relname, role_name, cmd) as (
  values ('profiles', 'authenticated', 'SELECT'),
         ('profiles', 'authenticated', 'UPDATE'),
         ('rides', 'authenticated', 'SELECT'),
         ('rides', 'authenticated', 'INSERT'),
         ('rides', 'authenticated', 'UPDATE'),
         ('rides', 'authenticated', 'DELETE'),
         ('ride_requests', 'authenticated', 'SELECT'),
         ('ride_requests', 'authenticated', 'UPDATE'),
         ('driver_reviews', 'authenticated', 'SELECT'),
         ('ride_conversations', 'authenticated', 'SELECT'),
         ('ride_messages', 'authenticated', 'SELECT')
),

-- Column privileges the repo grants to authenticated on the two tables
-- with column-level grants. '*' = every column (table-level grant).
expected_col(relname, col, cmd) as (
  values ('profiles', 'id', 'SELECT'),
         ('profiles', 'username', 'SELECT'),
         ('profiles', 'name', 'SELECT'),
         ('profiles', 'role', 'SELECT'),
         ('profiles', 'bio', 'SELECT'),
         ('profiles', 'vehicle_make_model', 'SELECT'),
         ('profiles', 'avatar_path', 'SELECT'),
         ('profiles', 'name', 'UPDATE'),
         ('profiles', 'bio', 'UPDATE'),
         ('profiles', 'vehicle_make_model', 'UPDATE'),
         ('profiles', 'avatar_path', 'UPDATE'),
         ('ride_requests', '*', 'SELECT'),
         ('ride_requests', 'status', 'UPDATE')
),

expected_pol(polname) as (
  values ('auth: signed-in users read profiles'),
         ('auth: users update own profile'),
         ('auth: signed-in users read rides'),
         ('auth: drivers post own rides'),
         ('auth: drivers edit own rides'),
         ('auth: drivers cancel own rides'),
         ('auth: signed-in users read requests'),
         ('auth: riders cancel own requests'),
         ('auth: drivers deny requests on own rides'),
         ('auth: signed-in users read reviews'),
         ('messaging: participants read own conversations'),
         ('messaging: participants read own messages')
),

cmds(cmd, polcmd) as (
  values ('SELECT', 'r'), ('INSERT', 'a'), ('UPDATE', 'w'), ('DELETE', 'd')
),

-- Every user relation in public (extension-owned objects excluded).
rels as (
  select c.oid,
         c.relname::text                    as relname,
         c.relkind::text                    as relkind,
         c.relrowsecurity                   as rls_enabled,
         c.relforcerowsecurity              as rls_forced,
         pg_get_userbyid(c.relowner)::text  as owner_name,
         coalesce(d.intent, 'unexpected')   as intent
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  left join design d on d.relname = c.relname::text
  where n.nspname = 'public'
    and c.relkind in ('r', 'p', 'v', 'm', 'f')
    and not exists (
      select 1 from pg_depend dep
      where dep.classid = 'pg_class'::regclass
        and dep.objid = c.oid
        and dep.deptype = 'e')
),

-- Row counts only, for tables the current role can read.
row_counts as (
  select r.oid,
         (xpath('/table/row/n/text()',
                query_to_xml(format('select count(*) as n from %s', r.oid::regclass),
                             false, false, '')))[1]::text as n
  from rels r
  where r.relkind in ('r', 'p', 'm')
    and has_table_privilege(r.oid, 'SELECT')
),

-- Policies with masked expression text for display.
pol as (
  select p.polrelid,
         r.relname,
         p.polname::text  as polname,
         p.polcmd::text   as polcmd,
         p.polpermissive,
         p.polroles,
         pg_get_expr(p.polqual, p.polrelid)      as using_expr,
         pg_get_expr(p.polwithcheck, p.polrelid) as check_expr,
         left(regexp_replace(regexp_replace(regexp_replace(
                coalesce(pg_get_expr(p.polqual, p.polrelid), '-'),
                '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', '<uuid>', 'g'),
                '[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+', '<email>', 'g'),
                '(eyJ[A-Za-z0-9_-]{8,}[A-Za-z0-9_.-]*|sb_secret_[A-Za-z0-9_-]+)', '<key>', 'g'), 300) as using_shown,
         left(regexp_replace(regexp_replace(regexp_replace(
                coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '-'),
                '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', '<uuid>', 'g'),
                '[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+', '<email>', 'g'),
                '(eyJ[A-Za-z0-9_-]{8,}[A-Za-z0-9_.-]*|sb_secret_[A-Za-z0-9_-]+)', '<key>', 'g'), 300) as check_shown,
         (select string_agg(case when x.roid = 0 then 'PUBLIC' else pg_get_userbyid(x.roid)::text end, ',')
          from unnest(p.polroles) as x(roid)) as roles_shown
  from pg_policy p
  join rels r on r.oid = p.polrelid
),

-- Which app role each policy applies to (directly, via PUBLIC, or via
-- role membership).
pol_role as (
  select pol.*, ar.role_name::text as role_name
  from pol
  cross join app_roles ar
  where exists (
    select 1 from unnest(pol.polroles) as pr(roid)
    where case when pr.roid = 0 then true
               else pg_has_role(ar.role_name, pr.roid, 'MEMBER') end)
),

-- Per table / role / command: do permissive policies exist, is any of
-- them unconditional (true), are they scoped to the caller (auth.uid()
-- or auth.jwt()), and is any restrictive policy present.
pol_eval as (
  select x.polrelid as oid, x.role_name, x.cmd,
         bool_or(x.polpermissive)                 as any_permissive,
         bool_or(x.polpermissive and x.uncond)    as any_unconditional,
         bool_or(x.polpermissive and x.scoped)    as any_scoped,
         bool_or(not x.polpermissive)             as any_restrictive,
         string_agg(x.polname, ', ' order by x.polname) as policy_names
  from (
    select prl.polrelid, prl.role_name, prl.polname, prl.polpermissive, c.cmd,
           case c.cmd
             when 'INSERT' then coalesce(prl.check_expr, prl.using_expr, 'true') = 'true'
             when 'UPDATE' then coalesce(prl.using_expr, 'true') = 'true'
                            and coalesce(prl.check_expr, prl.using_expr, 'true') = 'true'
             else coalesce(prl.using_expr, 'true') = 'true'
           end as uncond,
           case c.cmd
             when 'INSERT' then coalesce(prl.check_expr, prl.using_expr, '') ~ 'auth\.(uid|jwt)\(\)'
             when 'UPDATE' then coalesce(prl.using_expr, '') ~ 'auth\.(uid|jwt)\(\)'
                            and coalesce(prl.check_expr, prl.using_expr, '') ~ 'auth\.(uid|jwt)\(\)'
             else coalesce(prl.using_expr, '') ~ 'auth\.(uid|jwt)\(\)'
           end as scoped
    from pol_role prl
    join cmds c on prl.polcmd in (c.polcmd, '*')
  ) x
  group by x.polrelid, x.role_name, x.cmd
),

-- Effective privilege (includes PUBLIC and inherited grants, and
-- column-level grants) for each table / app role / command, combined
-- with the RLS state and the applicable policies.
access as (
  select r.oid, r.relname, r.relkind, r.intent, r.owner_name,
         (r.relkind in ('r', 'p') and r.rls_enabled) as rls_on,
         ar.role_name::text as role_name,
         c.cmd,
         case when c.cmd = 'DELETE' then has_table_privilege(ar.role_name, r.oid, 'DELETE')
              else has_any_column_privilege(ar.role_name, r.oid, c.cmd) end as has_priv,
         exists (select 1 from expected_priv e
                 where e.relname = r.relname
                   and e.role_name = ar.role_name::text
                   and e.cmd = c.cmd) as expected,
         coalesce(pe.any_permissive, false)    as any_permissive,
         coalesce(pe.any_unconditional, false) as any_uncond,
         coalesce(pe.any_scoped, false)        as any_scoped,
         coalesce(pe.any_restrictive, false)   as any_restrictive,
         pe.policy_names
  from rels r
  cross join app_roles ar
  cross join cmds c
  left join pol_eval pe
         on pe.oid = r.oid and pe.role_name = ar.role_name::text and pe.cmd = c.cmd
  where r.relkind in ('r', 'p', 'm', 'f')
),

access_verdict as (
  select a.*,
    case
      when not a.has_priv and a.expected then
        'INFO|Expected grant is missing. Fails closed: the app feature may not work.'
      when a.owner_name = a.role_name then
        'FAIL|The app role owns this table, so it bypasses RLS.'
      when not a.rls_on or (a.any_uncond and not a.any_restrictive) then
        case
          when a.role_name = 'anon' then
            'FAIL|Signed-out callers can ' || lower(a.cmd) || ' every row.'
          when a.cmd <> 'SELECT' then
            'FAIL|Any signed-in user can ' || lower(a.cmd) || ' every row, including other users'' rows.'
          when a.intent = 'board' then
            'WARN|Every signed-in account can read every row (board-wide read, by design today).'
          when a.intent in ('private', 'internal') then
            'FAIL|Every signed-in account can read every row of a table meant to be private.'
          else
            'NEEDS REVIEW|Every signed-in account can read every row; the table is not in the repo, so its sensitivity is unknown.'
        end
      when a.any_uncond and a.any_restrictive then
        'NEEDS REVIEW|An unconditional permissive policy is limited by a restrictive policy; read both.'
      when not a.any_permissive then
        case when a.role_name = 'anon' or not a.expected
             then 'WARN|Privilege granted but RLS blocks every row (no matching policy). One added policy would expose it.'
             else 'INFO|Granted, but no matching policy: the app cannot use this command.' end
      when a.role_name = 'anon' then
        'NEEDS REVIEW|A conditional policy lets signed-out callers reach some rows; read its expression in 1.02.'
      when a.any_scoped and a.expected then
        'PASS|Granted as in the repo, and limited to the caller''s own rows by auth.uid().'
      else
        'NEEDS REVIEW|A conditional policy that is not tied to auth.uid() decides which rows; read its expression in 1.02.'
    end as verdict
  from access a
  where a.has_priv or a.expected
),

-- Column privileges on profiles and ride_requests that differ from the repo.
colpriv as (
  select r.oid, r.relname, r.rls_enabled, a.attname::text as col,
         ar.role_name::text as role_name, c.cmd,
         has_column_privilege(ar.role_name, r.oid, a.attnum, c.cmd) as has_priv
  from rels r
  join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
  cross join app_roles ar
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE')) as c(cmd)
  where r.relname in ('profiles', 'ride_requests')
    and r.relkind in ('r', 'p')
),

findings(check_id, area, result, object, observed, expected, ref) as (

  -- 1.01 Inventory of public relations ---------------------------------
  select '1.01'::text, 'inventory'::text,
         case when r.intent = 'unexpected' then 'NEEDS REVIEW'
              when r.relkind in ('r', 'p') and not r.rls_enabled then 'WARN'
              else 'INFO' end,
         'public.' || r.relname,
         format('kind=%s; RLS enabled=%s; RLS forced=%s; owner=%s; rows=%s; design=%s',
                case r.relkind when 'r' then 'table' when 'p' then 'partitioned table'
                               when 'v' then 'view' when 'm' then 'materialized view'
                               else 'foreign table' end,
                case when r.relkind in ('r', 'p') then r.rls_enabled::text else 'n/a' end,
                case when r.relkind in ('r', 'p') then r.rls_forced::text else 'n/a' end,
                r.owner_name,
                coalesce(rc.n, case when r.relkind = 'v' then 'n/a (view)' else 'not readable' end),
                r.intent),
         case when r.intent = 'unexpected'
                then 'Not in the repo. Confirm what created it and what it holds. Its access is evaluated in 1.03.'
              when r.relkind in ('r', 'p')
                then 'RLS enabled (repo). Rows in board and messaging tables are treated as real student data.'
              else 'View: see 1.05' end,
         case when r.intent = 'unexpected' then 'U-19, TM-002' else 'U-19' end
  from rels r
  left join row_counts rc on rc.oid = r.oid

  union all
  select '1.01', 'inventory', 'NEEDS REVIEW', 'public.' || d.relname,
         'Not present in the live database',
         'Present (repo). Missing objects fail closed, but the live schema differs from the repo.',
         'U-19'
  from design d
  where not exists (select 1 from rels r where r.relname = d.relname)

  -- 1.02 RLS policies on public relations ------------------------------
  union all
  select '1.02', 'rls policy',
         case when p.polname not in (select polname from expected_pol) then 'NEEDS REVIEW'
              when exists (select 1 from pol_role pr
                           where pr.polrelid = p.polrelid and pr.polname = p.polname
                             and pr.role_name = 'anon') then 'NEEDS REVIEW'
              else 'INFO' end,
         format('public.%s / "%s"', p.relname, p.polname),
         format('command=%s; %s; roles=%s; using=%s; with check=%s',
                case p.polcmd when 'r' then 'SELECT' when 'a' then 'INSERT' when 'w' then 'UPDATE'
                              when 'd' then 'DELETE' else 'ALL' end,
                case when p.polpermissive then 'permissive' else 'restrictive' end,
                p.roles_shown, p.using_shown, p.check_shown),
         case when p.polname in (select polname from expected_pol)
                then 'Policy name matches the repo. Its effect is evaluated in 1.03.'
              else 'Policy name not in the repo. Read the expression. Its effect is evaluated in 1.03.' end,
         'TM-001, TM-002'
  from pol p

  union all
  select '1.02', 'rls policy', 'INFO', format('"%s"', e.polname),
         'Not present in the live database',
         'Present (repo). A missing policy fails closed, so the matching app feature may not work.',
         'TM-002'
  from expected_pol e
  where not exists (select 1 from pol p where p.polname = e.polname)

  -- 1.03 Effective access: privileges combined with RLS ----------------
  union all
  select '1.03', 'effective access',
         split_part(v.verdict, '|', 1),
         format('public.%s / %s / %s', v.relname, v.role_name, v.cmd),
         format('%s Privilege=%s; RLS on=%s; applicable permissive policies=[%s]; unconditional=%s; caller-scoped=%s; restrictive present=%s',
                split_part(v.verdict, '|', 2), v.has_priv, v.rls_on, coalesce(v.policy_names, 'none'),
                v.any_uncond, v.any_scoped, v.any_restrictive),
         case when v.expected then 'Granted in the repo lockdown, with rows limited by RLS'
              else 'Not granted in the repo' end
           || ' (design: ' || v.intent || ')',
         case when v.intent = 'board' and v.role_name = 'authenticated' and v.cmd = 'SELECT'
              then 'TM-001' else 'TM-001, TM-002' end
  from access_verdict v

  -- 1.04 Column privileges that differ from the repo -------------------
  union all
  select '1.04', 'column privilege',
         case
           when not cp.rls_enabled
                or (coalesce(pe.any_unconditional, false) and not coalesce(pe.any_restrictive, false)) then
             case when cp.role_name = 'anon' or cp.cmd <> 'SELECT' then 'FAIL' else 'NEEDS REVIEW' end
           when coalesce(pe.any_permissive, false) then 'NEEDS REVIEW'
           else 'WARN'
         end,
         format('public.%s.%s / %s / %s', cp.relname, cp.col, cp.role_name, cp.cmd),
         format('Column privilege granted; RLS on=%s; applicable permissive policies=[%s]; unconditional=%s',
                cp.rls_enabled, coalesce(pe.policy_names, 'none'), coalesce(pe.any_unconditional, false)),
         case when cp.cmd = 'SELECT'
                then 'Not granted in the repo. FAIL only if signed-out callers can read it; for signed-in users, check what the column holds.'
              else 'Not granted in the repo. FAIL when every row is writable; NEEDS REVIEW when only the user''s own row is (the user can change this column on their own row).' end,
         'U-16, TM-002'
  from colpriv cp
  left join pol_eval pe on pe.oid = cp.oid and pe.role_name = cp.role_name and pe.cmd = cp.cmd
  where cp.has_priv
    and not (cp.relname = 'profiles' and cp.col = 'email' and cp.cmd = 'SELECT' and cp.role_name = 'authenticated')
    and (cp.role_name = 'anon'
         or not exists (select 1 from expected_col e
                        where e.relname = cp.relname and e.cmd = cp.cmd
                          and (e.col = cp.col or e.col = '*')))

  -- 1.04 Sensitive columns: email, request reasons, locations ----------
  union all
  select '1.04', 'sensitive column',
         case
           when not s.readable then 'PASS'
           when s.col = 'email' then
             case when not s.rls_enabled or (s.uncond and not s.restrictive) then 'FAIL'
                  when s.permissive then 'NEEDS REVIEW'
                  else 'WARN' end
           when not s.rls_enabled or s.uncond then 'WARN'
           else 'INFO'
         end,
         format('public.%s.%s / authenticated / SELECT', s.relname, s.col),
         format('readable=%s; RLS on=%s; unconditional read policy=%s', s.readable, s.rls_enabled, s.uncond),
         case when s.col = 'email'
                then 'Not readable by signed-in users (column grant excludes email, auth-2-lockdown.sql:150)'
              else 'Visible to every signed-in account today. Planned follow-up: limit to the rider and the driver' end,
         case when s.col = 'email' then 'U-16, TM-001' else 'TM-001' end
  from (
    select r.relname, a.attname::text as col, r.rls_enabled,
           has_column_privilege('authenticated', r.oid, a.attnum, 'SELECT') as readable,
           coalesce(pe.any_unconditional, false) as uncond,
           coalesce(pe.any_permissive, false)    as permissive,
           coalesce(pe.any_restrictive, false)   as restrictive
    from rels r
    join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
    left join pol_eval pe on pe.oid = r.oid and pe.role_name = 'authenticated' and pe.cmd = 'SELECT'
    where r.relkind in ('r', 'p')
      and (r.relname, a.attname::text) in (
            values ('profiles', 'email'),
                   ('ride_requests', 'reason'),
                   ('rides', 'pickup_lat'), ('rides', 'pickup_lng'), ('rides', 'pickup_label'),
                   ('rides', 'destination_lat'), ('rides', 'destination_lng'), ('rides', 'destination_label'))
  ) s

  -- 1.05 Views: do they run as the caller (security_invoker)? ----------
  union all
  select '1.05', 'view',
         case
           when r.intent = 'unexpected' then 'NEEDS REVIEW'
           when not v.inv and v.anon_sel then 'NEEDS REVIEW'
           when v.app_write then 'NEEDS REVIEW'
           when not v.inv and v.auth_sel then 'WARN'
           when v.inv and v.anon_sel then 'WARN'
           else 'PASS'
         end,
         'public.' || r.relname,
         format('security_invoker=%s; anon SELECT=%s; authenticated SELECT=%s; app-role write privilege=%s',
                v.inv, v.anon_sel, v.auth_sel, v.app_write),
         'security_invoker=true, so base-table RLS applies; SELECT for authenticated only; no write privilege (prototype-6-reviews.sql:305, auth-2-lockdown.sql:164). A view without security_invoker runs as its owner and bypasses RLS.',
         'TM-001'
  from rels r
  cross join lateral (
    select coalesce((select lower(o.option_value) in ('true', 'on', '1', 'yes')
                     from pg_options_to_table((select c.reloptions from pg_class c where c.oid = r.oid)) o
                     where o.option_name = 'security_invoker'), false) as inv,
           has_table_privilege('anon', r.oid, 'SELECT')          as anon_sel,
           has_table_privilege('authenticated', r.oid, 'SELECT') as auth_sel,
           has_table_privilege('anon', r.oid, 'INSERT,UPDATE,DELETE')
             or has_table_privilege('authenticated', r.oid, 'INSERT,UPDATE,DELETE') as app_write
  ) v
  where r.relkind = 'v'

  -- 1.06 Accounts: aggregate counts only (no addresses or IDs) ---------
  union all
  select '1.06', 'accounts',
         case when u.bucket in ('other domain', 'no email') or u.is_anon then 'NEEDS REVIEW'
              else 'INFO' end,
         format('auth.users / %s / %s%s',
                u.bucket,
                case when u.confirmed then 'email confirmed' else 'email not confirmed' end,
                case when u.is_anon then ' / anonymous sign-in' else '' end),
         format('accounts=%s; banned now=%s; soft-deleted=%s', u.n, u.banned, u.deleted),
         case when u.is_anon
                then 'Anonymous users get the authenticated role and can read the board. Confirm whether anonymous sign-ins are on.'
              when u.bucket in ('other domain', 'no email')
                then 'Not a vulnerability by itself. The owner decides which accounts are approved exceptions (U-4). Until access is restricted, they can read the board.'
              else 'SMU accounts. Treat their board and message rows as real student data. Demo accounts in this same database do not isolate it.' end,
         'U-4, TM-001'
  from (
    select x.bucket, x.confirmed, x.is_anon,
           count(*)                         as n,
           count(*) filter (where x.banned)  as banned,
           count(*) filter (where x.deleted) as deleted
    from (
      select case
               when au.email is null or au.email = '' then 'no email'
               when lower(split_part(au.email, '@', 2)) = 'smu.edu' then 'smu.edu'
               when lower(split_part(au.email, '@', 2)) like '%.smu.edu' then 'smu.edu subdomain'
               else 'other domain'
             end as bucket,
             au.email_confirmed_at is not null as confirmed,
             coalesce((to_jsonb(au) ->> 'is_anonymous')::boolean, false) as is_anon,
             coalesce((to_jsonb(au) ->> 'banned_until')::timestamptz > now(), false) as banned,
             (to_jsonb(au) ->> 'deleted_at') is not null as deleted
      from auth.users au
    ) x
    group by x.bucket, x.confirmed, x.is_anon
  ) u

  -- 1.07 Realtime publication membership -------------------------------
  union all
  select '1.07', 'realtime',
         case when p.puballtables then 'WARN' else 'INFO' end,
         'publication ' || p.pubname::text,
         case when p.puballtables then 'Publishes ALL tables'
              else 'public tables published: ' || coalesce((
                     select string_agg(pt.tablename::text, ', ' order by pt.tablename)
                     from pg_publication_tables pt
                     where pt.pubname = p.pubname and pt.schemaname = 'public'), 'none') end,
         'The app does not use Realtime (repo). Realtime change feeds check RLS for each subscriber. A published private table would rely on 1.03 being correct.',
         'TM-001'
  from pg_publication p

  -- 1.08 Privileges RLS does not cover (TRUNCATE, TRIGGER, REFERENCES) -
  union all
  select '1.08', 'non-RLS privilege', 'WARN',
         format('public.%s / %s', r.relname, ar.role_name),
         'Holds at least one of TRUNCATE, TRIGGER or REFERENCES. TRUNCATE ignores RLS.',
         'None for app roles. The Data API cannot issue these commands, so they are not reachable today.',
         'TM-002'
  from rels r
  cross join app_roles ar
  where r.relkind in ('r', 'p')
    and has_table_privilege(ar.role_name, r.oid, 'TRUNCATE,TRIGGER,REFERENCES')
)

select check_id, area, result, object, observed, expected, ref
from (
  select f.*,
         case f.result when 'FAIL' then 1 when 'NEEDS REVIEW' then 2 when 'WARN' then 3
                       when 'INFO' then 4 when 'PASS' then 5 else 6 end as sort_rank
  from findings f
  union all
  select '0.00', 'summary', 'INFO', 'script 1 of 3: inventory, RLS, privileges',
         coalesce((select string_agg(s.result || '=' || s.n, ', ' order by s.result)
                   from (select result, count(*) as n from findings group by result) s), 'no rows'),
         'FAIL = confirmed by metadata; NEEDS REVIEW = exploitability not provable from metadata; WARN = known/design risk or one missing layer',
         null::text,
         0
) as report
order by sort_rank, check_id, object;
