param([Parameter(Mandatory=$true)][string]$PostgresBin,[switch]$TeamGrid,[switch]$PrimaryTap,[switch]$Gonggong,[switch]$BreakSnapshot,[switch]$RankChestPreparation,[switch]$RankCommonMailbox,[switch]$PeakSource,[switch]$PeakMailbox)
$ErrorActionPreference='Stop'
$bin=(Resolve-Path -LiteralPath $PostgresBin).Path
$dir=Join-Path $env:TEMP ('farm-terrace-sealed-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $dir | Out-Null
$data=Join-Path $dir 'data'
$port=0
if($Gonggong){
 for($i=0;$i -lt 20;$i++){
  try{
   $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,(Get-Random -Minimum 51000 -Maximum 59000))
   $listener.Start(); $port=$listener.LocalEndpoint.Port; $listener.Stop(); break
  }catch{if($listener){$listener.Stop()}}
 }
 if(!$port){throw 'No isolated proof port'}
}else{
 $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
 $listener.Start(); $port=$listener.LocalEndpoint.Port; $listener.Stop()
}
$pw=[guid]::NewGuid().ToString('N');$pwpath=Join-Path $dir 'pw.txt'
[IO.File]::WriteAllText($pwpath,$pw)
try {
 & "$bin/initdb.exe" -D $data --username=postgres --locale=C -E UTF8 --auth=scram-sha-256 "--pwfile=$pwpath" --no-sync *> (Join-Path $dir 'init.log')
 if($LASTEXITCODE){throw 'Local PostgreSQL initialization failed'}
 Remove-Item -LiteralPath $pwpath
 $startArgs=@('-D',('"' + $data + '"'),'-l',('"' + (Join-Path $dir 'pg.log') + '"'),'-w','-t','22','-o',('"-h 127.0.0.1 -p ' + $port + '"'),'start')
 $p=Start-Process -FilePath "$bin/pg_ctl.exe" -ArgumentList $startArgs -WindowStyle Hidden -PassThru
 if(!$p.WaitForExit(26000) -or $p.ExitCode){throw 'Local PostgreSQL start failed'}
 foreach($name in (Get-ChildItem Env:PG*).Name){Remove-Item -Path "Env:$name"}
 $env:PGPASSWORD=$pw
 $common=@('-X','-h','127.0.0.1','-p',"$port",'-U','postgres','-v','ON_ERROR_STOP=1')
 if($Gonggong){
  & "$bin/psql.exe" @common -d postgres -c 'CREATE DATABASE farm_gonggong_atomic_fixture'
  if($LASTEXITCODE){throw 'Local Gonggong fixture database creation failed'}
  $env:GONGGONG_FIXTURE='disposable-loopback'
  $env:GONGGONG_PG16_PSQL=Join-Path $bin 'psql.exe'
  $env:GONGGONG_PG16_PORT="$port"
  & node (Join-Path $PSScriptRoot '../farm-terrace-private-gonggong/proof.mjs')
  if($LASTEXITCODE){throw 'Native Gonggong validation failed'}
  return
 }
 & "$bin/psql.exe" @common -d postgres -c 'CREATE DATABASE farm_terrace_sealed_local'
 if($LASTEXITCODE){throw 'Local PostgreSQL database creation failed'}
 $argsForProof=@()
 if($BreakSnapshot){$argsForProof=@("-v","break_snapshot=1")}
 if($RankChestPreparation){$argsForProof=@("-v","break_snapshot=1","-v","rank_chest_preparation=1")}
 if($RankCommonMailbox -or $PeakMailbox){
  $existing=Join-Path $PSScriptRoot '../../artifacts/api-server/docs/sql/original-0051-recovery/rank-mail/0025-formal-guarded.sql'
  $source=[IO.File]::ReadAllText($existing).Replace([Environment]::NewLine,[string][char]10)
  $names=@('farm_v2_rank.authorize_reward_mail','core.inbox_enqueue','farm_v2_rewards.rank_inbox_grant','public.inbox_action')
  if($PeakMailbox){$names+=@('farm_v2_rank.frozen_reward_bundle','farm_v2_rank.queue_frozen_reward_mail')}
  $extract=foreach($name in $names){
   $pattern='(?ms)^CREATE (?:OR REPLACE )?FUNCTION '+[regex]::Escape($name)+'\(.*?\bAS (\$[A-Za-z_]+\$)\s*.*?\1;'
   $found=[regex]::Matches($source,$pattern)
   if($found.Count -ne 1){throw 'Approved mailbox function extraction mismatch'}
   $found[0].Value
  }
  $path=Join-Path $dir 'approved-common-mail-functions.sql'
  [IO.File]::WriteAllText($path,($extract -join [Environment]::NewLine),[Text.UTF8Encoding]::new($false))
  $argsForProof=@("-v","break_snapshot=1","-v","rank_chest_preparation=1","-v",
   ('mail_original='+$path.Replace('\','/')))
 }

 if($TeamGrid){$argsForProof=@("-v","team_grid=1")}
 if($PrimaryTap){$argsForProof=@("-v","primary_tap=1")}
 if($PeakSource){$argsForProof=@("-v","peak_source=1")}
 if($PeakMailbox){
  $commonFixture=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'break-common-mail.pg16.sql'))
  $boundary=$commonFixture.IndexOf('CREATE TABLE farm_v2_rank.participants(')
  if($boundary -lt 0){throw 'Core mail fixture boundary changed'}
  $commonFixture=$commonFixture.Substring(0,$boundary).Replace("CREATE SCHEMA farm_v2_rank;","")
  $commonPath=Join-Path $dir 'local-core-inbox-fixture.sql'
  [IO.File]::WriteAllText($commonPath,$commonFixture,[Text.UTF8Encoding]::new($false))
  $coinFixture=[IO.File]::ReadAllText((Join-Path $PSScriptRoot '../../lib/db/migrations/0004_farm_v2_local_coin_bank.sql'))
  $boundary=$coinFixture.IndexOf('CREATE FUNCTION farm_v2_bank.read_balances')
  if($boundary -lt 0){throw 'Farm coin fixture boundary changed'}
  $coinPath=Join-Path $dir 'original-local-coin-tables.sql'
  [IO.File]::WriteAllText($coinPath,$coinFixture.Substring(0,$boundary),[Text.UTF8Encoding]::new($false))
  $argsForProof=@("-v","peak_source=1","-v","peak_mailbox=1","-v",('mail_original='+$path.Replace('\','/')),
   "-v",('common_mail_fixture='+$commonPath.Replace('\','/')),"-v",('coin_tables='+$coinPath.Replace('\','/')))
 }
 & "$bin/psql.exe" @common -d farm_terrace_sealed_local @argsForProof -f (Join-Path $PSScriptRoot 'sealed-terrain.pg16.sql')
 if($LASTEXITCODE){throw 'Native sealed terrain validation failed'}
} finally {
 Remove-Item Env:PGPASSWORD,Env:GONGGONG_FIXTURE,Env:GONGGONG_PG16_PSQL,Env:GONGGONG_PG16_PORT -ErrorAction SilentlyContinue
 if(Test-Path -LiteralPath $pwpath){Remove-Item -LiteralPath $pwpath}
 if(Test-Path -LiteralPath (Join-Path $data 'postmaster.pid')){& "$bin/pg_ctl.exe" -D $data -w -m fast stop | Out-Null}
}
