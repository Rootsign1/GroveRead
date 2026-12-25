param(
  [int]$Port = 8766,
  [switch]$NoBrowser
)

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = (Resolve-Path (Join-Path $ScriptDir "..\..")).Path
$RootWithSep = $Root.TrimEnd('\') + '\'

$Listener = $null
$LocalPrefix = "http://localhost:$Port/"

try {
  $Listener = New-Object System.Net.HttpListener -ErrorAction Stop
  $Listener.Prefixes.Add($LocalPrefix)
  $Listener.Start()
} catch {
  if ($Listener) {
    try { $Listener.Close() } catch {}
    $Listener = $null
  }
  Write-Host "端口 $Port 已被占用或启动失败，尝试使用备用端口 8789..." -ForegroundColor Yellow
  $Port = 8789
  $LocalPrefix = "http://localhost:$Port/"
  $Listener = New-Object System.Net.HttpListener -ErrorAction Stop
  $Listener.Prefixes.Add($LocalPrefix)
  $Listener.Start()
}

$MimeTypes = @{
  ".html"        = "text/html; charset=utf-8"
  ".css"         = "text/css; charset=utf-8"
  ".js"          = "application/javascript; charset=utf-8"
  ".json"        = "application/json; charset=utf-8"
  ".svg"         = "image/svg+xml"
  ".png"         = "image/png"
  ".ico"         = "image/x-icon"
  ".webmanifest" = "application/manifest+json; charset=utf-8"
  ".epub"        = "application/epub+zip"
  ".txt"         = "text/plain; charset=utf-8"
  ".md"          = "text/markdown; charset=utf-8"
}

Write-Host ""
Write-Host "==============================================" -ForegroundColor Green
Write-Host "  栖页 (GroveRead) 本地阅读服务已启动！" -ForegroundColor Green
Write-Host "  访问地址: $LocalPrefix" -ForegroundColor Cyan
Write-Host "  书籍与笔记 100% 存储在浏览器本地，按 Ctrl+C 停止" -ForegroundColor Gray
Write-Host "==============================================" -ForegroundColor Green
Write-Host ""

if (-not $NoBrowser) {
  Start-Process $LocalPrefix
}

try {
  while ($Listener.IsListening) {
    $Context = $Listener.GetContext()
    $Request = $Context.Request
    $Response = $Context.Response

    try {
      $RawPath = $Request.Url.AbsolutePath
      if ([string]::IsNullOrWhiteSpace($RawPath) -or $RawPath -eq "/") {
        $RelPath = "index.html"
      } else {
        $RelPath = [System.Uri]::UnescapeDataString($RawPath).TrimStart('/') -replace '/', '\'
      }

      if ([string]::IsNullOrWhiteSpace($RelPath)) {
        $RelPath = "index.html"
      }

      # Guard against drive-rooted paths or path traversal outside $Root
      if ([System.IO.Path]::IsPathRooted($RelPath)) {
        $Response.StatusCode = 403
        $Forbidden = [System.Text.Encoding]::UTF8.GetBytes("Forbidden")
        $Response.ContentType = "text/plain; charset=utf-8"
        $Response.ContentLength64 = $Forbidden.Length
        $Response.OutputStream.Write($Forbidden, 0, $Forbidden.Length)
        $Response.Close()
        continue
      }

      $FullPath = [System.IO.Path]::GetFullPath((Join-Path $Root $RelPath))

      if (-not $FullPath.StartsWith($RootWithSep, [System.StringComparison]::OrdinalIgnoreCase)) {
        $Response.StatusCode = 403
        $Forbidden = [System.Text.Encoding]::UTF8.GetBytes("Forbidden")
        $Response.ContentType = "text/plain; charset=utf-8"
        $Response.ContentLength64 = $Forbidden.Length
        $Response.OutputStream.Write($Forbidden, 0, $Forbidden.Length)
        $Response.Close()
        continue
      }

      if (Test-Path $FullPath -PathType Leaf) {
        $Ext = [System.IO.Path]::GetExtension($FullPath).ToLowerInvariant()
        $ContentType = if ($MimeTypes.ContainsKey($Ext)) { $MimeTypes[$Ext] } else { "application/octet-stream" }
        $Bytes = [System.IO.File]::ReadAllBytes($FullPath)
        $Response.StatusCode = 200
        $Response.ContentType = $ContentType
        $Response.ContentLength64 = $Bytes.Length
        $Response.Headers.Add("Cache-Control", "no-cache")
        if ($Request.HttpMethod -ne "HEAD") {
          $Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
        }
      } else {
        $Response.StatusCode = 404
        $NotFound = [System.Text.Encoding]::UTF8.GetBytes("Not Found")
        $Response.ContentType = "text/plain; charset=utf-8"
        $Response.ContentLength64 = $NotFound.Length
        if ($Request.HttpMethod -ne "HEAD") {
          $Response.OutputStream.Write($NotFound, 0, $NotFound.Length)
        }
      }
      $Response.Close()
    } catch {
      try { $Response.Abort() } catch {}
    }
  }
} finally {
  if ($Listener) {
    try { $Listener.Stop() } catch {}
    try { $Listener.Close() } catch {}
  }
}
