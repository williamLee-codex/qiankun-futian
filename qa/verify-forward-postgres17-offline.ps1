param([Parameter(Mandatory=$true)]
 [ValidateSet('Commerce','EarthVoucher','PeriodicDelivery','MountainReadOnly','ClosedTerrace','PeakMailbox','ChestDelivery','ChestRace','PrimaryStrike','BreakSettlement')][string]$Mode)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$root=Join-Path $env:TEMP ('farm-forward-pg17-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $root | Out-Null
$encoding=[Text.UTF8Encoding]::new($false)
$mountain=$Mode -eq 'MountainReadOnly'
$peak=$Mode -eq 'PeakMailbox'
$sealedProof=$Mode -in ('PrimaryStrike','BreakSettlement')
$chest=$Mode -in ('ChestDelivery','ChestRace')
$stem=if($mountain){'farm_mountain_forward'}elseif($peak){'farm_peak_mailbox_forward'}else{'farm_fruit_fulfillment_forward'}
$db=if($sealedProof){'farm_terrace_sealed_local'}else{$stem+'_pg17'}
$guardDatabase=if($peak -or $sealedProof){'farm_terrace_sealed_local'}else{$stem+'_pg16'}
$testRel=if($mountain){'qa/mountain/per-pot-forward.test.sql'}
 elseif($peak -or $sealedProof){'qa/terrace-664-server/sealed-terrain.pg16.sql'}
 else{'qa/terrace-shops/fruit-fulfillment-forward.test.sql'}
$testPath=Join-Path $repo $testRel
function Convert-GeneratedLocalGuard($text) {
 if(!$text.Contains($guardDatabase) -or !$text.Contains('160000 AND 169999')) {
  throw 'Expected local-only PostgreSQL 16 guard not found'
 }
 # Only isolated generated copies are retargeted. Source and live preflight stay unchanged.
 $text.Replace($guardDatabase,$db).Replace('160000 AND 169999','170000 AND 179999').
  Replace('ISOLATED_PG16_ONLY','ISOLATED_PG17_ONLY')
}
$test=Convert-GeneratedLocalGuard ([IO.File]::ReadAllText($testPath))
function Resolve-RepositoryIncludes($text,$sourcePath){
 [regex]::Replace($text,'(?m)^\\ir ([^\r\n]+)',{
  param($match)
  $included=[IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $sourcePath) $match.Groups[1].Value.Trim()))
  if(!$included.StartsWith($repo+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){
   throw 'Unexpected fixture include outside repository'
  }
  '\i /src/'+([IO.Path]::GetRelativePath($repo,$included)).Replace([char]92,[char]47)
 })
}
$test=Resolve-RepositoryIncludes $test $testPath
 if($chest){
  $path=Join-Path $repo 'qa/terrace-shops/terrace-native-chest.test.sql'
  $content=[IO.File]::ReadAllText($path)
  if(!$content.Contains("current_database()='farm_fruit_fulfillment_forward_pg16'")){throw 'Chest fixture database guard changed'}
  $content=$content.Replace("current_database()='farm_fruit_fulfillment_forward_pg16'","current_database()='$db'")
  [IO.File]::WriteAllText((Join-Path $root 'chest.sql'),(Resolve-RepositoryIncludes $content $path),$encoding)
  $include='\i /src/qa/terrace-shops/terrace-native-chest.test.sql'
  if(!$test.Contains($include)){throw 'Chest fixture include changed'}
  $test=$test.Replace($include,'\i /qa-proof/chest.sql')
 }
[IO.File]::WriteAllText((Join-Path $root 'proof.sql'),$test,$encoding)
$vars=@()
if($peak){
 $raw=[IO.File]::ReadAllText((Join-Path $repo 'artifacts/api-server/docs/sql/original-0051-recovery/rank-mail/0025-formal-guarded.sql')).Replace([Environment]::NewLine,[string][char]10)
 $names=@('farm_v2_rank.authorize_reward_mail','core.inbox_enqueue','farm_v2_rewards.rank_inbox_grant','public.inbox_action',
   'farm_v2_rank.frozen_reward_bundle','farm_v2_rank.queue_frozen_reward_mail')
 $approved=foreach($name in $names){
  $pattern='(?ms)^CREATE (?:OR REPLACE )?FUNCTION '+[regex]::Escape($name)+'\(.*?\bAS (\$[A-Za-z_]+\$)\s*.*?\1;'
  $found=[regex]::Matches($raw,$pattern)
  if($found.Count -ne 1){throw 'Original shared mailbox extraction no longer matches'}
  $found[0].Value
 }
 [IO.File]::WriteAllText((Join-Path $root 'original-mail.sql'),($approved -join [Environment]::NewLine),$encoding)
 $fixture=[IO.File]::ReadAllText((Join-Path $repo 'qa/terrace-664-server/break-common-mail.pg16.sql'))
 $marker=$fixture.IndexOf('CREATE TABLE farm_v2_rank.participants(')
 if($marker -lt 0){throw 'Core inbox fixture boundary changed'}
 [IO.File]::WriteAllText((Join-Path $root 'core-mail-fixture.sql'),$fixture.Substring(0,$marker).Replace('CREATE SCHEMA farm_v2_rank;',''),$encoding)
 $bank=[IO.File]::ReadAllText((Join-Path $repo 'lib/db/migrations/0004_farm_v2_local_coin_bank.sql'))
 $marker=$bank.IndexOf('CREATE FUNCTION farm_v2_bank.read_balances')
 if($marker -lt 0){throw 'Existing Farm coin fixture boundary changed'}
 [IO.File]::WriteAllText((Join-Path $root 'coin-fixture.sql'),$bank.Substring(0,$marker),$encoding)
 $vars=@('-v','peak_source=1','-v','peak_mailbox=1','-v','mail_original=/qa-proof/original-mail.sql',
     '-v','common_mail_fixture=/qa-proof/core-mail-fixture.sql','-v','coin_tables=/qa-proof/coin-fixture.sql')
}elseif($sealedProof){
 $vars=if($Mode -eq 'PrimaryStrike'){@('-v','primary_tap=1')}else{@('-v','break_snapshot=1','-v','rank_chest_preparation=1')}
}elseif($mountain){
 $vars=@('-v','canonical_only=1')
}else{
 $ddl=[IO.File]::ReadAllText((Join-Path $repo 'lib/db/migrations/0014_farm_v2_production_incremental.sql'))
 $start=$ddl.IndexOf('create table if not exists public.farm_v2_consumable_balances(')
 $end=$ddl.IndexOf('create or replace function public.farm_v2_signin_claim_consumable_day(',$start)
 if($start -lt 0 -or $end -le $start){throw 'Existing consumable schema slice not found'}
 [IO.File]::WriteAllText((Join-Path $root 'consumables.sql'),$ddl.Substring($start,$end-$start),$encoding)
 $vars=@('-v','consumable_ddl=/qa-proof/consumables.sql')
 switch($Mode){
  'EarthVoucher' {$vars+=@('-v','earth_consumer=1')}
  'PeriodicDelivery' {$vars+=@('-v','product_extension=1')}
  'ChestDelivery' {$vars+=@('-v','native_chest=1')}
  'ChestRace' {$vars+=@('-v','native_chest=1','-v','native_chest_race=1')}
  'Commerce' {
   $built=Join-Path $root 'package-initial.sql'
   node (Join-Path $repo 'deploy/farm-v2-api/migrations/assemble-terrace-commerce-forward.mjs') $built --isolated-only
   if($LASTEXITCODE){throw 'Isolated commerce assembly failed'}
   [IO.File]::WriteAllText((Join-Path $root 'package.sql'),(Convert-GeneratedLocalGuard ([IO.File]::ReadAllText($built))),$encoding)
   $vars+=@('-v','forward_package=/qa-proof/package.sql')
  }
  'ClosedTerrace' {
   $built=Join-Path $root 'package-initial.sql'
   node (Join-Path $repo 'deploy/farm-v2-api/migrations/assemble-terrace-closed-preview.mjs') $built --isolated-only
   if($LASTEXITCODE){throw 'Isolated closed terrace assembly failed'}
   [IO.File]::WriteAllText((Join-Path $root 'package.sql'),(Convert-GeneratedLocalGuard ([IO.File]::ReadAllText($built))),$encoding)
   $vars+=@('-v','native_closed_package=/qa-proof/package.sql')
  }
 }
}
$id=$null
try {
 $name='farm-forward-pg17-'+[Guid]::NewGuid().ToString('N')
 $id=docker run --pull never --rm --network none --name $name -d --env POSTGRES_HOST_AUTH_METHOD=trust --mount "type=bind,source=$repo,target=/src,readonly" --mount "type=bind,source=$root,target=/qa-proof,readonly" postgres:17.6
 if($LASTEXITCODE -or $id -notmatch '^[0-9a-f]{64}$'){throw 'Existing offline PostgreSQL 17.6 image did not start'}
 $ready=$false
 for($i=0;$i -lt 25;$i++){
  docker exec $id pg_isready -h 127.0.0.1 -U postgres *> $null
  if(!$LASTEXITCODE){$ready=$true;break}
  Start-Sleep -Milliseconds 650
 }
 if(!$ready){throw 'Offline PostgreSQL 17.6 was not ready'}
 $net=docker inspect --format '{{.HostConfig.NetworkMode}}' $id
 if($LASTEXITCODE -or $net -ne 'none'){throw 'Expected isolated container network'}
 docker exec $id psql -h 127.0.0.1 -X -U postgres -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $db"
 if($LASTEXITCODE){throw 'Isolated database creation failed'}
 docker exec $id psql -h 127.0.0.1 -X -U postgres -d $db -v ON_ERROR_STOP=1 -c 'SHOW server_version' @vars -f /qa-proof/proof.sql
 if($LASTEXITCODE){throw "Offline PostgreSQL 17 acceptance failed: $Mode"}
 if($Mode -eq 'ChestDelivery'){
  $ts=[IO.File]::ReadAllText((Join-Path $repo 'artifacts/api-server/src/routes/farm-v2-terrace-chest.ts'))
  $at=[regex]::Match($ts,'const checkNative=`([\s\S]+?)`;')
  if(!$at.Success){throw 'Native chest attestation query unavailable'}
  $sql=$at.Groups[1].Value.Replace('$1',"'farm_v2_terrace_chest_delivery.read_mine(uuid)'").Replace('$2',"'farm_v2_terrace_chest_delivery.open_mine(uuid,uuid,text,integer)'")
  $out=docker exec $id psql -h 127.0.0.1 -X -U postgres -d $db -v ON_ERROR_STOP=1 -Atq -c "SET SESSION AUTHORIZATION farm_v2_runtime; SELECT ready::text||':'||encode(sha256(convert_to(definition,'UTF8')),'hex') FROM ($sql) q;"
  if($LASTEXITCODE -or $out -notmatch '^true:[a-f0-9]{64}$'){throw 'Actual chest attestation refused the offline database'}
  'FARM_NATIVE_CHEST_RPC_ATTESTATION_PASS'
 }
 if($Mode -eq 'ChestRace'){
  $body=@'
BEGIN;
SET SESSION AUTHORIZATION farm_v2_runtime;
SELECT farm_v2_terrace_chest_delivery.open_mine('d4000000-0000-4000-8000-000000000100','d4000000-0000-4000-8000-000000000102','X',2147483647);
SELECT pg_sleep(2);
COMMIT;
'@
  $workers=@()
  foreach($n in @('chest-first','chest-second')){
   [IO.File]::WriteAllText((Join-Path $root "$n.sql"),$body,$encoding)
   $args=@('exec','--env',("PGAPPNAME="+$n),$id,'psql','-X','-h','127.0.0.1','-U','postgres','-d',$db,'-Atq','-v','ON_ERROR_STOP=1','-f',("/qa-proof/"+$n+".sql"))
   $workers+=Start-Process docker -ArgumentList $args -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $root "$n.out") -RedirectStandardError (Join-Path $root "$n.err")
  }
  $overlap=$false
  for($i=0;$i -lt 10;$i++){
   $n=docker exec $id psql -h 127.0.0.1 -X -U postgres -d $db -v ON_ERROR_STOP=1 -Atq -c "select count(*) from pg_stat_activity where application_name in ('chest-first','chest-second') and state='active'"
   if($LASTEXITCODE){throw 'Chest overlap check failed'}
   if($n -eq '2'){$overlap=$true;break}
   Start-Sleep -Milliseconds 150
  }
  foreach($job in $workers){
   if(!$job.WaitForExit(14000) -or $job.ExitCode){Get-Content (Join-Path $root 'chest-first.err'),(Join-Path $root 'chest-second.err');throw 'Offline chest race process failed'}
  }
  $a=[IO.File]::ReadAllText((Join-Path $root 'chest-first.out')).Trim()
  $b=[IO.File]::ReadAllText((Join-Path $root 'chest-second.out')).Trim()
  if(!$overlap -or !$a -or $a -cne $b){throw 'No overlapping chest requests with an identical replay receipt'}
  $out=docker exec $id psql -h 127.0.0.1 -X -U postgres -d $db -v ON_ERROR_STOP=1 -Atq -c "select (select count(*) from terrace_chest.native_open_events)=1 and (select count(*) from terrace_chest.open_receipts)=1 and (select sum(creation) from public.farm_v2_terrace_fruit_grants where user_id='d4000000-0000-4000-8000-000000000100')=3"
  if($LASTEXITCODE -or $out -ne 't'){throw 'Offline chest race did not leave precisely one correct asset credit'}
  'FARM_NATIVE_CHEST_CONCURRENCY_IDENTICAL_RECEIPT_AND_ONE_GRANT_PASS'
 }
 "FARM_RELEASE_PG17_NETWORK_NONE_PASS $Mode"
} finally {
 if($id -match '^[0-9a-f]{64}$'){docker stop $id | Out-Null}
}