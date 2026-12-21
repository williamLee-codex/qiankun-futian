param([string]$PostgresBin='C:\Program Files\PostgreSQL\18\bin')
$ErrorActionPreference='Stop'
$installer=Join-Path $PSScriptRoot '../../artifacts/api-server/docs/sql/farm-v2-terrace-664-read-preview.sql'
$root=Join-Path $env:TEMP ('terrace-portable-read-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root | Out-Null
$pg=Join-Path $root 'data'
$socket=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0);$socket.Start();$port=$socket.LocalEndpoint.Port;$socket.Stop()
& "$PostgresBin\initdb.exe" -D $pg -U postgres -A trust --no-locale -E UTF8 --no-sync
if($LASTEXITCODE){throw 'initdb failed'}
function q([string]$db){ & "$PostgresBin\psql.exe" -X -w -h 127.0.0.1 -p $port -U postgres -d $db -v ON_ERROR_STOP=1 -qAt @args; if($LASTEXITCODE){throw 'psql fixture/check failed'} }
$expected='bd66102d5ff0c0368bd85c75b16b2e5a4bfe4030'
$old='37973daf6ea43e505b72725ee5b2613dad0ce805'
$begin="BEGIN; SET LOCAL farm_v2.terrace_preview_expected_sha='$expected';"
function rejects([string]$db,[string]$variation,[string]$reason){
 $log=Join-Path $root ('negative-'+[Guid]::NewGuid().ToString('N')+'.log')
 & "$PostgresBin\psql.exe" -X -w -h 127.0.0.1 -p $port -U postgres -d $db -v ON_ERROR_STOP=1 -qAt -c $variation -f $installer *> $log
 $code=$LASTEXITCODE
 if($code -eq 0 -or !(Select-String -Path $log -Pattern $reason -SimpleMatch -Quiet)){Get-Content $log;throw "Expected failure $reason"}
 "PASS rejected $reason"
}
try {
 & "$PostgresBin\pg_ctl.exe" -D $pg -l (Join-Path $root 'server.log') -o "-c listen_addresses=127.0.0.1 -p $port" -w start
 if($LASTEXITCODE){throw 'pg_ctl failed'}
 q postgres -c 'CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE farm_terrace_664_preview LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS'
 q postgres -c 'CREATE DATABASE neondb'
 q neondb -f (Join-Path $PSScriptRoot 'fixture.sql')
 rejects postgres $begin 'TERRACE_664_PREVIEW_DATABASE'
 rejects neondb "BEGIN; SET LOCAL farm_v2.terrace_preview_expected_sha='$old';" 'TERRACE_664_PREVIEW_EXPECTED_BUILD'
 rejects neondb "BEGIN; SET LOCAL farm_v2.terrace_preview_expected_sha='$(('0'*40))';" 'TERRACE_664_PREVIEW_ATTESTATION'
 rejects neondb "$begin UPDATE farm_v2_terrace_preview_guard.target SET build_sha='$old';" 'TERRACE_664_PREVIEW_ATTESTATION'
 rejects neondb "$begin ALTER TABLE farm_v2_terrace_preview_guard.target DROP CONSTRAINT target_branch; UPDATE farm_v2_terrace_preview_guard.target SET branch_id='wrong';" 'TERRACE_664_PREVIEW_ATTESTATION'
 rejects neondb "$begin ALTER TABLE farm_v2_terrace_preview_guard.target DROP CONSTRAINT target_project; UPDATE farm_v2_terrace_preview_guard.target SET project_id='wrong';" 'TERRACE_664_PREVIEW_ATTESTATION'
 rejects neondb "$begin ALTER TABLE farm_v2_terrace_preview_guard.target DROP CONSTRAINT target_grid; UPDATE farm_v2_terrace_preview_guard.target SET grid_count=ARRAY[664]::smallint[];" 'TERRACE_664_PREVIEW_ATTESTATION'
 rejects neondb "$begin ALTER TABLE farm_v2_terrace_preview_guard.target DROP CONSTRAINT target_no_writes; UPDATE farm_v2_terrace_preview_guard.target SET writes_enabled=true;" 'TERRACE_664_PREVIEW_ATTESTATION'
 q neondb -c $begin -f $installer -f (Join-Path $PSScriptRoot 'preview-read.test.sql')
 $verified=q neondb -c "SELECT to_regnamespace('farm_v2_terrace_read_preview') IS NULL AND NOT EXISTS(SELECT FROM auth.users) AND NOT EXISTS(SELECT FROM core.users) AND NOT EXISTS(SELECT FROM public.core_wallets) AND NOT EXISTS(SELECT FROM public.farm_v2_player_state) AND EXISTS(SELECT FROM farm_v2_terrace_preview_guard.target WHERE build_sha='$expected' AND NOT writes_enabled);"
 if($verified -ne 't'){throw 'test residue'}
 'PASS explicit rollback removed installer, terrain and synthetic account rows; target unchanged'
} finally {
 & "$PostgresBin\pg_ctl.exe" -D $pg -m fast -w stop
}
