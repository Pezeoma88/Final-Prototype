-- =====================================================================
-- CarpoolBoard Phase 0 Step 3, script 3 of 3 (READ-ONLY)
-- Storage security, internal table restrictions, legacy key dependencies
-- =====================================================================
--
-- How to run
--   Supabase Dashboard -> SQL Editor -> paste this whole file -> Run.
--   ONE select statement, so the editor shows one result table. Works on
--   the Free plan. Needs no extension.
--
-- Read-only by construction
--   * One SELECT. No writes, DDL, grants or setting changes.
--   * Optional objects (pg_cron's cron.job, Vault's vault.secrets, the
--     legacy_archive schema) are read only after to_regclass() confirms
--     they exist and has_table_privilege() confirms they are readable,
--     through fixed query text in query_to_xml(). A missing extension or
--     schema yields an INFO row instead of an error.
--   * storage.* and public.profiles are core Supabase/app objects and
--     are referenced directly.
--
-- What is NOT returned
--   * Storage object names or paths (they contain user IDs). Only counts.
--   * Function bodies, cron commands, trigger arguments, Vault secrets or
--     setting values. Searches for hard-coded keys return true/false or
--     counts, plus the NAME of the function, trigger or setting.
--   * Vault: the number of secrets only. No names, no decrypted values.
--     vault.decrypted_secrets is never read.
--   * Policy expressions are shown with UUIDs, email addresses and
--     key-like strings masked.
--
-- Result labels: FAIL / NEEDS REVIEW / WARN / INFO / PASS, as in
-- scripts 1 and 2.
--
-- Hard-coded key vs. reference
--   * Reference (INFO): code reads a key at runtime, from an environment
--     variable such as SUPABASE_SERVICE_ROLE_KEY in the Edge Function,
--     from vault.decrypted_secrets, or from current_setting(...).
--   * Hard-coded (NEEDS REVIEW): a literal JWT (eyJ...) or sb_secret_
--     string stored in the database. It is NEEDS REVIEW rather than FAIL
--     because SQL can't tell an anon (public) JWT from a service_role
--     one without decoding it. Check the key type in the dashboard; do
--     not paste the value anywhere.
-- =====================================================================

with
app_roles(role_name) as (
  values ('anon'::name), ('authenticated'::name)
),

jwt_re(re) as (
  values ('eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}')
),

secret_re(re) as (
  values ('sb_secret_[A-Za-z0-9_-]{8,}')
),

-- Storage tables and their policies --------------------------------------
storage_rel as (
  select c.oid, c.relname::text as relname, c.relrowsecurity as rls_enabled
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'storage' and c.relkind in ('r', 'p')
),

spol as (
  select p.polrelid, s.relname,
         p.polname::text as polname,
         p.polcmd::text  as polcmd,
         p.polpermissive,
         p.polroles,
         coalesce(pg_get_expr(p.polqual, p.polrelid), '')      as using_expr,
         coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') as check_expr,
         (select string_agg(case when x.roid = 0 then 'PUBLIC' else pg_get_userbyid(x.roid)::text end, ',')
          from unnest(p.polroles) as x(roid)) as roles_shown
  from pg_policy p
  join storage_rel s on s.oid = p.polrelid
),

spol_eval as (
  select sp.*,
         case sp.polcmd when 'r' then 'SELECT' when 'a' then 'INSERT' when 'w' then 'UPDATE'
                        when 'd' then 'DELETE' else 'ALL' end as cmd_name,
         exists (select 1 from unnest(sp.polroles) as pr(roid)
                 where case when pr.roid = 0 then true
                            else pg_has_role('anon', pr.roid, 'MEMBER') end) as to_anon,
         exists (select 1 from unnest(sp.polroles) as pr(roid)
                 where case when pr.roid = 0 then true
                            else pg_has_role('authenticated', pr.roid, 'MEMBER') end) as to_auth,
         (sp.using_expr || ' ' || sp.check_expr) ~ 'auth\.(uid|jwt)\(\)' as scoped,
         (sp.using_expr || ' ' || sp.check_expr) ~* '(foldername|owner)' as owner_tied,
         -- The deciding expression is unconditional, or only checks bucket_id.
         coalesce(nullif(case when sp.polcmd = 'a' then coalesce(nullif(sp.check_expr, ''), sp.using_expr)
                              else sp.using_expr end, ''), 'true')
           ~ '^\(?(true|bucket_id = ''[^'']*''::text)\)?$' as bucket_only,
         has_table_privilege('anon', sp.polrelid,
           case sp.polcmd when 'r' then 'SELECT' when 'a' then 'INSERT' when 'w' then 'UPDATE'
                          when 'd' then 'DELETE' else 'SELECT,INSERT,UPDATE,DELETE' end) as anon_priv,
         has_table_privilege('authenticated', sp.polrelid,
           case sp.polcmd when 'r' then 'SELECT' when 'a' then 'INSERT' when 'w' then 'UPDATE'
                          when 'd' then 'DELETE' else 'SELECT,INSERT,UPDATE,DELETE' end) as auth_priv,
         left(regexp_replace(regexp_replace(regexp_replace(
                coalesce(nullif(sp.using_expr, ''), '-') || ' | check: ' || coalesce(nullif(sp.check_expr, ''), '-'),
                '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', '<uuid>', 'g'),
                '[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+', '<email>', 'g'),
                '(eyJ[A-Za-z0-9_-]{8,}[A-Za-z0-9_.-]*|sb_secret_[A-Za-z0-9_-]+)', '<key>', 'g'), 400) as expr_shown
  from spol sp
),

-- Internal tables and the optional legacy_archive schema -----------------
internal as (
  select c.oid, n.oid as nsp_oid, n.nspname::text as nsp, c.relname::text as relname,
         c.relkind::text as relkind, c.relrowsecurity as rls_enabled
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm')
    and ((n.nspname = 'public' and c.relname in ('sign_in_attempts', 'auth_migration_policy_backup'))
         or n.nspname = 'legacy_archive')
),

internal_access as (
  select i.*, ar.role_name::text as role_name,
         (has_table_privilege(ar.role_name, i.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          or has_any_column_privilege(ar.role_name, i.oid, 'SELECT,INSERT,UPDATE,REFERENCES')) as any_priv,
         has_schema_privilege(ar.role_name, i.nsp_oid, 'USAGE') as schema_usage,
         exists (select 1 from pg_policy p
                 where p.polrelid = i.oid and p.polpermissive
                   and exists (select 1 from unnest(p.polroles) as pr(roid)
                               where case when pr.roid = 0 then true
                                          else pg_has_role(ar.role_name, pr.roid, 'MEMBER') end)) as policy_applies,
         exists (select 1 from pg_policy p
                 where p.polrelid = i.oid and p.polpermissive
                   and coalesce(pg_get_expr(p.polqual, p.polrelid), 'true') = 'true'
                   and coalesce(pg_get_expr(p.polwithcheck, p.polrelid), 'true') = 'true'
                   and exists (select 1 from unnest(p.polroles) as pr(roid)
                               where case when pr.roid = 0 then true
                                          else pg_has_role(ar.role_name, pr.roid, 'MEMBER') end)) as uncond_policy
  from internal i
  cross join app_roles ar
),

-- Optional objects, read only if present and readable --------------------
cron_x as (
  select to_regclass('cron.job') is not null as present,
         case when to_regclass('cron.job') is null then null
              else has_table_privilege(to_regclass('cron.job'), 'SELECT') end as readable,
         case
           when to_regclass('cron.job') is null then null
           when not has_table_privilege(to_regclass('cron.job'), 'SELECT') then null
           else query_to_xml($q$
             select count(*) as total,
                    count(*) filter (where command ~ 'eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.'
                                        or command ~ 'sb_secret_[A-Za-z0-9_-]{8,}') as literal_keys,
                    count(*) filter (where command ~* '(vault\.decrypted_secrets|current_setting)') as key_refs,
                    count(*) filter (where command ~* '(net\.http_|http_post|http_get|functions/v1)') as http_jobs
             from cron.job
           $q$, false, false, '')
         end as x
),

vault_x as (
  select to_regclass('vault.secrets') is not null as present,
         case
           when to_regclass('vault.secrets') is null then null
           when not has_table_privilege(to_regclass('vault.secrets'), 'SELECT') then null
           else query_to_xml('select count(*) as total from vault.secrets', false, false, '')
         end as x
),

legacy_counts as (
  select i.oid,
         (xpath('/table/row/n/text()',
                query_to_xml(format('select count(*) as n from %s', i.oid::regclass), false, false, '')))[1]::text as n
  from internal i
  where i.relkind in ('r', 'p', 'm')
    and has_table_privilege(i.oid, 'SELECT')
),

known_schemas(nspname) as (
  values ('public'), ('auth'), ('storage'), ('realtime'), ('_realtime'), ('graphql'), ('graphql_public'),
         ('extensions'), ('vault'), ('pgsodium'), ('pgsodium_masks'), ('net'), ('supabase_functions'),
         ('supabase_migrations'), ('cron'), ('pgbouncer'), ('_analytics'), ('pgmq'), ('pgtle'),
         ('information_schema'), ('pg_catalog'), ('pg_toast'), ('legacy_archive'), ('topology'), ('tiger'),
         ('tiger_data')
),

-- Functions anywhere (except the system catalogs) holding a key literal.
fn_literal as (
  select p.oid::regprocedure::text as fn, n.nspname::text as nsp,
         coalesce(p.prosrc, '') ~ (select re from jwt_re)
           or coalesce(array_to_string(p.proconfig, ' '), '') ~ (select re from jwt_re)    as has_jwt,
         coalesce(p.prosrc, '') ~ (select re from secret_re)
           or coalesce(array_to_string(p.proconfig, ' '), '') ~ (select re from secret_re) as has_secret
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname not in ('pg_catalog', 'information_schema')
    and (coalesce(p.prosrc, '') ~ (select re from jwt_re)
         or coalesce(p.prosrc, '') ~ (select re from secret_re)
         or coalesce(array_to_string(p.proconfig, ' '), '') ~ (select re from jwt_re)
         or coalesce(array_to_string(p.proconfig, ' '), '') ~ (select re from secret_re))
),

-- Functions in app-owned schemas that read a key by reference.
fn_reference as (
  select p.oid::regprocedure::text as fn, n.nspname::text as nsp
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where (n.nspname = 'public' or n.nspname not in (select nspname from known_schemas))
    and n.nspname not like 'pg\_%'
    and coalesce(p.prosrc, '') ~* '(vault\.decrypted_secrets|service_role_key|anon_key|current_setting\s*\(\s*''[^'']*(key|secret)[^'']*'')'
),

trg_literal as (
  select t.tgname::text as tgname, n.nspname::text as nsp, c.relname::text as tbl
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  where not t.tgisinternal
    and t.tgnargs > 0
    and (encode(t.tgargs, 'escape') ~ (select re from jwt_re)
         or encode(t.tgargs, 'escape') ~ (select re from secret_re))
),

webhooks as (
  select count(*) as n
  from pg_trigger t
  join pg_proc pf on pf.oid = t.tgfoid
  join pg_namespace fpn on fpn.oid = pf.pronamespace
  where not t.tgisinternal
    and fpn.nspname in ('supabase_functions', 'net')
),

-- Database/role settings whose NAME suggests a credential. Only the name
-- and a true/false "looks like a key" flag leave the inner query; the
-- value never does. Read dynamically so that a role without access to
-- pg_db_role_setting gets one INFO row instead of a failed script.
key_settings_x as (
  select has_table_privilege('pg_catalog.pg_db_role_setting', 'SELECT') as readable,
         case when has_table_privilege('pg_catalog.pg_db_role_setting', 'SELECT')
              then query_to_xml($q$
                select coalesce(r.rolname::text, '(all roles)')     as role_scope,
                       coalesce(d.datname::text, '(all databases)') as db_scope,
                       split_part(cfg, '=', 1)                       as setting_name,
                       coalesce(substr(cfg, length(split_part(cfg, '=', 1)) + 2)
                                  ~ 'eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}'
                                or substr(cfg, length(split_part(cfg, '=', 1)) + 2)
                                  ~ 'sb_secret_[A-Za-z0-9_-]{8,}', false) as value_looks_like_key
                from pg_catalog.pg_db_role_setting s
                left join pg_catalog.pg_roles r on r.oid = s.setrole
                left join pg_catalog.pg_database d on d.oid = s.setdatabase
                cross join lateral unnest(s.setconfig) as cfg
                where split_part(cfg, '=', 1) ~* '(key|secret|jwt|token|password)'
              $q$, false, false, '')
         end as x
),

key_settings as (
  select k.role_scope, k.db_scope, k.setting_name, k.value_looks_like_key
  from key_settings_x s
  cross join lateral xmltable('/table/row'
                              passing coalesce(s.x, '<table/>'::xml)
                              columns role_scope           text    path 'role_scope',
                                      db_scope             text    path 'db_scope',
                                      setting_name         text    path 'setting_name',
                                      value_looks_like_key boolean path 'value_looks_like_key') as k
),

findings(check_id, area, result, object, observed, expected, ref) as (

  -- 3.01 Buckets -------------------------------------------------------
  select '3.01'::text, 'storage bucket'::text,
         case
           when b.id = 'avatars' and not b.public then 'INFO'
           when b.id = 'avatars' and (j.size_limit is null or j.mime is null) then 'WARN'
           when b.id = 'avatars' then 'PASS'
           when b.public then 'NEEDS REVIEW'
           else 'INFO'
         end,
         'bucket ' || b.id,
         format('public=%s; file size limit=%s; allowed MIME types=%s',
                b.public, coalesce(j.size_limit, 'none'), coalesce(j.mime, 'any')),
         case when b.id = 'avatars'
                then 'public=true (photos load by public URL), 2 MB limit, JPEG/PNG only (avatar-storage.sql). If public=false, the app''s getPublicUrl images break (fails closed).'
              when b.public
                then 'Not in the repo. Every file in a public bucket can be downloaded by anyone who knows its path.'
              else 'Not in the repo. Private bucket: access depends on the policies in 3.02.' end,
         'privacy'
  from storage.buckets b
  cross join lateral (
    select to_jsonb(b) ->> 'file_size_limit'    as size_limit,
           to_jsonb(b) ->> 'allowed_mime_types' as mime
  ) j

  union all
  select '3.01', 'storage bucket', 'INFO', 'bucket avatars', 'Not present',
         'Present (repo). Profile photo uploads would fail (fails closed).', 'privacy'
  where not exists (select 1 from storage.buckets where id = 'avatars')

  -- 3.02 RLS on storage tables ----------------------------------------
  union all
  select '3.02', 'storage rls',
         case
           when s.rls_enabled then 'PASS'
           when has_table_privilege('anon', s.oid, 'SELECT,INSERT,UPDATE,DELETE')
                or has_table_privilege('authenticated', s.oid, 'SELECT,INSERT,UPDATE,DELETE') then 'FAIL'
           else 'WARN'
         end,
         'storage.' || s.relname,
         format('RLS enabled=%s; anon privileges=%s; authenticated privileges=%s',
                s.rls_enabled,
                has_table_privilege('anon', s.oid, 'SELECT,INSERT,UPDATE,DELETE'),
                has_table_privilege('authenticated', s.oid, 'SELECT,INSERT,UPDATE,DELETE')),
         'RLS enabled (Supabase default). The API roles hold table privileges by default, so policies decide access.',
         'privacy'
  from storage_rel s
  where s.relname in ('objects', 'buckets')

  -- 3.02 Storage policies ----------------------------------------------
  union all
  select '3.02', 'storage policy',
         split_part(v.verdict, '|', 1),
         format('storage.%s / "%s"', v.relname, v.polname),
         format('%s command=%s; %s; roles=%s; expression=%s',
                split_part(v.verdict, '|', 2), v.cmd_name,
                case when v.polpermissive then 'permissive' else 'restrictive' end,
                v.roles_shown, v.expr_shown),
         case when v.polname = 'avatars: users upload into own folder'
                then 'Expected (auth-2-lockdown.sql:279): INSERT for authenticated, only into the folder named after auth.uid()'
              when v.polname = 'avatars: anon upload into existing profile folder'
                then 'Should be dropped (auth-2-lockdown.sql:131). Pre-auth policy that lets signed-out callers upload.'
              else 'Not in the repo. The repo has only one storage policy: the authenticated own-folder upload.' end,
         'privacy, TM-002'
  from (
    select e.*,
      case
        when not e.polpermissive then
          'INFO|Restrictive policy: it can only narrow access.'
        when e.to_anon and e.cmd_name <> 'SELECT' and e.anon_priv and not e.scoped then
          'FAIL|Signed-out callers can ' || lower(e.cmd_name) || ' storage rows matching this expression.'
        when e.to_anon and e.cmd_name <> 'SELECT' then
          'NEEDS REVIEW|Applies to signed-out callers. It references auth.uid() (NULL when signed out), so it probably blocks them; verify.'
        when e.to_anon then
          'NEEDS REVIEW|Signed-out callers can list or read matching rows through the API. For the public avatars bucket, listing exposes folder names, which are user IDs.'
        when e.to_auth and e.relname = 'objects' and e.cmd_name in ('UPDATE', 'DELETE', 'ALL')
             and e.auth_priv and not e.scoped and e.bucket_only then
          'FAIL|Any signed-in user can ' || lower(e.cmd_name) || ' every file in the bucket, including other users'' files.'
        when e.to_auth and not e.scoped and e.cmd_name <> 'SELECT' then
          'NEEDS REVIEW|Signed-in write not tied to auth.uid(). Read the expression to see whose files it reaches.'
        when e.to_auth and e.cmd_name = 'SELECT' and not e.scoped then
          'WARN|Any signed-in user can list or read matching files through the API.'
        when e.to_auth and e.scoped and e.owner_tied then
          'PASS|Owner-only: tied to auth.uid() and to the folder or owner column.'
        when e.to_auth and e.scoped then
          'NEEDS REVIEW|References auth.uid() but not the folder or owner. Read the expression.'
        else
          'INFO|Does not apply to anon or authenticated (for example service_role only).'
      end as verdict
    from spol_eval e
  ) v

  union all
  select '3.02', 'storage policy', 'INFO', 'storage.objects / "avatars: users upload into own folder"',
         'Not present',
         'Present (repo). Profile photo uploads would fail (fails closed).', 'privacy'
  where not exists (select 1 from spol where polname = 'avatars: users upload into own folder')

  -- 3.03 Object counts (no names or paths) -----------------------------
  union all
  select '3.03', 'storage objects', 'INFO', 'bucket ' || o.bucket_id,
         case when o.bucket_id = 'avatars' then
           format('objects=%s; folder is not an existing profile id=%s; name not in <uuid>/<13-digit ms>.jpg|jpeg|png form=%s; uploaded with no owner=%s; latest no-owner upload=%s',
                  count(*),
                  count(*) filter (where not exists (
                    select 1 from public.profiles p where p.id::text = (storage.foldername(o.name))[1])),
                  count(*) filter (where o.name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9]{13}\.(jpg|jpeg|png)$'),
                  count(*) filter (where (to_jsonb(o) ->> 'owner') is null and (to_jsonb(o) ->> 'owner_id') is null),
                  coalesce(to_char(max(o.created_at) filter (
                    where (to_jsonb(o) ->> 'owner') is null and (to_jsonb(o) ->> 'owner_id') is null), 'YYYY-MM-DD'), 'n/a'))
         else format('objects=%s', count(*)) end,
         'Counts only. No-owner uploads come from the pre-auth anon policy. Any dated after the auth lockdown suggest that policy was still live. Orphaned files are a cleanup item, not a vulnerability.',
         'privacy'
  from storage.objects o
  group by o.bucket_id

  -- 3.04 Internal tables and legacy_archive ----------------------------
  union all
  select '3.04', 'internal table',
         case
           when not ia.any_priv then 'PASS'
           when ia.nsp = 'legacy_archive' then
             case when ia.schema_usage then 'WARN' else 'INFO' end
           when ia.relkind in ('r', 'p') and not ia.rls_enabled then 'FAIL'
           when ia.uncond_policy then 'FAIL'
           when ia.policy_applies then 'NEEDS REVIEW'
           else 'WARN'
         end,
         format('%s.%s / %s', ia.nsp, ia.relname, ia.role_name),
         format('any privilege=%s; schema USAGE=%s; RLS enabled=%s; applicable permissive policy=%s; unconditional=%s; rows=%s',
                ia.any_priv, ia.schema_usage, ia.rls_enabled, ia.policy_applies, ia.uncond_policy,
                coalesce(lc.n, 'not readable')),
         case when ia.nsp = 'legacy_archive'
                then 'No app-role privileges or USAGE (auth-3-legacy-cleanup.sql:132). The schema is not exposed through the Data API, so a grant here is not reachable today.'
              when ia.relname = 'sign_in_attempts'
                then 'service_role only. RLS on, no policies (auth-1-accounts.sql:559-566). Holds hashed client keys and usernames for the throttle.'
              else 'No app-role privileges. RLS on, no policies (auth-2-lockdown.sql:92-93). Rollback snapshot of policy text.' end,
         'TM-002'
  from internal_access ia
  left join legacy_counts lc on lc.oid = ia.oid

  union all
  select '3.04', 'internal table', 'INFO', 'public.' || x.relname, 'Not present',
         'Present (repo). If missing, the throttle (sign_in_attempts) or the auth rollback snapshot is gone.', 'TM-002'
  from (values ('sign_in_attempts'), ('auth_migration_policy_backup')) as x(relname)
  where to_regclass('public.' || x.relname) is null

  union all
  select '3.04', 'internal schema', 'INFO', 'schema legacy_archive',
         case when exists (select 1 from pg_namespace where nspname = 'legacy_archive')
              then format('present; relations=%s',
                          (select count(*) from internal where nsp = 'legacy_archive'))
              else 'not present (the optional archive step in auth-3-legacy-cleanup.sql was not run)' end,
         'Optional. If present, it may hold copies of pre-auth personal data and must stay unreachable to app roles.',
         'TM-002'

  -- Schemas not managed by Supabase or the repo
  union all
  select '3.04', 'unrecognised schema',
         case when has_schema_privilege('anon', n.oid, 'USAGE')
                or has_schema_privilege('authenticated', n.oid, 'USAGE') then 'WARN' else 'INFO' end,
         'schema ' || n.nspname::text,
         format('anon USAGE=%s; authenticated USAGE=%s; relations=%s',
                has_schema_privilege('anon', n.oid, 'USAGE'),
                has_schema_privilege('authenticated', n.oid, 'USAGE'),
                (select count(*) from pg_class c where c.relnamespace = n.oid and c.relkind in ('r', 'p', 'v', 'm'))),
         'Not a Supabase schema or a repo schema. Not exposed through the Data API (Step 2 exposes public and graphql_public only). Confirm what created it.',
         'TM-002'
  from pg_namespace n
  where n.nspname not in (select nspname from known_schemas)
    and n.nspname !~ '^pg_'

  -- 3.05 Extensions ----------------------------------------------------
  union all
  select '3.05', 'extension',
         case
           when e.extname in ('pg_net', 'http') then 'WARN'
           when n.nspname = 'public' and e.extname <> 'plpgsql' then 'WARN'
           else 'INFO'
         end,
         'extension ' || e.extname::text,
         format('schema=%s; version=%s', n.nspname, e.extversion),
         case
           when e.extname in ('pg_net', 'http') then 'Lets the database make outbound HTTP requests. Check 3.06 for keys sent with them.'
           when n.nspname = 'public' and e.extname <> 'plpgsql' then 'Installed in public, which the Data API exposes. Supabase recommends the extensions schema.'
           when e.extname = 'pg_graphql' then 'Second API (GraphQL) over the same tables. Same grants and RLS apply.'
           when e.extname = 'pg_cron' then 'Scheduled jobs. Could run the TM-004 cleanup. Jobs are checked in 3.06.'
           else 'Inventory'
         end,
         'U-11'
  from pg_extension e
  join pg_namespace n on n.oid = e.extnamespace

  -- 3.06 Keys: hard-coded literals vs references -----------------------
  union all
  select '3.06', 'hard-coded key', 'NEEDS REVIEW', 'function ' || fl.fn,
         format('schema=%s; JWT-like literal=%s; sb_secret_ literal=%s (value not shown)', fl.nsp, fl.has_jwt, fl.has_secret),
         'No key literal in database code. Check the key type in the dashboard (an anon JWT is public; a service_role JWT or sb_secret_ is not). Legacy JWT literals stop working when legacy keys retire (early 2027).',
         'U-17, TM-008'
  from fn_literal fl

  union all
  select '3.06', 'hard-coded key', 'PASS', 'all database functions',
         'No JWT-like or sb_secret_ literal in any function body or function setting',
         'No key literal in database code', 'U-17'
  where not exists (select 1 from fn_literal)

  union all
  select '3.06', 'key reference', 'INFO', 'function ' || fr.fn,
         format('schema=%s; reads a key by reference (Vault, a *_key name or current_setting)', fr.nsp),
         'A reference, not a hard-coded credential. Confirm which key it resolves to before legacy keys are disabled.',
         'U-17'
  from fn_reference fr

  union all
  select '3.06', 'hard-coded key', 'NEEDS REVIEW', format('trigger %s.%s / %s', tl.nsp, tl.tbl, tl.tgname),
         'Trigger arguments contain a JWT-like or sb_secret_ literal (value not shown). Typical of a dashboard Database Webhook with an Authorization header.',
         'Keys in webhook headers are stored in the catalog. A legacy JWT here breaks when legacy keys retire.',
         'U-17, TM-008'
  from trg_literal tl

  union all
  select '3.06', 'webhook', 'INFO', 'database webhooks',
         format('triggers calling supabase_functions or net functions=%s; with a key literal in arguments=%s',
                (select n from webhooks), (select count(*) from trg_literal)),
         'None expected (none in the repo)', 'U-17'

  union all
  select '3.06', 'scheduled jobs',
         case
           when not c.present then 'INFO'
           when not c.readable then 'NEEDS REVIEW'
           when ((xpath('/table/row/literal_keys/text()', c.x))[1]::text)::int > 0 then 'NEEDS REVIEW'
           else 'INFO'
         end,
         'cron.job',
         case
           when not c.present then 'pg_cron not installed'
           when not c.readable then 'cron.job exists but is not readable by the current role'
           else format('jobs=%s; with a key literal=%s; reading a key by reference=%s; making HTTP calls=%s (commands not shown)',
                       (xpath('/table/row/total/text()', c.x))[1]::text,
                       (xpath('/table/row/literal_keys/text()', c.x))[1]::text,
                       (xpath('/table/row/key_refs/text()', c.x))[1]::text,
                       (xpath('/table/row/http_jobs/text()', c.x))[1]::text)
         end,
         'No key literal in job commands', 'U-11, U-17'
  from cron_x c

  union all
  select '3.06', 'vault', 'INFO', 'vault.secrets',
         case
           when not v.present then 'Vault not installed'
           when v.x is null then 'vault.secrets exists but is not readable by the current role'
           else format('stored secrets=%s (names and values not shown)', (xpath('/table/row/total/text()', v.x))[1]::text)
         end,
         'Inventory only. Secrets in Vault are references, not hard-coded.', 'U-17'
  from vault_x v

  union all
  select '3.06', 'database setting',
         case when ks.value_looks_like_key or ks.setting_name ~* '(secret|key|token|password)'
              then 'NEEDS REVIEW' else 'INFO' end,
         format('setting %s / %s / %s', ks.setting_name, ks.role_scope, ks.db_scope),
         format('value looks like a JWT or sb_secret_ key=%s (value not shown)', ks.value_looks_like_key),
         'No credentials in database or role settings. Older projects may have app.settings.jwt_secret; current_setting() can read it.',
         'U-17, U-18'
  from key_settings ks

  union all
  select '3.06', 'database setting', 'NEEDS REVIEW', 'pg_db_role_setting',
         'Not readable by the current role, so database and role settings were not checked',
         'Readable catalog', 'U-17'
  from key_settings_x s
  where not s.readable

  union all
  select '3.06', 'edge function keys', 'INFO', 'username-sign-in (Edge Function)',
         'Reads SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY from environment variables (repo index.ts:55-56). References, not hard-coded. Not visible to SQL.',
         'Confirmed legacy-key dependency (availability, TM-008). Migrate before early 2027 (R-3). Do not disable legacy keys before then.',
         'TM-008, R-3'
)

select check_id, area, result, object, observed, expected, ref
from (
  select f.*,
         case f.result when 'FAIL' then 1 when 'NEEDS REVIEW' then 2 when 'WARN' then 3
                       when 'INFO' then 4 when 'PASS' then 5 else 6 end as sort_rank
  from findings f
  union all
  select '0.00', 'summary', 'INFO', 'script 3 of 3: storage, internal tables, keys',
         coalesce((select string_agg(s.result || '=' || s.n, ', ' order by s.result)
                   from (select result, count(*) as n from findings group by result) s), 'no rows'),
         'FAIL = confirmed by metadata; NEEDS REVIEW = exploitability not provable from metadata; WARN = known/design risk or one missing layer',
         null::text,
         0
) as report
order by sort_rank, check_id, object;
