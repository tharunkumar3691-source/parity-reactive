# Testnet autopilot: wait for funding -> deploy all stages -> latency probes -> fill docs/SUBMISSION.md.
# Usage (repo root): npm run autopilot          # or: .\scripts\autopilot.ps1 -Probes 5 -FundHours 24
param([int]$Probes = 5, [int]$FundHours = 24, [switch]$SkipFunding, [switch]$SkipDeploy)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$env:PATH = "$env:USERPROFILE\.foundry\bin;$env:PATH"
function Say([string]$s) { Write-Host "`n[$((Get-Date).ToString('HH:mm:ss'))] $s" -ForegroundColor Cyan }

if (-not (Test-Path .env)) { throw "Missing .env. Run: npm run new-wallet" }

if (-not $SkipFunding) {
    Say "Waiting for funds (preflight + funding watcher)"
    node scripts/autopilot/fund.mjs --hours $FundHours
    if ($LASTEXITCODE -ne 0) { throw "Funding did not complete." }
}

if (-not $SkipDeploy) {
    $from = 1
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        Say "Deploying from stage $from (attempt $attempt)"
        try { & "$root\scripts\deploy.ps1" -From $from; break }
        catch {
            Write-Host $_ -ForegroundColor Yellow
            if ("$_" -match 'Stage (\d+) failed') { $from = [int]$Matches[1] } else { throw }
            if ($attempt -eq 3) { throw "Deploy kept failing at stage $from." }
            Start-Sleep -Seconds 20
        }
    }
    Say "Letting Reactive pick up the two sync PriceUpdates"
    Start-Sleep -Seconds 45
}

# Alternate venue and direction so both chains trigger loops and both legs trade both ways.
$plan = @(
    @("A", "eth", "5"), @("B", "usd", "20000"), @("A", "usd", "15000"), @("B", "eth", "5"), @("A", "eth", "5"),
    @("B", "usd", "15000"), @("A", "usd", "15000"), @("B", "eth", "5")
)
for ($i = 0; $i -lt $Probes; $i++) {
    $p = $plan[$i % $plan.Count]
    Say "Probe $($i + 1)/$($Probes): sell $($p[2]) $($p[1]) on venue $($p[0])"
    node scripts/probe.mjs --venue $p[0] --sell $p[1] --amount $p[2] --timeout 300
    $code = $LASTEXITCODE
    # A loop that didn't close cleanly may leave a cooldown (60 s) or an in-flight epoch (timeout 180 s).
    if ($code -ne 0) { Say "Probe exit $code; backing off"; Start-Sleep -Seconds 190 } else { Start-Sleep -Seconds 15 }
}

Say "Status"
node scripts/status.mjs
Say "Writing docs/SUBMISSION.md"
node scripts/fill-submission.mjs
Say "Autopilot finished"
