# Rebuilds supabase/deploy-all.sql (all migrations + production-setup.sql) for the Supabase SQL Editor.
$enc = New-Object Text.UTF8Encoding $false
$root = Split-Path $PSScriptRoot -Parent
$parts = @("-- Волгарь-авто: whole database for a NEW Supabase project. Generated from supabase/migrations + production-setup.sql.`n-- Paste into Supabase → SQL Editor → Run, AFTER creating the owner user in Authentication → Users.`n-- Regenerate: scripts/build-sql-bundle.ps1. Do not run it twice on the same project.`n")
foreach ($f in Get-ChildItem "$root/supabase/migrations/*.sql" | Sort-Object Name) { $parts += "`n-- >>> $($f.Name)`n" + [IO.File]::ReadAllText($f.FullName) }
$parts += "`n-- >>> production-setup.sql`n" + [IO.File]::ReadAllText("$root/supabase/production-setup.sql")
[IO.File]::WriteAllText("$root/supabase/deploy-all.sql", ($parts -join ''), $enc)
Write-Host "supabase/deploy-all.sql written"