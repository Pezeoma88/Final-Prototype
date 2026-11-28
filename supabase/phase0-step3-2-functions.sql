-- =====================================================================
-- CarpoolBoard Phase 0 Step 3, script 2 of 3 (READ-ONLY)
-- Function permissions, SECURITY DEFINER, search paths, triggers, roles
-- =====================================================================
--
-- How to run
--   Supabase Dashboard -> SQL Editor -> paste this whole file -> Run.
--   ONE select statement, so the editor shows one result table. Works on
--   the Free plan. Needs no extension.
--
-- Read-only by construction
--   One SELECT over system catalogs (pg_proc, pg_trigger, pg_roles,
--   pg_auth_members, pg_default_acl, pg_event_trigger, pg_namespace)
--   plus has_*_privilege() checks. Nothing is written or changed.
--
-- What is NOT returned
--   * Function source code. Only md5(prosrc), a hash of the body, so it
--     can be compared with the repo locally. No string inside a function
--     (for example a hard-coded key) can appear in the output.
--   * Trigger definitions (pg_get_triggerdef) or arguments. Dashboard
--     "Database Webhooks" keep request headers, which may hold an API
--     key, in trigger arguments. Script 3 checks those as true/false only.
--   * Role passwords. pg_authid is not read, and the rolpassword column of
--     pg_roles is not selected.
--
-- Result labels: FAIL / NEEDS REVIEW / WARN / INFO / PASS, as in
-- script 1. FAIL is used only when the catalog alone proves the problem.
--
-- Why mutable search_path is never FAIL here
--   Exploiting it needs a caller who can CREATE objects in a schema on
--   the path. The Data API cannot run DDL, so metadata can't prove that.
--   It is WARN, or NEEDS REVIEW when an app role can CREATE in public or
--   extensions (2.03).
-- =====================================================================

with
app_roles(role_name) as (
  values ('anon'::name), ('authenticated'::name)
),

grant_roles(role_name) as (
  values ('public'::name), ('anon'::name), ('authenticated'::name)
),

-- Functions the repo defines in public, and who should be able to
-- execute them. kind: rpc = called by the app; helper = called by the
-- app or by other functions; trigger = trigger only; legacy = pre-auth
-- function that takes caller-supplied IDs and was revoked by
-- auth-2-lockdown.sql:294-296.
expected_fn(fname, exp_anon, exp_auth, kind) as (
  values ('is_username_available',              true,  true,  'rpc'),
         ('submit_my_ride_request',             false, true,  'rpc'),
         ('submit_my_driver_review',            false, true,  'rpc'),
         ('accept_my_ride_request',             false, true,  'rpc'),
         ('ride_conversation_state',            false, true,  'helper'),
         ('list_my_ride_conversations',         false, true,  'rpc'),
         ('open_my_ride_conversation',          false, true,  'rpc'),
         ('send_my_ride_message',               false, true,  'rpc'),
         ('list_my_ride_conversation_previews', false, true,  'rpc'),
         ('handle_new_auth_user',               false, false, 'trigger'),
         ('prevent_past_departure',             false, false, 'trigger'),
         ('ride_messages_check_participant',    false, false, 'trigger'),
         ('prevent_self_request',               false, false, 'trigger'),
         ('submit_ride_request',                false, false, 'legacy'),
         ('submit_driver_review',               false, false, 'legacy'),
         ('accept_ride_request',                false, false, 'legacy')
),

fns as (
  select p.oid,
         p.proname::text                         as fname,
         p.oid::regprocedure::text               as signature,
         p.prosecdef,
         pg_get_userbyid(p.proowner)::text       as owner_name,
         l.lanname::text                         as lang,
         p.prorettype = 'trigger'::regtype       as is_trigger,
         md5(coalesce(p.prosrc, ''))             as body_md5,
         (select string_agg(cfg, ',') from unnest(p.proconfig) as cfg
          where cfg like 'search_path=%')        as search_path_cfg,
         coalesce(p.prosrc, '') ~ 'auth\.(uid|jwt)\(\)' as refs_caller,
         coalesce(array_to_string(p.proargnames, ','), '')
           ~ '(rider|driver|reviewer|user|profile)_id' as takes_identity_arg,
         coalesce(e.kind, 'unexpected')          as kind,
         coalesce(e.exp_anon, false)             as exp_anon,
         coalesce(e.exp_auth, false)             as exp_auth,
         has_function_privilege('public', p.oid, 'EXECUTE')        as x_public,
         has_function_privilege('anon', p.oid, 'EXECUTE')          as x_anon,
         has_function_privilege('authenticated', p.oid, 'EXECUTE') as x_auth
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  join pg_language l on l.oid = p.prolang
  left join expected_fn e on e.fname = p.proname::text
  where n.nspname = 'public'
    and p.prokind in ('f', 'p')
    and not exists (
      select 1 from pg_depend d
      where d.classid = 'pg_proc'::regclass
        and d.objid = p.oid
        and d.deptype = 'e')
),

-- CREATE on schemas that are on the Data API search path.
path_create as (
  select n.nspname::text as nsp, gr.role_name::text as role_name,
         has_schema_privilege(gr.role_name, n.oid, 'CREATE') as can_create
  from pg_namespace n
  cross join grant_roles gr
  where n.nspname in ('public', 'extensions')
),

app_can_create as (
  select coalesce(bool_or(can_create), false) as any_create from path_create
),

-- Non-internal triggers on public tables and on auth.users.
trg as (
  select t.tgname::text       as tgname,
         n.nspname::text      as tbl_schema,
         c.relname::text      as tbl,
         t.tgenabled::text    as enabled,
         fpn.nspname::text    as fn_schema,
         pf.proname::text     as fn_name,
         pf.prosecdef         as fn_secdef,
         md5(coalesce(pf.prosrc, '')) as fn_md5
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  join pg_proc pf on pf.oid = t.tgfoid
  join pg_namespace fpn on fpn.oid = pf.pronamespace
  where not t.tgisinternal
    and (n.nspname = 'public' or (n.nspname = 'auth' and c.relname = 'users'))
),

expected_trg(tbl_schema, tbl, tgname, fn_name, importance) as (
  values ('auth',   'users',         'on_auth_user_created_profile',    'handle_new_auth_user',            'high'),
         ('public', 'ride_messages', 'ride_messages_check_participant', 'ride_messages_check_participant', 'high'),
         ('public', 'rides',         'rides_departure_in_future',       'prevent_past_departure',          'normal'),
         ('public', 'ride_requests', 'ride_requests_no_self_request',   'prevent_self_request',            'normal')
),

known_roles(rolname) as (
  values ('postgres'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
         ('dashboard_user'), ('pgbouncer'), ('pgsodium_keyholder'), ('pgsodium_keyiduser'),
         ('pgsodium_keymaker'), ('pgtle_admin')
),

findings(check_id, area, result, object, observed, expected, ref) as (

  -- 2.01 Function inventory: SECURITY DEFINER, search_path, hash -------
  select '2.01'::text, 'function'::text,
         case
           when f.kind = 'unexpected' then 'NEEDS REVIEW'
           when f.owner_name in ('anon', 'authenticated') then 'NEEDS REVIEW'
           when f.search_path_cfg is null and f.prosecdef and (select any_create from app_can_create) then 'NEEDS REVIEW'
           when f.search_path_cfg is null then 'WARN'
           else 'INFO'
         end,
         f.signature,
         format('SECURITY DEFINER=%s; search_path=%s; returns trigger=%s; owner=%s; language=%s; references auth.uid()/jwt()=%s; body md5=%s',
                f.prosecdef, coalesce(f.search_path_cfg, 'NOT SET (mutable)'), f.is_trigger,
                f.owner_name, f.lang, f.refs_caller, f.body_md5),
         case
           when f.kind = 'unexpected'
             then 'Not in the repo. Read its source in the dashboard and check who can execute it (2.02).'
           when f.search_path_cfg is null and f.prosecdef
             then 'Fixed search_path expected. Mutable path + SECURITY DEFINER is exploitable only if a caller can CREATE on the path (2.03).'
           when f.search_path_cfg is null
             then 'Fixed search_path is good practice. This function runs with the caller''s rights, so the risk is low.'
           else 'Compare the md5 with the repo body locally. A mismatch means drift (NEEDS REVIEW), not a vulnerability by itself.'
         end,
         case when f.fname in ('prevent_self_request', 'accept_ride_request') then 'U-12, U-14'
              else 'U-14' end
  from fns f

  -- 2.02 Who can execute each function -------------------------------
  union all
  select '2.02', 'execute privilege',
         case
           when f.is_trigger then 'INFO'
           when f.kind = 'legacy' and (f.x_anon or f.x_auth)
                and f.prosecdef and not f.refs_caller and f.takes_identity_arg then 'FAIL'
           when f.kind = 'legacy' and (f.x_anon or f.x_auth) then 'NEEDS REVIEW'
           when f.x_anon and not f.exp_anon then
             case when f.prosecdef then 'NEEDS REVIEW' else 'WARN' end
           when f.x_auth and not f.exp_auth then
             case when f.prosecdef then 'NEEDS REVIEW' else 'WARN' end
           when f.kind <> 'unexpected'
                and ((f.exp_anon and not f.x_anon) or (f.exp_auth and not f.x_auth)) then 'INFO'
           when f.kind = 'unexpected' then 'INFO'
           else 'PASS'
         end,
         f.signature,
         format('EXECUTE: PUBLIC=%s; anon=%s; authenticated=%s; SECURITY DEFINER=%s; checks auth.uid()=%s; takes a user/rider/driver id argument=%s',
                f.x_public, f.x_anon, f.x_auth, f.prosecdef, f.refs_caller, f.takes_identity_arg),
         case
           when f.is_trigger
             then 'Trigger function: cannot be called directly through /rpc (it raises an error), so execute grants do not matter.'
           when f.kind = 'legacy'
             then 'No app-role EXECUTE (revoked by auth-2-lockdown.sql:294-296). FAIL = SECURITY DEFINER, no auth.uid() check and takes caller-supplied IDs, so a caller can act as another user.'
           when f.fname = 'is_username_available'
             then 'anon + authenticated by design (sign-up form). Accepted trade-off: reveals only whether a username exists (TM-003).'
           when f.kind = 'unexpected'
             then 'Not in the repo. Any app-role EXECUTE on a SECURITY DEFINER function needs a source review.'
           else format('anon=%s; authenticated=%s (repo). A missing expected grant fails closed.', f.exp_anon, f.exp_auth)
         end,
         case when f.is_trigger then 'U-13, U-21' else 'U-13' end
  from fns f

  -- 2.03 CREATE on schemas on the Data API search path ---------------
  union all
  select '2.03', 'schema privilege',
         case when pc.can_create then 'WARN' else 'PASS' end,
         format('schema %s / %s', pc.nsp, case when pc.role_name = 'public' then 'PUBLIC' else pc.role_name end),
         format('CREATE=%s', pc.can_create),
         'No CREATE for PUBLIC, anon or authenticated. The Data API cannot run DDL, so this is a missing layer, not a reachable exploit.',
         'U-15'
  from path_create pc

  -- 2.04 Triggers on public tables and auth.users --------------------
  union all
  select '2.04', 'trigger',
         case
           when et.tgname is null then 'NEEDS REVIEW'
           when et.fn_name <> t.fn_name then 'NEEDS REVIEW'
           when t.enabled in ('D', 'R') then
             case when et.importance = 'high' then 'NEEDS REVIEW' else 'WARN' end
           else 'PASS'
         end,
         format('%s.%s / %s', t.tbl_schema, t.tbl, t.tgname),
         format('function=%s.%s; enabled=%s; function SECURITY DEFINER=%s; function body md5=%s',
                t.fn_schema, t.fn_name,
                case t.enabled when 'O' then 'yes' when 'A' then 'always' when 'R' then 'replica only'
                               when 'D' then 'DISABLED' else t.enabled end,
                t.fn_secdef, t.fn_md5),
         case
           when et.tgname is null and t.fn_schema in ('supabase_functions', 'net')
             then 'Not in the repo. Looks like a Database Webhook (outbound HTTP). Script 3 checks for a key in its arguments.'
           when et.tgname is null
             then 'Not in the repo. Confirm what created it.'
           when t.tgname = 'on_auth_user_created_profile'
             then 'Enabled and calling handle_new_auth_user. Compare the md5 with auth-1-accounts.sql:209-232 (U-3). Note: the repo trigger has no SMU domain check (TM-001).'
           else 'Enabled, calling ' || et.fn_name || ' (repo)'
         end,
         case when t.tgname = 'on_auth_user_created_profile' then 'U-3, TM-001'
              when t.tgname = 'ride_requests_no_self_request' then 'U-12'
              else 'TM-002' end
  from trg t
  left join expected_trg et
         on et.tbl_schema = t.tbl_schema and et.tbl = t.tbl and et.tgname = t.tgname

  union all
  select '2.04', 'trigger',
         case when et.importance = 'high' then 'NEEDS REVIEW' else 'WARN' end,
         format('%s.%s / %s', et.tbl_schema, et.tbl, et.tgname),
         'Not present in the live database',
         case when et.tgname = 'on_auth_user_created_profile'
                then 'Present (repo). Without it, new accounts get no profile and no username check.'
              when et.tgname = 'ride_messages_check_participant'
                then 'Present (repo). It is the second guard, after send_my_ride_message, that a message sender belongs to the conversation.'
              else 'Present (repo)' end,
         'U-3, TM-002'
  from expected_trg et
  where not exists (select 1 from trg t
                    where t.tbl_schema = et.tbl_schema and t.tbl = et.tbl and t.tgname = et.tgname)

  -- 2.05 API role attributes and memberships ------------------------
  union all
  select '2.05', 'role',
         case
           when r.rolname in ('anon', 'authenticated') and (r.rolsuper or r.rolbypassrls) then 'FAIL'
           when r.rolname in ('anon', 'authenticated') and (r.rolcreaterole or r.rolcreatedb) then 'NEEDS REVIEW'
           when r.rolname in ('anon', 'authenticated') and r.member_of is not null then 'NEEDS REVIEW'
           when r.rolname in ('anon', 'authenticated') and r.rolcanlogin then 'WARN'
           when r.rolname in ('service_role', 'authenticator') and r.rolsuper then 'NEEDS REVIEW'
           when r.rolname = 'authenticator' and r.rolbypassrls then 'NEEDS REVIEW'
           else 'PASS'
         end,
         'role ' || r.rolname,
         format('superuser=%s; bypass RLS=%s; can login=%s; create role=%s; create db=%s; member of=%s',
                r.rolsuper, r.rolbypassrls, r.rolcanlogin, r.rolcreaterole, r.rolcreatedb,
                coalesce(r.member_of, 'none')),
         case r.rolname
           when 'anon'          then 'NOLOGIN, no superuser, no BYPASSRLS, member of nothing'
           when 'authenticated' then 'NOLOGIN, no superuser, no BYPASSRLS, member of nothing'
           when 'service_role'  then 'BYPASSRLS by design (server-side only). Not superuser.'
           else 'LOGIN (PostgREST connects as it), no BYPASSRLS. Switches to anon/authenticated/service_role per request.'
         end,
         'TM-002'
  from (
    select ro.rolname::text as rolname, ro.rolsuper, ro.rolbypassrls, ro.rolcanlogin,
           ro.rolcreaterole, ro.rolcreatedb,
           (select string_agg(g.rolname::text, ',' order by g.rolname)
            from pg_auth_members m join pg_roles g on g.oid = m.roleid
            where m.member = ro.oid) as member_of
    from pg_roles ro
    where ro.rolname in ('anon', 'authenticated', 'service_role', 'authenticator')
  ) r

  -- Who can switch into service_role (it bypasses RLS).
  union all
  select '2.05', 'role membership',
         case when mr.rolname in ('authenticator', 'postgres') or mr.rolname like 'supabase%'
              then 'INFO' else 'NEEDS REVIEW' end,
         format('%s is a member of %s', mr.rolname, g.rolname),
         format('can login=%s', mr.rolcanlogin),
         'Only authenticator, postgres and Supabase-managed roles should be members of service_role, anon or authenticated.',
         'TM-002'
  from pg_auth_members m
  join pg_roles g  on g.oid = m.roleid
  join pg_roles mr on mr.oid = m.member
  where g.rolname in ('service_role', 'anon', 'authenticated')

  -- Unrecognised custom roles
  union all
  select '2.05', 'role', 'NEEDS REVIEW', 'role ' || ro.rolname::text,
         format('can login=%s; bypass RLS=%s; superuser=%s', ro.rolcanlogin, ro.rolbypassrls, ro.rolsuper),
         'Not a standard Supabase role. Confirm what created it. Unrecognised does not mean malicious.',
         'TM-002'
  from pg_roles ro
  where ro.rolname !~ '^(pg_|supabase)'
    and ro.rolname::text not in (select rolname from known_roles)
    and (ro.rolcanlogin or ro.rolbypassrls or ro.rolsuper)

  -- 2.06 Default privileges: what new objects grant automatically ----
  union all
  select '2.06', 'default privilege',
         case when d.defaclobjtype in ('r', 'f') then 'WARN' else 'INFO' end,
         format('new %s created by %s in %s',
                case d.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions'
                                     when 'T' then 'types' when 'n' then 'schemas' else d.defaclobjtype::text end,
                pg_get_userbyid(d.defaclrole), coalesce(n.nspname::text, 'any schema')),
         format('granted automatically to %s: %s',
                case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee)::text end,
                string_agg(a.privilege_type, ',' order by a.privilege_type)),
         'Matches the dashboard''s "Automatically expose new tables" setting. Every new table or function needs explicit REVOKE + RLS in its migration.',
         'TM-002, R-6'
  from pg_default_acl d
  left join pg_namespace n on n.oid = d.defaclnamespace
  cross join lateral aclexplode(d.defaclacl) a
  where (a.grantee = 0 or a.grantee in (select oid from pg_roles where rolname in ('anon', 'authenticated')))
    and (n.nspname = 'public' or d.defaclnamespace = 0)
  group by d.defaclobjtype, d.defaclrole, n.nspname, a.grantee

  -- 2.07 Event triggers (DDL hooks) -----------------------------------
  union all
  select '2.07', 'event trigger', 'INFO', et.evtname::text,
         format('event=%s; enabled=%s; function=%s', et.evtevent, et.evtenabled, et.evtfoid::regproc),
         'Supabase installs several (for example pgrst_ddl_watch, issue_graphql_placeholder). Inventory only.',
         'TM-002'
  from pg_event_trigger et
)

select check_id, area, result, object, observed, expected, ref
from (
  select f.*,
         case f.result when 'FAIL' then 1 when 'NEEDS REVIEW' then 2 when 'WARN' then 3
                       when 'INFO' then 4 when 'PASS' then 5 else 6 end as sort_rank
  from findings f
  union all
  select '0.00', 'summary', 'INFO', 'script 2 of 3: functions, triggers, roles',
         coalesce((select string_agg(s.result || '=' || s.n, ', ' order by s.result)
                   from (select result, count(*) as n from findings group by result) s), 'no rows'),
         'FAIL = confirmed by metadata; NEEDS REVIEW = exploitability not provable from metadata; WARN = known/design risk or one missing layer',
         null::text,
         0
) as report
order by sort_rank, check_id, object;
