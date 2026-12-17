param([Parameter(Mandatory=$true)][string]$PostgresBin,[switch]$Race,[switch]$ViewOnly,[switch]$DisplayOnly,[switch]$ForwardPackage,[switch]$NativeChest,[switch]$NativeChestRace,[switch]$NativeChestSource,[switch]$NativeDamageSpells,[switch]$NativeObstacleEvents,[switch]$NativeMarkEffects,[switch]$NativeLayerFruit,[switch]$ProductExtension,[switch]$EarthConsumer,[switch]$EventFruit,[switch]$SeatMarks,[switch]$EventMarks,[switch]$NativeClosedPackage)
$ErrorActionPreference='Stop'
$repo=Resolve-Path (Join-Path $PSScriptRoot '../..')
$bin=(Resolve-Path -LiteralPath $PostgresBin).Path
$dir=Join-Path $env:TEMP ('farm-forward-shop-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $dir | Out-Null
$data=Join-Path $dir 'data'
$listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$listener.Start(); $port=$listener.LocalEndpoint.Port; $listener.Stop()
$pw=[guid]::NewGuid().ToString('N'); $pwpath=Join-Path $dir 'pw.txt'
[IO.File]::WriteAllText($pwpath,$pw)
try {
 & "$bin/initdb.exe" -D $data --username=postgres --locale=C -E UTF8 --auth=scram-sha-256 "--pwfile=$pwpath" --no-sync *> (Join-Path $dir 'init.log')
 if($LASTEXITCODE){Get-Content (Join-Path $dir 'init.log') -Tail 12; throw 'Isolated PostgreSQL initialization failed'}
 Remove-Item -LiteralPath $pwpath
 $process=Start-Process -FilePath "$bin/pg_ctl.exe" -ArgumentList "-D `"$data`" -l `"$dir/pg.log`" -w -t 22 -o `"-h 127.0.0.1 -p $port`" start" -WindowStyle Hidden -PassThru
 if(!$process.WaitForExit(26000) -or $process.ExitCode){throw 'Isolated PostgreSQL could not start'}
 foreach($k in (Get-ChildItem Env:PG*).Name){Remove-Item -Path "Env:$k"}
 $env:PGPASSWORD=$pw;$env:PGCLIENTENCODING='UTF8'
 $common=@('-X','-h','127.0.0.1','-p',"$port",'-U','postgres','-v','ON_ERROR_STOP=1')
 & "$bin/psql.exe" @common -d postgres -c 'CREATE DATABASE farm_fruit_fulfillment_forward_pg16'
 if($LASTEXITCODE){throw 'Could not create isolated database'}
 $h=[IO.File]::ReadAllText((Join-Path $repo 'lib/db/migrations/0014_farm_v2_production_incremental.sql'))
 $a=$h.IndexOf('create table if not exists public.farm_v2_consumable_balances(')
 $b=$h.IndexOf('create or replace function public.farm_v2_signin_claim_consumable_day(',$a)
 if($a -lt 0 -or $b -le $a){throw 'Existing consumable tables missing'}
 $slice=Join-Path $dir 'schema.sql'
 [IO.File]::WriteAllText($slice,$h.Substring($a,$b-$a))
 $testargs=@()
 if(@($Race,$ViewOnly,$DisplayOnly,$ForwardPackage,$NativeChest,$NativeChestRace,$NativeChestSource,$NativeDamageSpells,$NativeObstacleEvents,$NativeMarkEffects,$NativeLayerFruit,$ProductExtension,$EarthConsumer,$EventFruit,$SeatMarks,$EventMarks,$NativeClosedPackage).Where({$_}).Count -gt 1){throw 'Choose one QA mode'}
 if($Race){$testargs=@('-v','race_only=1')}
 if($ViewOnly){$testargs=@('-v','view_only=1')}
 if($DisplayOnly){$testargs=@('-v','display_only=1')}
 if($NativeChest){$testargs=@('-v','native_chest=1')}
 if($NativeChestRace){$testargs=@('-v','native_chest=1','-v','native_chest_race=1')}
 if($NativeChestSource){$testargs=@('-v','native_chest=1','-v','native_chest_source=1')}
 if($NativeDamageSpells){$testargs=@('-v','native_chest=1','-v','native_damage_spells=1')}
 if($NativeObstacleEvents){$testargs=@('-v','native_chest=1','-v','native_obstacle_events=1')}
 if($NativeMarkEffects){$testargs=@('-v','native_chest=1','-v','native_mark_effects=1')}
 if($NativeLayerFruit){$testargs=@('-v','native_chest=1','-v','native_layer_fruit=1')}
 if($ProductExtension){$testargs=@('-v','product_extension=1')}
 if($EarthConsumer){$testargs=@('-v','earth_consumer=1')}
 if($EventFruit){$testargs=@('-v','event_fruit=1')}
 if($SeatMarks){$testargs=@('-v','seat_marks=1')}
 if($EventMarks){$testargs=@('-v','event_fruit=1','-v','event_marks=1')}
 if($NativeClosedPackage){
  $closed=Join-Path $dir 'native-terrace-closed.sql'
  & node (Join-Path $repo 'deploy/farm-v2-api/migrations/assemble-terrace-closed-preview.mjs') $closed --isolated-only
  if($LASTEXITCODE){throw 'Closed package assembly failed'}
  $testargs=@('-v',('native_closed_package='+$closed.Replace([char]92,[char]47)))
 }
 if($ForwardPackage){
  $forward=Join-Path $dir 'commerce-forward.sql'
  & node (Join-Path $repo 'deploy/farm-v2-api/migrations/assemble-terrace-commerce-forward.mjs') $forward --isolated-only
  if($LASTEXITCODE){throw 'Forward package assembly failed'}
  $testargs=@('-v',('forward_package='+$forward.Replace('\','/')))
 }

 & "$bin/psql.exe" @common -d farm_fruit_fulfillment_forward_pg16 -v ('consumable_ddl='+$slice.Replace('\','/')) @testargs -f (Join-Path $repo 'qa/terrace-shops/fruit-fulfillment-forward.test.sql')
 if($LASTEXITCODE){throw 'Forward migration validation failed'}
 if($NativeChest){
  $ts=[IO.File]::ReadAllText((Join-Path $repo 'artifacts/api-server/src/routes/farm-v2-terrace-chest.ts'))
  $sqlMatch=[regex]::Match($ts,'const checkNative=`([\s\S]+?)`;')
  if(!$sqlMatch.Success){throw 'Could not locate the actual native attestation SQL'}
  $sql=$sqlMatch.Groups[1].Value.Replace('$1',"'farm_v2_terrace_chest_delivery.read_mine(uuid)'").Replace('$2',"'farm_v2_terrace_chest_delivery.open_mine(uuid,uuid,text,integer)'")
  $data="SET SESSION AUTHORIZATION farm_v2_runtime; SELECT ready::text||':'||encode(sha256(convert_to(definition,'UTF8')),'hex') FROM ($sql) q;"
  $hash=& "$bin/psql.exe" @common -Atq -d farm_fruit_fulfillment_forward_pg16 -c $data
  if($LASTEXITCODE -or $hash -notmatch '^true:[a-f0-9]{64}$'){throw 'Actual native chest attestation did not pass'}
  Write-Output ("TERRACE_NATIVE_CHEST_ATTESTATION_"+$hash)
 }
 if($NativeChestRace){
  $call="SELECT farm_v2_terrace_chest_delivery.open_mine('d4000000-0000-4000-8000-000000000100','d4000000-0000-4000-8000-000000000102','X',2147483647);"
  $workers=@()
  foreach($name in @('chest-one','chest-two')){
   $sqlPath=Join-Path $dir "$name.sql"
   [IO.File]::WriteAllText($sqlPath,("BEGIN;"+[Environment]::NewLine+"SET SESSION AUTHORIZATION farm_v2_runtime;"+[Environment]::NewLine+$call+[Environment]::NewLine+"SELECT pg_sleep(0.8); COMMIT;"))
   $cmd=@($common)+@('-d','farm_fruit_fulfillment_forward_pg16','-Atq','-f',('"' + $sqlPath + '"'))
   $workers+=Start-Process -FilePath "$bin/psql.exe" -ArgumentList $cmd -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $dir "$name.out") -RedirectStandardError (Join-Path $dir "$name.err")
  }
  foreach($worker in $workers){
   if(!$worker.WaitForExit(10000) -or $worker.ExitCode){Get-Content (Join-Path $dir 'chest-one.err'),(Join-Path $dir 'chest-two.err');throw 'Chest race failed'}
  }
  $f=[IO.File]::ReadAllText((Join-Path $dir 'chest-one.out')).Trim()
  if(!$f -or $f -cne [IO.File]::ReadAllText((Join-Path $dir 'chest-two.out')).Trim()){throw 'Chest race did not replay identical receipt'}
  $proof="SELECT CASE WHEN (SELECT count(*) FROM terrace_chest.native_open_events)=1 AND (SELECT count(*) FROM terrace_chest.open_receipts)=1 AND (SELECT sum(creation) FROM public.farm_v2_terrace_fruit_grants WHERE user_id='d4000000-0000-4000-8000-000000000100')=3 THEN 'TERRACE_NATIVE_CHEST_CONCURRENT_PASS' ELSE 'CHEST_DOUBLE_CREDIT' END"
  $got=& "$bin/psql.exe" @common -Atq -d farm_fruit_fulfillment_forward_pg16 -c $proof
  if($LASTEXITCODE -or $got -ne 'TERRACE_NATIVE_CHEST_CONCURRENT_PASS'){throw 'Chest race left more than one asset credit'}
  Write-Output $got
 }
 if($Race){
  $call="SELECT public.farm_v2_terrace_fruit_shop_order('b1000000-0000-4000-8000-000000000100','b1000000-0000-4000-8000-000000000101','spirit-beast-food',2);"
  function Start-QARace([string]$Name,[int]$WaitMilliseconds){
   $sqlPath=Join-Path $dir "$Name.sql"
   $sql="BEGIN;`nSET SESSION AUTHORIZATION farm_v2_runtime;`n$call`nSELECT pg_sleep(" + ($WaitMilliseconds/1000).ToString([Globalization.CultureInfo]::InvariantCulture) + ");`nCOMMIT;"
   [IO.File]::WriteAllText($sqlPath,$sql)
   $command=@($common)+@('-d','farm_fruit_fulfillment_forward_pg16','-Atq','-f',('"' + $sqlPath + '"'))
   return Start-Process -FilePath "$bin/psql.exe" -ArgumentList $command -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $dir "$Name.out") -RedirectStandardError (Join-Path $dir "$Name.err")
  }
  $aa=Start-QARace -Name 'first' -WaitMilliseconds 800
  $bb=Start-QARace -Name 'second' -WaitMilliseconds 800
  foreach($worker in @($aa,$bb)){
    if(!$worker.WaitForExit(10000) -or $worker.ExitCode){Get-Content (Join-Path $dir 'first.err'),(Join-Path $dir 'second.err');throw 'Race transaction failed'}
  }
  $r=[IO.File]::ReadAllText((Join-Path $dir 'first.out')).Trim()
  if(!$r -or $r -cne [IO.File]::ReadAllText((Join-Path $dir 'second.out')).Trim()){throw 'Race did not return one identical receipt'}
  $assert="SELECT CASE WHEN (SELECT count(*) FROM public.farm_v2_terrace_fruit_orders WHERE user_id='b1000000-0000-4000-8000-000000000100')=1 AND (SELECT warehouse_state #>> '{workshop,petFood}' FROM public.farm_v2_player_state WHERE user_id='b1000000-0000-4000-8000-000000000100')='5' AND (public.farm_v2_terrace_fruit_shop_balance_at('b1000000-0000-4000-8000-000000000100',now())->>'zhuguo')='9990' THEN 'FULFILLMENT_RACE_PASS' ELSE 'FULFILLMENT_RACE_FAIL' END"
  $got=& "$bin/psql.exe" @common -Atq -d farm_fruit_fulfillment_forward_pg16 -c $assert
  if($LASTEXITCODE -or $got -ne 'FULFILLMENT_RACE_PASS'){throw 'Race left a duplicate debit or inventory grant'}
  Write-Output $got
 }
}finally {
 Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
 if(Test-Path -LiteralPath $pwpath){Remove-Item -LiteralPath $pwpath}
 if(Test-Path -LiteralPath "$data/postmaster.pid"){& "$bin/pg_ctl.exe" -D $data -w -m fast stop | Out-Null}
}
