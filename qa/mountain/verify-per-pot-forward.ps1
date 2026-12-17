param([Parameter(Mandatory=$true)][string]$PostgresBin,[switch]$RollbackOnly,[switch]$AclOnly,[switch]$CanonicalOnly)
$ErrorActionPreference='Stop'
$repo=Resolve-Path (Join-Path $PSScriptRoot '../..')
$bin=(Resolve-Path -LiteralPath $PostgresBin).Path
$dir=Join-Path $env:TEMP ('farm-forward-mountain-'+[guid]::NewGuid().ToString('N'))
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
 & "$bin/psql.exe" @common -d postgres -c 'CREATE DATABASE farm_mountain_forward_pg16'
 if($LASTEXITCODE){throw 'Could not create isolated database'}
 $mode=@()
 if($RollbackOnly){$mode=@('-v','rollback_only=1')}
 if($AclOnly){$mode=@('-v','acl_only=1')}
 if($CanonicalOnly){$mode=@('-v','canonical_only=1')}
 & "$bin/psql.exe" @common -d farm_mountain_forward_pg16 @mode -f (Join-Path $repo 'qa/mountain/per-pot-forward.test.sql')
 if($LASTEXITCODE){throw 'Mountain forward validation failed'}
}finally {
 Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
 if(Test-Path -LiteralPath $pwpath){Remove-Item -LiteralPath $pwpath}
 if(Test-Path -LiteralPath "$data/postmaster.pid"){& "$bin/pg_ctl.exe" -D $data -w -m fast stop | Out-Null}
}
