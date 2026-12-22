param(
 [Parameter(Mandatory=$true)][ValidateSet('preflight','recover')][string]$Mode,
 [Parameter(Mandatory=$true)][string]$Manifest,
 [string]$Operations
)
$ErrorActionPreference='Stop'
# Do not dot-source. The inherited caller environment is not modified.
$child=$null
$bytes=$null
try {
 $plan=(Get-Content -LiteralPath $Manifest -Raw | ConvertFrom-Json)
 $remaining=[long]$plan.expiresAtMs - [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
 if($remaining -le 0 -or $remaining -gt 1800000 -or ($Mode -eq 'recover' -and !(Test-Path -LiteralPath $Operations -PathType Leaf))){throw 'window'}
 $node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
 $runner=Join-Path $PSScriptRoot 'neon-hosted-exact-end.mjs'
 & $node $runner 'validate-plan' $Manifest
 if($LASTEXITCODE -ne 0){throw 'manifest'}
 $vault=Join-Path ([Environment]::GetFolderPath('UserProfile')) 'friend-exact-qa-window-prep-20261222'
 $trust=Join-Path $vault 'windows-server-trust.pem'
 $credentialEnvelope=Join-Path $vault 'recovery-roles.dpapi'
 if(!(Test-Path -LiteralPath $trust -PathType Leaf) -or !(Test-Path -LiteralPath $credentialEnvelope -PathType Leaf)){throw 'local-profile'}
 Add-Type -AssemblyName System.Security.Cryptography.ProtectedData
 $bytes=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($credentialEnvelope),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
 $settings=[Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json
 if($settings.project -cne 'sweet-rain-50764830' -or $settings.branch -cne 'br-red-pond-bidf0s14' -or
    $settings.host -cne 'ep-round-mouse-bihg7t2g.c-5.ap-southeast-1.aws.neon.tech'){throw 'profile'}
 $child=[Diagnostics.ProcessStartInfo]::new()
 $child.FileName=$node
 $child.UseShellExecute=$false
 $child.CreateNoWindow=$true
 $child.ArgumentList.Add($runner)
 $child.ArgumentList.Add($Mode)
 $child.ArgumentList.Add((Resolve-Path -LiteralPath $Manifest).Path)
 if($Mode -eq 'recover'){$child.ArgumentList.Add((Resolve-Path -LiteralPath $Operations).Path)}
 $child.Environment['QA_FRIEND_TRUST_PEM_PATH']=$trust
 foreach($side in @('core','farm')){
  $role="farm_v2_friend_release_${side}_operator"
  $value=$settings.roles.PSObject.Properties[$role].Value
  if([string]::IsNullOrEmpty($value)){throw 'missing operator'}
  $escaped=[Uri]::EscapeDataString($value)
  $key="QA_FRIEND_$($side.ToUpperInvariant())_OPERATOR_DSN"
  $child.Environment[$key]="postgresql://${role}:${escaped}@$($settings.host)/${side}_friend_trade_qa?sslmode=verify-full"
 }
 $value=$null;$escaped=$null;$settings=$null
 $process=[Diagnostics.Process]::Start($child)
 $null=$child.Environment.Remove('QA_FRIEND_CORE_OPERATOR_DSN')
 $null=$child.Environment.Remove('QA_FRIEND_FARM_OPERATOR_DSN')
 $process.WaitForExit()
 exit $process.ExitCode
}catch{
 [Console]::Error.WriteLine('HOSTED_FRIEND_QA_DPAPI_LAUNCH_REFUSED')
 exit 1
}finally{
 if($null -ne $bytes){[Array]::Clear($bytes,0,$bytes.Length)}
 if($null -ne $child){
  $null=$child.Environment.Remove('QA_FRIEND_CORE_OPERATOR_DSN')
  $null=$child.Environment.Remove('QA_FRIEND_FARM_OPERATOR_DSN')
 }
}
