Push-Location $PSScriptRoot
try {
    $envFile = Join-Path $PSScriptRoot ".env"
    if (-not (Test-Path $envFile)) {
        throw "未找到 server/.env。请先复制 .env.example 为 .env 并填写数据库密码。"
    }
    Get-Content $envFile | ForEach-Object {
        $line = $_.Trim()
        if (-not $line -or $line.StartsWith("#")) { return }
        $key, $value = $line -split "=", 2
        Set-Item -Path "Env:$($key.Trim())" -Value $value.Trim()
    }
    go run ./cmd/server
} finally {
    Pop-Location
}
