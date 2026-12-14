# Loads Волгарь-авто data (2GIS card, photos, owner settings) into the
# production Supabase project, signed in as the studio owner.
# Run it yourself; the password is typed into a hidden prompt and is not stored.
#
#   .\scripts\publish-data.ps1 -SupabaseUrl https://<ref>.supabase.co -AnonKey <anon/publishable key>
param(
  [Parameter(Mandatory = $true)][string]$SupabaseUrl,
  [Parameter(Mandatory = $true)][string]$AnonKey,
  [string]$Slug = 'volgar-avto',
  [string]$OwnerEmail = 'v25463681@gmail.com'
)
$ErrorActionPreference = 'Stop'
$env:Path = "$env:USERPROFILE\.tools\node-v26.15.0-win-x64;$env:Path"
$secure = Read-Host "Пароль владельца ($OwnerEmail)" -AsSecureString
$plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
try {
  $env:VITE_SUPABASE_URL = $SupabaseUrl
  $env:VITE_SUPABASE_ANON_KEY = $AnonKey
  $env:VITE_STUDIO_SLUG = $Slug
  $env:VITE_STORAGE_BUCKET = 'gallery'
  $env:OWNER_EMAIL = $OwnerEmail
  $env:OWNER_PASSWORD = $plain
  node scripts/import-2gis.mjs data/volgar-avto.2gis.json
  if ($LASTEXITCODE -ne 0) { throw 'import-2gis failed' }
  node scripts/apply-owner-settings.mjs data/volgar-avto.owner.json
  if ($LASTEXITCODE -ne 0) { throw 'apply-owner-settings failed' }
  Write-Host 'Готово: данные Волгарь-авто загружены.'
} finally {
  Remove-Item Env:OWNER_PASSWORD -ErrorAction SilentlyContinue
  $plain = $null
}
