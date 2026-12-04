# Generates the narration clips (voice\NN.wav) from narration.json with the Windows "Microsoft Ravi" en-IN male voice.
# Each clip is sped up just enough to fit its time window. Usage: powershell -ExecutionPolicy Bypass -File voice.ps1
param([string]$VoiceName = 'Ravi', [double]$BaseRate = 1.0)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }

$synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.DisplayName -like "*$VoiceName*" } | Select-Object -First 1
if (-not $voice) { throw "Voice '$VoiceName' not installed" }
$synth.Voice = $voice
Write-Host "Voice: $($voice.DisplayName) ($($voice.Language), $($voice.Gender))"

function Speak([string]$text, [double]$rate, [string]$path) {
  $synth.Options.SpeakingRate = $rate
  $stream = Await ($synth.SynthesizeTextToStreamAsync($text)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
  $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
  $size = [uint32]$stream.Size
  Await ($reader.LoadAsync($size)) ([uint32]) | Out-Null
  $bytes = New-Object byte[] $size; $reader.ReadBytes($bytes); $reader.Dispose(); $stream.Dispose()
  [IO.File]::WriteAllBytes($path, $bytes)
  # duration from the WAV header: data bytes / byte rate
  $byteRate = [BitConverter]::ToInt32($bytes, 28)
  return ($bytes.Length - 44) / $byteRate
}

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$lines = Get-Content (Join-Path $here 'narration.json') -Raw | ConvertFrom-Json
New-Item -ItemType Directory -Force (Join-Path $here 'voice') | Out-Null
$i = 0
foreach ($l in $lines) {
  $path = Join-Path $here ('voice\{0:D2}.wav' -f $i)
  $window = $l.end - $l.start - 0.3
  $rate = $BaseRate
  $dur = Speak $l.text $rate $path
  if ($dur -gt $window) { $rate = [Math]::Min(1.6, $BaseRate * $dur / $window * 1.02); $dur = Speak $l.text $rate $path }
  '{0:D2}  {1,6:N2}s / window {2,5:N1}s  rate {3:N2}  {4}' -f $i, $dur, $window, $rate, $l.text.Substring(0, [Math]::Min(50, $l.text.Length))
  $i++
}
