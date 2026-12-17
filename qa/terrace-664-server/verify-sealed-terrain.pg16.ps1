param([Parameter(Mandatory=$true)][string]$PostgresBin,[switch]$TeamGrid,[switch]$PrimaryTap,[switch]$Gonggong,[switch]$BreakSnapshot)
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
 if($TeamGrid){$argsForProof=@("-v","team_grid=1")}
 if($PrimaryTap){$argsForProof=@("-v","primary_tap=1")}
 & "$bin/psql.exe" @common -d farm_terrace_sealed_local @argsForProof -f (Join-Path $PSScriptRoot 'sealed-terrain.pg16.sql')
 if($LASTEXITCODE){throw 'Native sealed terrain validation failed'}
} finally {
 Remove-Item Env:PGPASSWORD,Env:GONGGONG_FIXTURE,Env:GONGGONG_PG16_PSQL,Env:GONGGONG_PG16_PORT -ErrorAction SilentlyContinue
 if(Test-Path -LiteralPath $pwpath){Remove-Item -LiteralPath $pwpath}
 if(Test-Path -LiteralPath (Join-Path $data 'postmaster.pid')){& "$bin/pg_ctl.exe" -D $data -w -m fast stop | Out-Null}
}
