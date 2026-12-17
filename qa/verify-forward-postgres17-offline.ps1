param([Parameter(Mandatory=$true)]
 [ValidateSet('Commerce','EarthVoucher','PeriodicDelivery','MountainReadOnly','ClosedTerrace')][string]$Mode)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$root=Join-Path $env:TEMP ('farm-forward-pg17-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $root | Out-Null
$encoding=[Text.UTF8Encoding]::new($false)
$mountain=$Mode -eq 'MountainReadOnly'
$stem=if($mountain){'farm_mountain_forward'}else{'farm_fruit_fulfillment_forward'}
$db=$stem+'_pg17'
$testRel=if($mountain){'qa/mountain/per-pot-forward.test.sql'}else{'qa/terrace-shops/fruit-fulfillment-forward.test.sql'}
$testPath=Join-Path $repo $testRel
function Convert-GeneratedLocalGuard($text) {
 if(!$text.Contains($stem+'_pg16') -or !$text.Contains('160000 AND 169999')) {
  throw 'Expected local-only PostgreSQL 16 guard not found'
 }
 # Only isolated generated copies are retargeted. Source and live preflight stay unchanged.
 $text.Replace($stem+'_pg16',$db).Replace('160000 AND 169999','170000 AND 179999').
  Replace('ISOLATED_PG16_ONLY','ISOLATED_PG17_ONLY')
}
$test=Convert-GeneratedLocalGuard ([IO.File]::ReadAllText($testPath))
$test=[regex]::Replace($test,'(?m)^\\ir ([^\r\n]+)',{
 param($match)
 $included=[IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $testPath) $match.Groups[1].Value.Trim()))
 if(!$included.StartsWith($repo+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){
  throw 'Unexpected fixture include outside the repository'
 }
 '\i /src/'+([IO.Path]::GetRelativePath($repo,$included)).Replace([char]92,[char]47)
})
[IO.File]::WriteAllText((Join-Path $root 'proof.sql'),$test,$encoding)
$vars=@()
if($mountain){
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
 "FARM_RELEASE_PG17_NETWORK_NONE_PASS $Mode"
} finally {
 if($id -match '^[0-9a-f]{64}$'){docker stop $id | Out-Null}
}