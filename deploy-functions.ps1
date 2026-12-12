$ErrorActionPreference = "Stop"
$ProjectRef = "uopxdpixukihvuwponby"
$Functions = @("create-judge", "manage-judge", "create-team-leader", "manage-team-leader")

$Supabase = Get-Command supabase -ErrorAction SilentlyContinue
if (-not $Supabase) {
    $SupabaseCmd = Get-Command supabase.cmd -ErrorAction SilentlyContinue
    if (-not $SupabaseCmd) {
        throw "Supabase CLI was not found. Install Supabase CLI, open PowerShell in this folder, then run this script again."
    }
    $Command = "supabase.cmd"
} else {
    $Command = "supabase"
}

foreach ($Function in $Functions) {
    Write-Host "Deploying $Function ..." -ForegroundColor Cyan
    & $Command functions deploy $Function --project-ref $ProjectRef
    if ($LASTEXITCODE -ne 0) {
        throw "Deployment failed for $Function. Fix the error before continuing."
    }
}
Write-Host "All four Edge Functions deployed." -ForegroundColor Green
Write-Host "After hosting, set APP_ALLOWED_ORIGINS to the exact deployed website origin." -ForegroundColor Yellow
