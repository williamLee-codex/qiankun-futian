$ErrorActionPreference='Stop'
$root=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$fx=Join-Path $root 'artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations'
$n='farm-auth-proof-'+[guid]::NewGuid().ToString('N').Substring(0,10)
$db="$n-db"; $auth="$n-auth"; $rest="$n-rest"; $database='farm_auth_rest_proof'
function Secret { [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant() }
$key=Secret; $pg=Secret; $ap=Secret; $rp=Secret
$authUri='postgres://supabase_auth_admin:{0}@db:5432/{1}?sslmode=disable' -f $ap,$database
$restUri='postgres://authenticator:{0}@db:5432/{1}?sslmode=disable' -f $rp,$database
function D { docker.exe @args; if($LASTEXITCODE){throw ('Disposable docker step failed: '+$args[0])} }
function P([string]$sql) { $sql | docker.exe exec -i $db psql -X -q -v ON_ERROR_STOP=1 -U postgres -d $database; if($LASTEXITCODE){throw 'Disposable SQL failed'} }
function Wait-Ready([string[]]$probe) { for($i=0;$i -lt 30;$i++){ docker.exe @probe 2>$null | Out-Null; if(-not $LASTEXITCODE){return}; Start-Sleep -Seconds 1 }; throw 'Disposable service not ready' }
D network create --internal $n | Out-Null
try {
 D run -d --pull never --name $db --network $n --network-alias db -e "POSTGRES_PASSWORD=$pg" -e "POSTGRES_DB=$database" postgres:17-alpine | Out-Null
 Wait-Ready @('exec',$db,'pg_isready','-q','-h','127.0.0.1','-U','postgres','-d',$database)
 $one=D exec $db psql -XAtq -U postgres -d $database -c "select current_database() || ':' || (inet_server_addr() is null)"
 if($one -ne 'farm_auth_rest_proof:true'){throw 'Unexpected database'}
 P "CREATE ROLE supabase_auth_admin LOGIN PASSWORD '$ap'; CREATE ROLE authenticator NOINHERIT LOGIN PASSWORD '$rp'; CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; GRANT anon,authenticated,service_role TO authenticator; CREATE SCHEMA auth AUTHORIZATION supabase_auth_admin; CREATE SCHEMA core; CREATE EXTENSION pgcrypto; ALTER ROLE supabase_auth_admin SET search_path='auth','public';"
 D run -d --pull never --name $auth --network $n --network-alias auth -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL=http://auth:9999 -e GOTRUE_SITE_URL=http://auth:9999 -e GOTRUE_DB_DRIVER=postgres -e "GOTRUE_DB_DATABASE_URL=$authUri" -e "GOTRUE_JWT_SECRET=$key" -e GOTRUE_JWT_ADMIN_ROLES=service_role -e GOTRUE_JWT_AUD=authenticated -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated -e GOTRUE_DISABLE_SIGNUP=true -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM=true -e GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED=false supabase/gotrue:v2.199.0 | Out-Null
 Wait-Ready @('exec',$auth,'wget','--quiet','--tries=1','--spider','http://127.0.0.1:9999/health')
 P 'CREATE TABLE core.users(auth_user_id uuid PRIMARY KEY,status text NOT NULL DEFAULT ''active'',deleted_at timestamptz); CREATE TABLE public.launch_tokens(token_hash text PRIMARY KEY,user_id uuid NOT NULL REFERENCES auth.users(id),app_id text NOT NULL,expires_at timestamptz NOT NULL,used_at timestamptz,revoked_at timestamptz); REVOKE ALL ON public.launch_tokens FROM PUBLIC,anon,authenticated; GRANT INSERT ON public.launch_tokens TO service_role;'
 foreach($f in @('0124_farm_v2_sessions.sql','0126_farm_v2_account_revocation.sql')) {P ([IO.File]::ReadAllText((Join-Path $fx $f)))}
 D run -d --pull never --name $rest --network $n --network-alias rest -e "PGRST_DB_URI=$restUri" -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon -e "PGRST_JWT_SECRET=$key" postgrest/postgrest:v14.18 | Out-Null
 D run --rm --pull never --network $n -e "PROOF_JWT_SECRET=$key" --mount "type=bind,source=$PSScriptRoot,target=/proof,readonly" node:24-bookworm-slim node /proof/auth-rest-proof.mjs
} finally {
 foreach($c in @($rest,$auth,$db)){docker.exe rm -f -v $c 2>$null | Out-Null}
 docker.exe network rm $n 2>$null | Out-Null
}
