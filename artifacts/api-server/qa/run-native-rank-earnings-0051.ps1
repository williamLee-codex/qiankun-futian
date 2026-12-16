param(
 [Parameter(Mandatory)][string]$OfficialPreviewDownload,
 [Parameter(Mandatory)][string]$ProofNodeModules,
 [string]$PostgreSqlBin = 'C:\Program Files\PostgreSQL\18\bin'
)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$pg=(Resolve-Path -LiteralPath $PostgreSqlBin).Path
$stage=Join-Path ([IO.Path]::GetTempPath()) ('farm-earnings-0051-native-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $stage | Out-Null
$raw=(Resolve-Path -LiteralPath $OfficialPreviewDownload).Path
if((Get-FileHash $raw).Hash -ne '30DF5C38556FB67243BB9A8F20421F3450D30B130D022D082704CF23C2253CD4'){throw '0025 SHA-256 mismatch'}
$utf=[Text.UTF8Encoding]::new($false)
$exact=[IO.File]::ReadAllLines($raw)
$ddl=Join-Path $stage 'approved-0025-excerpt.sql'
[IO.File]::WriteAllLines($ddl,$exact[835..1607],$utf)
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

 $env:PGPASSWORD=$op;$db='earnings_0051_disposable'
 & "$pg\createdb.exe" -h 127.0.0.1 -p $port -U postgres $db
 if($LASTEXITCODE){throw 'local createdb failed'}
 function q {
   & "$pg\psql.exe" -X -h 127.0.0.1 -p $port -U postgres -d $db -qAt -v ON_ERROR_STOP=1 @args
   if($LASTEXITCODE){throw 'fixture SQL failed'}
 }
 if((q -c "SELECT current_database() = '$db' AND host(inet_server_addr())='127.0.0.1' AND current_user='postgres' AND to_regnamespace('f90mail_qa_rank') IS NULL") -cne 't'){throw 'wrong local target'}
 q -c 'CREATE ROLE farm_v2_runtime NOLOGIN; CREATE FUNCTION public.earnings_disposable_marker() RETURNS text LANGUAGE sql AS $$ SELECT ''earnings-0051-disposable-only''::text $$'
 q -f $ddl
 $env:EARNINGS_PORT=$port;$env:EARNINGS_PW=$op
 $env:RANK_WORKTREE=$repo;$env:RANK_DEPS=(Resolve-Path -LiteralPath $ProofNodeModules).Path;$env:RANK_OUT=Join-Path $stage 'native-test.cjs'
 node -e 'require(process.env.RANK_DEPS+"/esbuild").buildSync({entryPoints:[process.env.RANK_WORKTREE+"/artifacts/api-server/qa/farm-v2-rank-earnings-native-0051.mts"],nodePaths:[process.env.RANK_DEPS],outfile:process.env.RANK_OUT,bundle:true,format:"cjs",platform:"node"})'
 if($LASTEXITCODE){throw 'native proof build failed'}
 node $env:RANK_OUT
 if($LASTEXITCODE){throw 'native earnings proof failed'}
} finally {
 Remove-Item Env:EARNINGS_PW,Env:PGPASSWORD -ErrorAction SilentlyContinue
 if(Test-Path -LiteralPath $p){Remove-Item -LiteralPath $p}
 if(Test-Path -LiteralPath (Join-Path $data 'postmaster.pid')){ & "$pg\pg_ctl.exe" -D $data -m fast -w stop }
}
