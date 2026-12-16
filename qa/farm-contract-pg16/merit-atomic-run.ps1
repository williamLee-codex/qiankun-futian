param([string]$PostgresBin=(Join-Path $HOME 'farm-pg16-edb-contracts/pgsql/bin'))
$ErrorActionPreference='Stop'
$bin=(Resolve-Path -LiteralPath $PostgresBin).Path
$dir=Join-Path ([IO.Path]::GetTempPath()) ('farm-merit-pg16-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $dir | Out-Null
$data=Join-Path $dir 'data'
$pwPath=Join-Path $dir 'pw.txt'
$bankPath=Join-Path $dir 'native-bank-slice.sql'
$source=[IO.File]::ReadAllText((Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../lib/db/migrations/0004_farm_v2_local_coin_bank.sql')).Path)
$cut=$source.IndexOf('CREATE FUNCTION farm_v2_bank.coin_land_rights(')
if($cut -le 0){throw 'expected canonical bank slice missing'}
[IO.File]::WriteAllText($bankPath,$source.Substring(0,$cut))
$l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$l.Start();$port=$l.LocalEndpoint.Port;$l.Stop()
$pw=[guid]::NewGuid().ToString('N')
[IO.File]::WriteAllText($pwPath,$pw)
try {
 & "$bin/initdb.exe" -D $data --username=postgres --locale=C -E UTF8 --auth=scram-sha-256 "--pwfile=$pwPath" --no-sync
 if($LASTEXITCODE){throw 'disposable PG16 initialization failed'}
 $p=Start-Process -FilePath "$bin/pg_ctl.exe" -ArgumentList "-D `"$data`" -l `"$dir/pg.log`" -w -t 20 -o `"-h 127.0.0.1 -p $port`" start" -WindowStyle Hidden -PassThru
 if(!$p.WaitForExit(25000) -or $p.ExitCode){throw 'isolated PG16 startup failed'}
 foreach($k in (Get-ChildItem Env:PG*).Name){Remove-Item "Env:$k"}
 $env:PGPASSWORD=$pw;$env:PGCLIENTENCODING='UTF8'
 $argsList=@('-X','-h','127.0.0.1','-p',"$port",'-U','postgres','-v','ON_ERROR_STOP=1','-v',('bank_slice='+$bankPath.Replace('\','/')))
 $q=(Resolve-Path (Join-Path $PSScriptRoot 'merit-atomic.test.sql')).Path
 & "$bin/psql.exe" @argsList -d postgres -c 'CREATE DATABASE farm_merit_atomic_pg16'
 if($LASTEXITCODE){throw 'disposable DB creation failed'}
 $red=(& "$bin/psql.exe" @argsList -d farm_merit_atomic_pg16 -f $q 2>&1 | Out-String)
 if(!$LASTEXITCODE -or $red -notmatch 'INVALID_FARM_WALLET_OPERATION'){Write-Output $red;throw 'expected existing bank contract failure not reproduced'}
 Write-Output 'RED_CONFIRMED INVALID_FARM_WALLET_OPERATION'
 & "$bin/psql.exe" @argsList -d postgres -c 'DROP DATABASE farm_merit_atomic_pg16' -c 'DROP ROLE farm_v2_runtime, service_role, authenticated, anon' -c 'CREATE DATABASE farm_merit_atomic_pg16'
 if($LASTEXITCODE){throw 'disposable DB reset failed'}
 & "$bin/psql.exe" @argsList -d farm_merit_atomic_pg16 -v candidate=1 -f $q
 if($LASTEXITCODE){throw 'merit atomic proof failed'}
} finally {
 Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
 if(Test-Path -LiteralPath $pwPath){Remove-Item -LiteralPath $pwPath}
 if(Test-Path -LiteralPath "$data/postmaster.pid"){& "$bin/pg_ctl.exe" -D $data -w -m fast stop;if($LASTEXITCODE){throw 'disposable server failed to stop'}}
}