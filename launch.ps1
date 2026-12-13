# Launch The Fortress. Creates the virtual environment on first run.
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot
$py = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $py)) {
    Write-Host "First run: creating virtual environment..." -ForegroundColor Cyan
    python -m venv .venv
    & $py -m pip install --disable-pip-version-check -r requirements.txt
}
& $py -m backend --open @args
