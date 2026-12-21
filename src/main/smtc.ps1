# Streams Windows "now playing" (System Media Transport Controls) as JSON lines.
# Works with any app that shows up in the Windows media flyout: Spotify, browsers, Apple Music, etc.
# Needs Windows PowerShell 5.1 (WinRT projection), not PowerShell 7.
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($op, [Type]$type) {
  $task = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
  $null = $task.Wait(4000)
  $task.Result
}
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
if (-not $mgr) { Write-Output '{"error":"unavailable"}'; exit 1 }

$lastKey = ''
$lastThumb = ''
while ($true) {
  $s = $mgr.GetCurrentSession()
  if (-not $s) {
    Write-Output '{"none":true}'
  } else {
    $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    $tl = $s.GetTimelineProperties()
    $pb = $s.GetPlaybackInfo()
    $key = "$($s.SourceAppUserModelId)|$($p.Title)|$($p.Artist)"
    if ($key -ne $lastKey) {
      $lastKey = $key
      $lastThumb = ''
      if ($p.Thumbnail) {
        $stream = Await ($p.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
        if ($stream -and $stream.Size -gt 0 -and $stream.Size -lt 4000000) {
          $size = [uint32]$stream.Size
          $reader = [Windows.Storage.Streams.DataReader]::new($stream.GetInputStreamAt(0))
          $null = Await ($reader.LoadAsync($size)) ([uint32])
          $bytes = New-Object byte[] $size
          $reader.ReadBytes($bytes)
          $lastThumb = 'data:' + $stream.ContentType + ';base64,' + [Convert]::ToBase64String($bytes)
          $reader.Dispose()
        }
      }
      $thumb = $lastThumb
    } else {
      $thumb = $null
    }
    $o = [ordered]@{
      app      = $s.SourceAppUserModelId
      title    = $p.Title
      artist   = $p.Artist
      album    = $p.AlbumTitle
      status   = [string]$pb.PlaybackStatus
      position = $tl.Position.TotalSeconds
      duration = $tl.EndTime.TotalSeconds
      updated  = $tl.LastUpdatedTime.ToUnixTimeMilliseconds()
      key      = $key
    }
    if ($thumb -ne $null) { $o.thumb = $thumb }
    Write-Output ($o | ConvertTo-Json -Compress)
  }
  Start-Sleep -Milliseconds 800
}
