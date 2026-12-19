param([switch]$PolicyOnly)
$ErrorActionPreference='Stop'
$bin='C:\Program Files\PostgreSQL\18\bin'
# Create a new throwaway installation. Never accept existing PGDATA.
$sandbox=Join-Path $HOME ('terrace-sealed-race-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $sandbox | Out-Null
$PgData=Join-Path $sandbox 'data'
$secretFile=Join-Path $sandbox 'init-secret'
$initialPassword=[Environment]::GetEnvironmentVariable('PGPASSWORD')
$env:PGPASSWORD=[Guid]::NewGuid().ToString('N')
[IO.File]::WriteAllText($secretFile,$env:PGPASSWORD+[Environment]::NewLine)
try {
 & "$bin\initdb.exe" -D $PgData -U postgres --auth=scram-sha-256 "--pwfile=$secretFile" --no-locale --encoding=UTF8
 if($LASTEXITCODE){throw 'initdb failed'}
} finally {
 Remove-Item -LiteralPath $secretFile
}

$l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0);$l.Start();$port=$l.LocalEndpoint.Port;$l.Stop()
$db='sealed_test_'+[Guid]::NewGuid().ToString('N')
$ps="$bin\psql.exe"
function q([string]$d){& $ps -X -w -h 127.0.0.1 -p $port -U postgres -d $d -v ON_ERROR_STOP=1 -qAt @args;if($LASTEXITCODE){throw 'psql failed'}}
function asynchronous($app,$sql){
 Start-Job -ArgumentList $ps,$port,$db,$app,$sql -ScriptBlock {
  param($x,$p,$d,$app,$sql)
  $env:PGAPPNAME=$app
  $o=& $x -X -w -h 127.0.0.1 -p $p -U postgres -d $d -v ON_ERROR_STOP=1 -qAt -c $sql 2>&1
  [pscustomobject]@{Code=$LASTEXITCODE;Log=($o -join [char]10)}
 }
}
function await($app,$event){
 for($i=0;$i -lt 28;$i++){
  if((q $db -c "select exists(select from pg_stat_activity where application_name='$app' and wait_event='$event')") -eq 't'){return}
  Start-Sleep -Milliseconds 70
 };throw "$app did not wait on $event"
}
$a='51000000-0000-4000-8000-000000001001'
$b='51000000-0000-4000-8000-000000001002'
$sn='51000000-0000-4000-8000-000000001003'
$at="timestamptz '2026-01-01 00:00Z'"
function award($owner){ "INSERT INTO farm_v2_terrace_sealed_private.awards(owner_id,source_kind,source_id,ordinal,awarded_at,tier,reward,amount,pool_version) VALUES('$owner','tap',gen_random_uuid(),1,$at,'F','zhu',3,1);" }
function attest($owner){ "INSERT INTO farm_v2_terrace_sealed_private.source_watermark SELECT '$owner',x,'$sn',gen_random_uuid(),$at FROM unnest(ARRAY['tap','rank']) x;" }
try{
 & "$bin\pg_ctl.exe" -D $PgData -l (Join-Path $PgData 'sealed-race.log') -o "-c listen_addresses=127.0.0.1 -p $port" -w start
 if($LASTEXITCODE){throw 'pg_ctl start failed'}
 q postgres -c "CREATE DATABASE $db"
 q $db -f (Join-Path $PSScriptRoot 'fixture-bootstrap.sql')
 $sql=Join-Path $PSScriptRoot '../../artifacts/api-server/docs/sql/farm-v2-terrace-sealed-private.sql'
 if($PolicyOnly){
  $policy=Join-Path $PSScriptRoot '../../artifacts/api-server/docs/sql/farm-v2-terrace-dig-policy-private.sql'
  q $db -c 'BEGIN' -f $sql -f $policy -f (Join-Path $PSScriptRoot 'dig-policy.test.sql')
  return
 }
 q $db -c 'BEGIN' -f $sql -f (Join-Path $PSScriptRoot 'store.test.sql')
 q $db -c 'BEGIN' -f $sql -c 'COMMIT'
 q $db -c "INSERT INTO auth.users(id) VALUES('$a'),('$b');INSERT INTO core.users(auth_user_id,status) SELECT id,'active' FROM auth.users;INSERT INTO public.core_wallets(owner_id,status) SELECT id,'active' FROM auth.users;INSERT INTO public.farm_v2_player_state SELECT id::text FROM auth.users"
 $p1=asynchronous 'sealed-first-award' "BEGIN;$(award $a) SELECT pg_sleep(25);COMMIT;"
 await 'sealed-first-award' 'PgSleep'
 $p2=asynchronous 'sealed-second-attest' "BEGIN;$(attest $a) COMMIT;"
 await 'sealed-second-attest' 'advisory'
 $r1=Receive-Job $p1 -Wait -AutoRemoveJob;$r2=Receive-Job $p2 -Wait -AutoRemoveJob
 if($r1.Code -ne 0 -or $r2.Code -ne 0 -or (q $db -c "select farm_v2_terrace_sealed_private.count_mine('$a','$sn')->'sealed'->>'F'") -ne '1'){throw 'award-first result mismatch'}
 'PASS award first; concurrent watermark waited and count included the award'
 $p1=asynchronous 'sealed-first-attest' "BEGIN;$(attest $b) SELECT pg_sleep(25);COMMIT;"
 await 'sealed-first-attest' 'PgSleep'
 $p2=asynchronous 'sealed-second-award' "BEGIN;$(award $b) COMMIT;"
 await 'sealed-second-award' 'advisory'
 $r1=Receive-Job $p1 -Wait -AutoRemoveJob;$r2=Receive-Job $p2 -Wait -AutoRemoveJob
 if($r1.Code -ne 0 -or $r2.Code -eq 0 -or $r2.Log -notmatch 'TERRACE_SEALED_CHECKPOINT_PINNED'){throw "watermark-first result mismatch: $($r2.Log)"}
 'PASS watermark first; concurrent backdated award waited and was rejected'
 foreach($iso in 'REPEATABLE READ','SERIALIZABLE'){
  $j=asynchronous 'sealed-bad-level' "BEGIN ISOLATION LEVEL $iso;$(award $a) COMMIT;"
  $x=Receive-Job $j -Wait -AutoRemoveJob
  if($x.Code -eq 0 -or $x.Log -notmatch 'TERRACE_SEALED_READ_COMMITTED_REQUIRED'){throw "unsafe isolation: $iso"}
  "PASS $iso insert denied"
 }
} finally {
 try { & "$bin\pg_ctl.exe" -D $PgData -m fast -w stop } finally { [Environment]::SetEnvironmentVariable('PGPASSWORD',$initialPassword) }
}
