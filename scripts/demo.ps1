# ORBIT demo launcher for Windows.
#
#   powershell -ExecutionPolicy Bypass -File scripts\demo.ps1               # start everything
#   powershell -ExecutionPolicy Bypass -File scripts\demo.ps1 -Reset        # also start from a clean sandbox
#   powershell -ExecutionPolicy Bypass -File scripts\demo.ps1 -PrepareAi    # also create one real AI decision (~3 min)
#
# Starts the local AI server (Ollama) if needed, the API on :8000 and the console on :3000 in their own
# windows, waits until they are healthy, warms up the AI model, and opens the browser.
# Close the two server windows to stop ORBIT.

param([switch]$Reset, [switch]$PrepareAi)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$api = "http://localhost:8000"
$headers = @{ "X-Orbit-Actor" = "user:demo" }

function Write-Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Test-Url($url) {
  try { (Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch { $false }
}
function Wait-Url($url, $name, $seconds = 120) {
  $t = 0
  while (-not (Test-Url $url)) {
    if ($t -ge $seconds) { throw "$name did not start within $seconds s. Check its window for errors." }
    Start-Sleep -Seconds 2; $t += 2
  }
  Write-Host "    $name is up" -ForegroundColor Green
}

# 1. Local AI server -----------------------------------------------------------------------------
Write-Step "AI model server (Ollama)"
if (Test-Url "http://localhost:11434/api/tags") {
  Write-Host "    already running" -ForegroundColor Green
} else {
  $ollama = (Get-Command ollama -ErrorAction SilentlyContinue).Source
  if (-not $ollama) { $ollama = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe" }
  if (Test-Path $ollama) {
    Start-Process $ollama -ArgumentList "serve" -WindowStyle Hidden
    Wait-Url "http://localhost:11434/api/tags" "Ollama" 30
  } else {
    Write-Host "    Ollama is not installed: the rules will answer every diagnosis (the demo still works)." -ForegroundColor Yellow
  }
}

# 2. API and console ------------------------------------------------------------------------------
Write-Step "ORBIT API (port 8000)"
if (Test-Url "$api/api/health") {
  Write-Host "    already running" -ForegroundColor Green
} else {
  $cmd = "Set-Location '$root\apps\api'; `$host.UI.RawUI.WindowTitle = 'ORBIT API'; uv run python -m orbit.cli ensure; uv run uvicorn orbit.main:app --port 8000 --timeout-graceful-shutdown 5"
  Start-Process powershell -ArgumentList "-NoExit", "-Command", $cmd -WindowStyle Minimized
  Wait-Url "$api/api/health" "API" 180
}

Write-Step "ORBIT console (port 3000)"
if (Test-Url "http://localhost:3000") {
  Write-Host "    already running" -ForegroundColor Green
} else {
  $cmd = "Set-Location '$root\apps\web'; `$host.UI.RawUI.WindowTitle = 'ORBIT console'; pnpm dev"
  Start-Process powershell -ArgumentList "-NoExit", "-Command", $cmd -WindowStyle Minimized
  Wait-Url "http://localhost:3000" "Console" 180
}

# 3. Optional clean start -------------------------------------------------------------------------
if ($Reset) {
  Write-Step "Resetting the sandbox to the verified baseline (~15 s)"
  Invoke-RestMethod "$api/api/demo/reset" -Method Post -Headers $headers -TimeoutSec 300 | Out-Null
  Write-Host "    clean sandbox ready" -ForegroundColor Green
}

# 4. Warm up the AI model so the first real call doesn't also pay the load time --------------------
$health = Invoke-RestMethod "$api/api/health"
if ($health.llm.available) {
  Write-Step "Warming up $($health.llm.model) (loads it into memory for 30 minutes)"
  $body = @{ model = $health.llm.model; prompt = "ok"; stream = $false; keep_alive = "30m"; options = @{ num_predict = 1 } } | ConvertTo-Json
  Invoke-RestMethod "http://localhost:11434/api/generate" -Method Post -Body $body -ContentType "application/json" -TimeoutSec 300 | Out-Null
  Write-Host "    model loaded" -ForegroundColor Green
}

# 5. Optional: one real AI decision for the Governance page -----------------------------------------
if ($PrepareAi) {
  if (-not $health.llm.available) { throw "-PrepareAi needs the AI model, but the API reports: $($health.llm.detail)" }
  Write-Step "Creating a 'broken references' problem (rules are unsure about these, so AI is allowed)"
  $sim = Invoke-RestMethod "$api/api/simulations" -Method Post -Headers $headers -ContentType "application/json" -Body '{"scenario":"broken_foreign_keys","intensity":"medium"}'
  do { Start-Sleep -Seconds 2; $s = Invoke-RestMethod "$api/api/simulations/$($sim.id)" } while ($s.simulation.status -in @("PENDING", "RUNNING"))
  $inc = $s.incidents | Select-Object -First 1
  if (-not $inc) { throw "The simulation did not open an incident." }
  Write-Step "Investigating $($inc.id) with the local model (about 3 minutes on this CPU, please wait)"
  $r = Invoke-RestMethod "$api/api/incidents/$($inc.id)/investigate" -Method Post -Headers $headers -ContentType "application/json" -Body '{}' -TimeoutSec 600
  if ($r.investigation.engine -eq "llm") {
    Write-Host "    $($inc.id) answered by $($r.investigation.model), grounded: $($r.investigation.grounding.valid)" -ForegroundColor Green
    Write-Host "    In AI Governance, this is the row that says 'AI model'. Use 'Try it' on $($inc.id) to show the instant cache replay." -ForegroundColor Green
  } else {
    Write-Host "    The rules answered instead: $($r.investigation.fallback_reason)" -ForegroundColor Yellow
  }
}

# 6. Status and browser -----------------------------------------------------------------------------
$health = Invoke-RestMethod "$api/api/health"
Write-Step "Ready"
Write-Host ("    Console:   http://localhost:3000")
Write-Host ("    API docs:  http://localhost:8000/docs")
Write-Host ("    Database:  " + $health.database + "   Baseline: " + $health.baseline)
if ($health.llm.available) { Write-Host ("    AI model:  " + $health.llm.model + " (local)") -ForegroundColor Green }
else { Write-Host ("    AI model:  off (" + $health.llm.detail + "), rules answer everything") -ForegroundColor Yellow }
Start-Process "http://localhost:3000"
