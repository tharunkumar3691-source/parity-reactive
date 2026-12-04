# LOCAL ONLY: full end-to-end rehearsal on three anvil chains (no testnet funds needed).
#   anvil :8545 = Base Sepolia id 84532, :8546 = Unichain Sepolia id 1301, :8547 = Lasna id 5318007
# Etches the Omni mocks (system contract, callback proxies) at their real addresses, runs the real deploy
# script, starts the local relay, runs the latency probe, then shuts everything down (unless -KeepRunning).
param([switch]$KeepRunning, [int]$RelayDelayMs = 0)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root
$env:PATH = "$env:USERPROFILE\.foundry\bin;$env:PATH"
$logs = Join-Path $root "deployments-local\logs"
New-Item -ItemType Directory -Force $logs | Out-Null
# Fresh chains every run, so probe runs recorded against earlier chains no longer apply.
Remove-Item (Join-Path $root "deployments-local\latency-runs.json") -ErrorAction SilentlyContinue

$procs = @()
foreach ($c in @(@{port = 8545; id = 84532 }, @{port = 8546; id = 1301 }, @{port = 8547; id = 5318007 })) {
    # Automine (instant inclusion): local timings then measure the relay, not artificial block waits.
    $procs += Start-Process anvil -ArgumentList "--port $($c.port) --chain-id $($c.id)" -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput "$logs\anvil-$($c.id).log" -RedirectStandardError "$logs\anvil-$($c.id).err"
}
$procs | ForEach-Object { $_.Id } | Set-Content "$logs\pids.txt"

try {
    foreach ($port in 8545, 8546, 8547) {
        for ($i = 0; $i -lt 50; $i++) { try { cast chain-id --rpc-url "http://127.0.0.1:$port" *> $null; if ($LASTEXITCODE -eq 0) { break } } catch {}; Start-Sleep -Milliseconds 200 }
    }
    Write-Host "anvils up" -ForegroundColor Cyan

    forge build --quiet | Out-Null
    $sys = "$(forge inspect MockSystemContract deployedBytecode)".Trim()
    $proxy = "$(forge inspect MockCallbackProxy deployedBytecode)".Trim()
    if (-not $sys.StartsWith("0x") -or -not $proxy.StartsWith("0x")) { throw "forge inspect failed" }
    cast rpc anvil_setCode 0x8888888888888888888888888888888888888888 $sys --rpc-url http://127.0.0.1:8547 | Out-Null
    cast rpc anvil_setCode 0x476F44b11F5C942c58f4c8E3d0300E5710743585 $proxy --rpc-url http://127.0.0.1:8545 | Out-Null
    cast rpc anvil_setCode 0x775c9B990ADe401060B78D0e98684eEf8d2466C1 $proxy --rpc-url http://127.0.0.1:8546 | Out-Null
    Write-Host "mocks etched" -ForegroundColor Cyan

    # anvil's well-known default key #0 (public, local only)
    @(
        "PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
        "BASE_SEPOLIA_RPC=http://127.0.0.1:8545",
        "UNICHAIN_SEPOLIA_RPC=http://127.0.0.1:8546",
        "LASNA_RPC=http://127.0.0.1:8547"
    ) | Set-Content ".env.local"
    $env:DEPLOYMENTS_DIR = "deployments-local"

    # Start the relay before deploying so it sees every event from then on, like the real network.
    $env:RELAY_DELAY_MS = "$RelayDelayMs"
    $relay = Start-Process node -ArgumentList "scripts/local/relay.mjs" -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput "$logs\relay.log" -RedirectStandardError "$logs\relay.err"
    $procs += $relay
    $procs | ForEach-Object { $_.Id } | Set-Content "$logs\pids.txt"
    for ($i = 0; $i -lt 50 -and -not (Select-String -Path "$logs\relay.log" -Pattern "relay up" -Quiet); $i++) { Start-Sleep -Milliseconds 200 }

    & "$root\scripts\deploy.ps1" -EnvFile ".env.local"
    Start-Sleep -Seconds 2 # let the relay deliver the sync PriceUpdates

    $env:ENV_FILE = ".env.local"
    node scripts/probe.mjs --venue A --sell eth --amount 5 --timeout 90
    if ($LASTEXITCODE -ne 0) { throw "probe A failed" }
    node scripts/probe.mjs --venue B --sell usd --amount 20000 --timeout 90
    if ($LASTEXITCODE -ne 0) { throw "probe B failed" }
    node scripts/status.mjs

    if ($KeepRunning) {
        # Child processes die with this script, so hold it open until Ctrl+C or the stop file appears.
        $stopFile = "$logs\stop"
        Remove-Item $stopFile -ErrorAction SilentlyContinue
        Write-Host "`nChains and relay are running. Dashboard: `$env:ENV_FILE='.env.local'; `$env:DEPLOYMENTS_DIR='deployments-local'; npm run dashboard" -ForegroundColor Green
        Write-Host "Press Ctrl+C, or create $stopFile, to shut everything down."
        while (-not (Test-Path $stopFile)) { Start-Sleep -Seconds 1 }
        Remove-Item $stopFile -ErrorAction SilentlyContinue
    }
}
finally {
    $procs | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
    Write-Host "stopped local chains and relay" -ForegroundColor Cyan
}
