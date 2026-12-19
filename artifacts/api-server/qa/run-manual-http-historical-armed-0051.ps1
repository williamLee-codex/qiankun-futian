param(
 [Parameter(Mandatory)][string]$OriginalStoppedFixture,
 [Parameter(Mandatory)][string]$ProofNodeModules,
 [string]$PostgreSqlBin='C:\Program Files\PostgreSQL\18\bin'
)
$ErrorActionPreference='Stop'
$src=(Resolve-Path -LiteralPath $OriginalStoppedFixture).Path
$allowed=(Resolve-Path -LiteralPath (Join-Path $HOME 'farm-v2-dec09-double-pg')).Path
if($src -cne $allowed -or (Test-Path (Join-Path $src 'postmaster.pid'))){throw 'requires original stopped historical synthetic fixture'}
$pg=(Resolve-Path -LiteralPath $PostgreSqlBin).Path
$stage=Join-Path ([IO.Path]::GetTempPath()) ('farm-manual-historical-qa-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $stage | Out-Null
$data=Join-Path $stage 'data'
Copy-Item -LiteralPath $src -Destination $data -Recurse
$l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0);$l.Start();$port=$l.LocalEndpoint.Port;$l.Stop()
Get-ChildItem Env:PG* | ForEach-Object {Remove-Item ("Env:"+$_.Name)}
Remove-Item Env:DATABASE_URL,Env:POSTGRES_URL,Env:EARNINGS_PW -ErrorAction SilentlyContinue
try{
 $log=Join-Path $stage 'pg.log'
 $proc=Start-Process -FilePath "$pg\pg_ctl.exe" -ArgumentList "-D `"$data`" -l `"$log`" -w -t 15 -o `"-h 127.0.0.1 -p $port`" start" -RedirectStandardOutput (Join-Path $stage 'out.log') -RedirectStandardError (Join-Path $stage 'err.log') -WindowStyle Hidden -PassThru
 if(!$proc.WaitForExit(23000) -or $proc.ExitCode){throw 'disposable fixture start failed'}
 $env:HISTORIC_ARMED_FIXTURE='disposable-loopback';$env:EARNINGS_PORT=$port
 $env:RANK_WORKTREE=(Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
 $env:RANK_DEPS=(Resolve-Path -LiteralPath $ProofNodeModules).Path
 $env:RANK_OUT=Join-Path $stage 'historical-armed-qa.cjs'
 node -e 'require(process.env.RANK_DEPS+"/esbuild").buildSync({entryPoints:[process.env.RANK_WORKTREE+"/artifacts/api-server/qa/farm-v2-manual-http-historical-armed-0051.mts"],nodePaths:[process.env.RANK_DEPS],outfile:process.env.RANK_OUT,bundle:true,format:"cjs",platform:"node"})'
 if($LASTEXITCODE){throw 'build failed'}
 node $env:RANK_OUT
 if($LASTEXITCODE){throw 'historical HTTP QA failed'}
} finally {
 Remove-Item Env:HISTORIC_ARMED_FIXTURE,Env:EARNINGS_PORT -ErrorAction SilentlyContinue
 if(Test-Path (Join-Path $data 'postmaster.pid')){ & "$pg\pg_ctl.exe" -D $data -m fast -w stop }
}
