param(
 [Parameter(Mandatory)][string]$OfficialPreviewDownload,
 [Parameter(Mandatory)][string]$VerifiedSchemaArchive,
 [Parameter(Mandatory)][string]$ProofNodeModules,
 [string]$PostgreSqlBin = 'C:\Program Files\PostgreSQL\18\bin',
 [switch]$FingerprintOnly
)
# LOCAL PROOF ONLY. Never takes a database URL, host, role, or player input.
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$pg=(Resolve-Path -LiteralPath $PostgreSqlBin).Path
$stage=Join-Path ([IO.Path]::GetTempPath()) ('farm-rank-0026-native-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $stage | Out-Null
$raw=(Resolve-Path -LiteralPath $OfficialPreviewDownload).Path
$b=(Resolve-Path -LiteralPath $VerifiedSchemaArchive).Path
if((Get-FileHash $raw -Algorithm SHA256).Hash -ne 'EBDDC6BDDC648C7368E44A9D4025551DC01716145A904FDF2F57193A7CB57219'){throw '0026 hash mismatch'}
if((Get-FileHash $b -Algorithm SHA256).Hash -ne '9AF0DE706642D5205994F61AA54548F1A08635DC3BF0302F505166D2A9333FC3'){throw 'schema archive hash mismatch'}
$exact=[regex]::Split([IO.File]::ReadAllText($raw),[regex]::Escape('$rank26install$'))
if($exact.Length -ne 3 -or $exact[1] -notmatch 'CREATE FUNCTION public\.farm_v2_rank_read_board' -or $exact[1] -notmatch 'CREATE FUNCTION public\.farm_v2_rank_read_peak' -or $exact[1] -notmatch 'GRANT EXECUTE ON FUNCTION public\.farm_v2_rank_read_board' -or $exact[1] -match '\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b'){throw 'read-only literal mismatch'}
$utf=[Text.UTF8Encoding]::new($false)
$readers=Join-Path $stage 'approved-0026-read-install.sql'
[IO.File]::WriteAllText($readers,$exact[1],$utf)
"readers_sha256=$((Get-FileHash $readers -Algorithm SHA256).Hash)"
$board=[regex]::Match($exact[1].Replace([string][char]13+[char]10,[string][char]10),'(?ms)^CREATE FUNCTION public\.farm_v2_rank_read_board\(p_viewer uuid,p_kind text,p_board text,p_cycle text\).*?^END \$read_board\$;').Value
$bh=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($utf.GetBytes($board)))
"board_original_sha256=$bh"
if($bh -ne 'CF2C0B240E78A4AFE597831B9F73597545107EA2211710358611A7A23F0B8A69'){throw 'board differs from prior approved-0026 fingerprint'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$z=[IO.Compression.ZipFile]::OpenRead($b)
try{$schema=Join-Path $stage 'original-native-rank-schema.sql';[IO.Compression.ZipFileExtensions]::ExtractToFile($z.GetEntry('fixtures/native-rank-schema.sql'),$schema)}finally{$z.Dispose()}
"schema_sha256=$((Get-FileHash $schema -Algorithm SHA256).Hash)"
$op=[Guid]::NewGuid().ToString('N');$rp=[Guid]::NewGuid().ToString('N')
$p=Join-Path $stage 'pg-init.tmp';[IO.File]::WriteAllText($p,$op+[Environment]::NewLine,$utf)
$data=Join-Path $stage 'data'
$l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0);$l.Start();$port=$l.LocalEndpoint.Port;$l.Stop()
Get-ChildItem Env:PG* | ForEach-Object {Remove-Item ("Env:"+$_.Name)}
Remove-Item Env:DATABASE_URL,Env:FARM_QA_ADMIN_URL,Env:POSTGRES_URL -ErrorAction SilentlyContinue
try{
 & "$pg\initdb.exe" -D $data -U postgres -A scram-sha-256 --pwfile=$p --no-sync --locale=C -E UTF8 | Out-Null
 if($LASTEXITCODE){throw 'disposable initdb failed'}
 Remove-Item -LiteralPath $p
 $pgLog=Join-Path $stage 'pg.log'
 $proc=Start-Process -FilePath "$pg\pg_ctl.exe" -ArgumentList "-D `"$data`" -l `"$pgLog`" -w -t 15 -o `"-h 127.0.0.1 -p $port`" start" -RedirectStandardOutput (Join-Path $stage 'ctl-out.log') -RedirectStandardError (Join-Path $stage 'ctl-err.log') -WindowStyle Hidden -PassThru
 if(!$proc.WaitForExit(23000) -or $proc.ExitCode -ne 0){throw 'disposable start failed'}
 'disposable PostgreSQL started'

 $env:PGPASSWORD=$op;$db='farm_rank_0026_disposable'
 & "$pg\createdb.exe" -h 127.0.0.1 -p $port -U postgres $db
 if($LASTEXITCODE){throw 'local createdb failed'}
 function q {
   & "$pg\psql.exe" -X -h 127.0.0.1 -p $port -U postgres -d $db -qAt -v ON_ERROR_STOP=1 @args
   if($LASTEXITCODE){throw 'fixture SQL failed'}
 }
 if((q -c "SELECT current_database() = '$db' AND host(inet_server_addr())='127.0.0.1' AND current_user='postgres' AND to_regnamespace('farm_v2_rank') IS NULL") -cne 't'){throw 'wrong local target'}
 q -c "CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE farm_v2_runtime LOGIN PASSWORD '$rp';"
 q -f $schema -f $readers
 if($FingerprintOnly){
  q -c "select proname,encode(sha256(convert_to(pg_get_functiondef(oid),'UTF8')),'hex') from pg_proc where oid in (to_regprocedure('public.farm_v2_rank_read_board(uuid,text,text,text)'),to_regprocedure('public.farm_v2_rank_read_peak(uuid,text,bigint)')) order by proname"
  return
 }
 $seed=Join-Path $stage 'fixture-seed.sql'
 $s=@'
CREATE FUNCTION public.rank_0026_disposable_marker() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'rank-0026-disposable-only'::text $$;
REVOKE ALL ON FUNCTION public.rank_0026_disposable_marker() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rank_0026_disposable_marker() TO farm_v2_runtime;
INSERT INTO farm_v2_rank.periods(kind,cycle_key,starts_at,ends_at,finalized_at)
VALUES ('week','closed-w1','2026-12-01 05:00+08','2026-12-08 05:00+08','2026-12-08 05:00+08'),
       ('week','unsettled-w2','2026-12-08 05:00+08','2026-12-15 05:00+08',null);
INSERT INTO farm_v2_rank.participants(member_id,is_test)
SELECT ('aa130000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,true FROM generate_series(1,21) i;
INSERT INTO farm_v2_rank.results(period_id,board,place,min_units,member_id,score_units,reached_at)
SELECT id,'harvest',1,20000,'aa130000-0000-4000-8000-000000000001',21000,starts_at+interval '1 day'
FROM farm_v2_rank.periods WHERE cycle_key='closed-w1';
INSERT INTO farm_v2_rank.achievement_facts(member_id,achievement_key,source_key,confirmed_at)
SELECT member_id,'farm_complete','native-fixture:'||member_id::text,'2026-12-07 05:00+08' FROM farm_v2_rank.participants;
INSERT INTO farm_v2_rank.achievements(member_id,achievement_key,earned_at,place)
SELECT member_id,achievement_key,confirmed_at,row_number() OVER (ORDER BY member_id) FROM farm_v2_rank.achievement_facts;
DO $proof$
DECLARE who text; sig regprocedure;
BEGIN
 FOREACH sig IN ARRAY ARRAY['public.farm_v2_rank_read_board(uuid,text,text,text)'::regprocedure,'public.farm_v2_rank_read_peak(uuid,text,bigint)'::regprocedure] LOOP
   IF NOT has_function_privilege('farm_v2_runtime',sig,'EXECUTE') OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=sig AND provolatile='s' AND prosecdef AND 'search_path=pg_catalog'=ANY(proconfig)) THEN RAISE EXCEPTION 'reader grant/security mismatch'; END IF;
   FOREACH who IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_function_privilege(who,sig,'EXECUTE') THEN RAISE EXCEPTION 'role leak'; END IF;
   END LOOP;
 END LOOP;
 IF has_schema_privilege('farm_v2_runtime','farm_v2_rank','USAGE') THEN RAISE EXCEPTION 'schema leak'; END IF;
END $proof$;
'@
 [IO.File]::WriteAllText($seed,$s,$utf)
 q -f $seed
 $fp=@'
select jsonb_build_object('disabled',(select NOT scoring_enabled AND NOT reward_enabled from farm_v2_rank.control),
'scores',(select count(*) from farm_v2_rank.score_events),'links',(select count(*) from farm_v2_rank.period_events),
'outbox',(select count(*) from farm_v2_rank.reward_outbox),'peak_outbox',(select count(*) from farm_v2_rank.achievement_reward_outbox),
'rules',(select md5(string_agg(to_jsonb(r)::text,E'\n' order by kind,board)) from farm_v2_rank.rules r),
'results',(select md5(string_agg(to_jsonb(r)::text,E'\n' order by period_id,board,place)) from farm_v2_rank.results r),
'peaks',(select md5(string_agg(to_jsonb(r)::text,E'\n' order by achievement_key,place)) from farm_v2_rank.achievements r));
'@
 $before=q -c $fp;$x=$before|ConvertFrom-Json
 if(!$x.disabled -or $x.scores -or $x.links -or $x.outbox -or $x.peak_outbox){throw 'dirty fixture'}
 $env:FARM_RANK_0026_PORT="$port";$env:FARM_RANK_0026_RUNNER='disposable-loopback';$env:FARM_RANK_0026_RUNTIME_PW=$rp
 $env:RANK_WORKTREE=$repo;$env:RANK_DEPS=(Resolve-Path -LiteralPath $ProofNodeModules).Path;$env:RANK_OUT=Join-Path $stage 'native-test.cjs'
 node -e 'require(process.env.RANK_DEPS+"/esbuild").buildSync({entryPoints:[process.env.RANK_WORKTREE+"/artifacts/api-server/qa/farm-v2-rank-read.native-0026.mts"],nodePaths:[process.env.RANK_DEPS],outfile:process.env.RANK_OUT,bundle:true,format:"cjs",platform:"node"})'
 if($LASTEXITCODE){throw 'http proof build failed'}
 node --test $env:RANK_OUT
 if($LASTEXITCODE){throw 'native HTTP proof failed'}
 if((q -c $fp) -cne $before){throw 'ranking state changed'}
 'read-only ACL verified; before/after rules, result, peak, score and reward outbox exact.'
} finally{
 Remove-Item Env:FARM_RANK_0026_RUNTIME_PW,Env:PGPASSWORD -ErrorAction SilentlyContinue
 if(Test-Path -LiteralPath $p){Remove-Item -LiteralPath $p}
 if(Test-Path -LiteralPath (Join-Path $data 'postmaster.pid')){ & "$pg\pg_ctl.exe" -D $data -m fast -w stop }
}
