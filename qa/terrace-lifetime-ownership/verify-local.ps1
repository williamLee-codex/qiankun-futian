param([Parameter(Mandatory)][string]$PgData,[switch]$HistoryOnly)
$ErrorActionPreference='Stop'
$repo=Resolve-Path (Join-Path $PSScriptRoot '../..')
$bin='C:\Program Files\PostgreSQL\18\bin'
$l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0);$l.Start();$port=$l.LocalEndpoint.Port;$l.Stop()
$db='lifetime_test_'+[Guid]::NewGuid().ToString('N')
$ps="$bin\psql.exe"
function q([string]$d){& $ps -X -w -h 127.0.0.1 -p $port -U postgres -d $d -v ON_ERROR_STOP=1 -qAt @args;if($LASTEXITCODE){throw 'psql failed'}}
function async-query($app,$sql){
 Start-Job -ArgumentList $ps,$port,$db,$app,$sql -ScriptBlock {
  param($x,$p,$d,$app,$sql)
  $env:PGAPPNAME=$app
  $o=& $x -X -w -h 127.0.0.1 -p $p -U postgres -d $d -v ON_ERROR_STOP=1 -qAt -c $sql 2>&1
  [pscustomobject]@{Code=$LASTEXITCODE;Log=($o -join [char]10)}
 }
}
function await($app,$event){
 for($i=0;$i -lt 35;$i++){
  if((q $db -c "select exists(select from pg_stat_activity where application_name='$app' and wait_event='$event')") -eq 't'){return}
  Start-Sleep -Milliseconds 100
 };throw "$app did not wait on $event"
}
try {
 & "$bin\pg_ctl.exe" -D $PgData -l (Join-Path $PgData 'lifetime-test.log') -o "-c listen_addresses=127.0.0.1 -p $port" -w start
 if($LASTEXITCODE){throw 'pg_ctl start failed'}
 q postgres -c "CREATE DATABASE $db TEMPLATE template0"
 foreach($f in '0015_farm_v2_terrace_fruit_shop.sql','0016_farm_v2_terrace_treasure_display.sql','0021_farm_v2_terrace_treasure_ownership_on_order.sql'){q $db -f (Join-Path $repo "lib/db/migrations/$f")}
 q $db -f (Join-Path $PSScriptRoot 'lifetime.test.sql')
 q $db -f (Join-Path $PSScriptRoot 'history-fixture.sql')
 $h=(q $db -f (Join-Path $PSScriptRoot 'history-reconcile-readonly.sql') | ConvertFrom-Json)
 if(!$h.read_only -or $h.backfill_executed -or $h.matches_existing_ownership -ne 1 -or $h.paid_row_missing_owned_candidate -ne 1 -or $h.unverified_or_inconsistent -ne 2){throw 'history classification mismatch'}
 if((q $db -c "select count(*)=1 and min(acquired_at)='2026-01-02 00:00Z' from public.farm_v2_terrace_treasure_ownership") -ne 't'){throw 'history proof touched ownership'}
 'PASS exact historical receipt, existing ownership and two malformed rows separated; no historical mutation'
 if($HistoryOnly){return}
 $a='51000000-0000-4000-8000-000000001100'
 $k1='51000000-0000-4000-8000-000000001101'
 $k2='51000000-0000-4000-8000-000000001102'
 q $db -c "insert into public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source) values('$a',5000,3000,1000,'fixture')"
 $p1=async-query 'lifetime-first' "BEGIN;SELECT public.farm_v2_terrace_fruit_shop_order('$a','$k1','amethyst-tree',1);SELECT pg_sleep(25);COMMIT;"
 await 'lifetime-first' 'PgSleep'
 $p2=async-query 'lifetime-second' "BEGIN;SELECT public.farm_v2_terrace_fruit_shop_order('$a','$k2','amethyst-tree',1);COMMIT;"
 await 'lifetime-second' 'advisory'
 $r1=Receive-Job $p1 -Wait -AutoRemoveJob;$r2=Receive-Job $p2 -Wait -AutoRemoveJob
 if($r1.Code -ne 0 -or $r2.Code -eq 0 -or $r2.Log -notmatch 'FARM_FRUIT_PIECE_OWNED'){throw "competing order result mismatch: $($r1.Log) / $($r2.Log)"}
 if((q $db -c "select (select count(*)=1 and sum(zhu)=860 and sum(bodhi)=430 and sum(creation)=140 from public.farm_v2_terrace_fruit_orders where user_id='$a') and (select count(*)=1 from public.farm_v2_terrace_treasure_ownership where user_id='$a')") -ne 't'){throw 'racing order debit mismatch'}
 'PASS two simultaneous distinct request IDs on one lifetime SKU; one debit/one ownership after observed advisory lock'
} finally {
 try{q postgres -c "DROP DATABASE IF EXISTS $db"}finally{& "$bin\pg_ctl.exe" -D $PgData -m fast -w stop}
}
