# Deploys Parity end to end: venues -> reactive -> executors -> wiring -> price sync.
# Usage (from the repo root):  .\scripts\deploy.ps1            # all stages
#                              .\scripts\deploy.ps1 -From 3     # resume at stage 3
param(
    [int]$From = 1,
    [string]$ExtraLasnaFlags = "",
    [string]$EnvFile = ".env"
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not (Test-Path $EnvFile)) { throw "Missing $EnvFile (copy .env.example and fill it in)." }
Get-Content $EnvFile | ForEach-Object {
    if ($_ -match '^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$' -and -not $_.TrimStart().StartsWith('#')) {
        Set-Item -Path "env:$($Matches[1])" -Value $Matches[2]
    }
}
foreach ($v in "PRIVATE_KEY", "BASE_SEPOLIA_RPC", "UNICHAIN_SEPOLIA_RPC", "LASNA_RPC") {
    if (-not (Get-Item "env:$v" -ErrorAction SilentlyContinue)) { throw "$v is not set in .env" }
}
$env:PATH = "$env:USERPROFILE\.foundry\bin;$env:PATH"
$depDir = if ($env:DEPLOYMENTS_DIR) { $env:DEPLOYMENTS_DIR } else { "deployments" }
New-Item -ItemType Directory -Force $depDir | Out-Null

function Invoke-Stage([int]$n, [string]$label, [string]$script, [string]$rpc, [string]$extra = "") {
    if ($n -lt $From) { return }
    Write-Host "`n=== [$n] $label ===" -ForegroundColor Cyan
    $fargs = @("script", $script, "--rpc-url", $rpc, "--broadcast", "--slow")
    if ($extra) { $fargs += $extra.Split(" ", [System.StringSplitOptions]::RemoveEmptyEntries) }
    & forge @fargs
    if ($LASTEXITCODE -ne 0) { throw "Stage $n failed. Fix the issue and re-run with -From $n" }
}

Invoke-Stage 1 "Venue on Base Sepolia"        "script/DeployVenue.s.sol"    $env:BASE_SEPOLIA_RPC
Invoke-Stage 2 "Venue on Unichain Sepolia"    "script/DeployVenue.s.sol"    $env:UNICHAIN_SEPOLIA_RPC
Invoke-Stage 3 "Reactive contract on Lasna"   "script/DeployReactive.s.sol" $env:LASNA_RPC $ExtraLasnaFlags
Invoke-Stage 4 "Executor on Base Sepolia"     "script/DeployExecutor.s.sol" $env:BASE_SEPOLIA_RPC
Invoke-Stage 5 "Executor on Unichain Sepolia" "script/DeployExecutor.s.sol" $env:UNICHAIN_SEPOLIA_RPC
Invoke-Stage 6 "Wire executors on Lasna"      "script/WireExecutors.s.sol"  $env:LASNA_RPC $ExtraLasnaFlags
# The reactive contract only sees events emitted after it subscribed; re-publish both starting prices.
Invoke-Stage 7 "Sync pool on Base Sepolia"    "script/SyncPools.s.sol"      $env:BASE_SEPOLIA_RPC
Invoke-Stage 8 "Sync pool on Unichain Sepolia" "script/SyncPools.s.sol"     $env:UNICHAIN_SEPOLIA_RPC

Write-Host "`nDone. Addresses are in .\$depDir\. Next: npm run probe" -ForegroundColor Green
Get-ChildItem "$depDir\*-*.json" -Exclude latency-runs.json | ForEach-Object { Write-Host "  $($_.Name): $(Get-Content $_ -Raw)" }
