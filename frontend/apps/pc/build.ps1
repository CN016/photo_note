# 从当前源码重新构建，确保官网读取的 EXE 与校验文件对应同一次编译。
param([switch]$UseBuilt)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    if (-not $UseBuilt) {
        cargo test --locked --release --features custom-protocol
        if ($LASTEXITCODE) { throw 'Windows 原生测试失败' }
        cargo tauri build --ci --bundles nsis
        if ($LASTEXITCODE) { throw 'NSIS 构建失败' }
    }
    $version = (Get-Content -LiteralPath 'tauri.conf.json' -Raw -Encoding utf8 | ConvertFrom-Json).version
    $installer = "target/release/bundle/nsis/LightNote_" + $version + "_x64-setup.exe"
    $name = "lightnote-$version-windows-x64-unsigned.exe"
    if ((Get-AuthenticodeSignature -LiteralPath $installer).Status -ne 'NotSigned') {
        throw '该脚本仅用于未签名测试版'
    }
    [void](New-Item -ItemType Directory -Path artifacts -Force)
    Copy-Item -LiteralPath $installer -Destination "artifacts/$name"
    $sha = (Get-FileHash -LiteralPath "artifacts/$name" -Algorithm SHA256).Hash.ToLowerInvariant()
    Set-Content -LiteralPath "artifacts/$name.sha256" -Encoding ascii -Value "$sha  $name"
    Write-Output "$sha  $name"
} finally {
    Pop-Location
}
