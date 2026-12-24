// Small Win32 bridge for roaming and mischief: foreground window info, nudging a window,
// moving the cursor, Ctrl+Tab. One long-lived PowerShell process, one JSON line per command.
// Coordinates here are physical pixels; main.js converts to/from Electron DIPs.
const { spawn } = require('child_process');

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class W {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr p);
  // Visible, titled, not minimized top-level windows (for the screen-capture privacy check).
  public static System.Collections.Generic.List<IntPtr> Visible() {
    var l = new System.Collections.Generic.List<IntPtr>();
    EnumWindows((h, p) => {
      int cloaked = 0; DwmGetWindowAttribute(h, 14, out cloaked, 4); // hidden UWP / other virtual desktop
      if (IsWindowVisible(h) && !IsIconic(h) && cloaked == 0 && GetWindowTextLength(h) > 0) l.Add(h); return true;
    }, IntPtr.Zero);
    return l;
  }
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);
  [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] public static extern int DwmGetRect(IntPtr h, int attr, out RECT val, int size);
  // The visible frame, without the invisible resize borders GetWindowRect includes (attr 9 = EXTENDED_FRAME_BOUNDS).
  public static RECT Frame(IntPtr h) { RECT r; if (DwmGetRect(h, 9, out r, 16) != 0) GetWindowRect(h, out r); return r; }
}
"@
# On-device OCR (Windows.Media.Ocr) for the screen-look secret check. Loaded on first use.
$script:ocrEng = $null; $script:asTask = $null
function Ocr-Init {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $script:asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -match '^IAsyncOperation.1$' })[0]
  $script:ocrEng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if ($script:ocrEng -eq $null) { $script:ocrEng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language 'en-US')) }
}
function Ocr-Await($op, [Type]$t) { $task = $script:asTask.MakeGenericMethod($t).Invoke($null, @($op)); [void]$task.Wait(-1); $task.Result }
function Ocr-Run([string]$b64) { # JPEG/PNG bytes in base64 -> lines of words with pixel rects; nothing touches the disk
  if ($script:ocrEng -eq $null) { Ocr-Init }
  if ($script:ocrEng -eq $null) { return @{ ok = $false; error = 'no OCR language installed' } }
  $ms = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  $dw = New-Object Windows.Storage.Streams.DataWriter($ms)
  $dw.WriteBytes([Convert]::FromBase64String($b64)); [void](Ocr-Await ($dw.StoreAsync()) ([uint32])); [void]$dw.DetachStream(); $ms.Seek(0)
  $dec = Ocr-Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ms)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bmp = Ocr-Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $res = Ocr-Await ($script:ocrEng.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
  $lines = @(); foreach ($l in $res.Lines) {
    $ws = @(); foreach ($wd in $l.Words) { $r = $wd.BoundingRect; $ws += ,@($wd.Text, [int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height) }
    $lines += ,@{ w = $ws }
  }
  $bmp.Dispose(); $ms.Dispose()
  @{ ok = $true; lines = $lines }
}
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false) # titles and OCR text with any script
[Console]::Out.WriteLine('READY')
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  $a = $line.Split(' ')
  try {
    switch ($a[0]) {
      'fg' {
        $h = [W]::GetForegroundWindow(); $r = New-Object W+RECT; [void][W]::GetWindowRect($h, [ref]$r)
        $procId = [uint32]0; [void][W]::GetWindowThreadProcessId($h, [ref]$procId)
        $name = ''; try { $name = (Get-Process -Id $procId).ProcessName } catch {}
        $sb = New-Object Text.StringBuilder 256; [void][W]::GetWindowText($h, $sb, 256)
        $o = @{ ok = $true; hwnd = [int64]$h; x = $r.L; y = $r.T; w = $r.R - $r.L; h = $r.B - $r.T;
                zoomed = [W]::IsZoomed($h); minimized = [W]::IsIconic($h); proc = $name; title = $sb.ToString() }
        $fr = [W]::Frame($h); $o.frame = @{ x = $fr.L; y = $fr.T; w = $fr.R - $fr.L; h = $fr.B - $fr.T }
      }
      'win' { # one window by handle: rect, title, process
        $h = [IntPtr][int64]$a[1]
        if (-not [W]::IsWindow($h)) { $o = @{ ok = $false; error = 'gone' } } else {
          $r = New-Object W+RECT; [void][W]::GetWindowRect($h, [ref]$r)
          $procId = [uint32]0; [void][W]::GetWindowThreadProcessId($h, [ref]$procId)
          $name = ''; try { $name = (Get-Process -Id $procId).ProcessName } catch {}
          $sb = New-Object Text.StringBuilder 256; [void][W]::GetWindowText($h, $sb, 256)
          $o = @{ ok = $true; hwnd = [int64]$h; x = $r.L; y = $r.T; w = $r.R - $r.L; h = $r.B - $r.T;
                  zoomed = [W]::IsZoomed($h); minimized = [W]::IsIconic($h); proc = $name; title = $sb.ToString() }
          $fr = [W]::Frame($h); $o.frame = @{ x = $fr.L; y = $fr.T; w = $fr.R - $fr.L; h = $fr.B - $fr.T }
        }
      }
      'list' { # every visible window: title, process, rect
        $items = @(); foreach ($h in [W]::Visible()) {
          $r = New-Object W+RECT; [void][W]::GetWindowRect($h, [ref]$r)
          $procId = [uint32]0; [void][W]::GetWindowThreadProcessId($h, [ref]$procId)
          $name = ''; try { $name = (Get-Process -Id $procId).ProcessName } catch {}
          $sb = New-Object Text.StringBuilder 256; [void][W]::GetWindowText($h, $sb, 256)
          $fr = [W]::Frame($h)
          $items += @{ hwnd = [int64]$h; proc = $name; title = $sb.ToString(); x = $r.L; y = $r.T; w = $r.R - $r.L; h = $r.B - $r.T;
                       glass = (([W]::GetWindowLong($h, -20) -band 0x20) -ne 0); # clicks go through it: an overlay, nothing to see
                       zoomed = [W]::IsZoomed($h); frame = @{ x = $fr.L; y = $fr.T; w = $fr.R - $fr.L; h = $fr.B - $fr.T } }
        }
        $o = @{ ok = $true; windows = $items }
      }
      'spotify' { # its window's title, minimized or not: "Artist - Song" while it plays
        $p = Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | Select-Object -First 1
        $o = @{ ok = $true; title = [string]$p.MainWindowTitle }
      }
      'move' { [void][W]::SetWindowPos([IntPtr][int64]$a[1], [IntPtr]::Zero, [int]$a[2], [int]$a[3], 0, 0, 0x15); $o = @{ ok = $true } }
      'cursor' { [void][W]::SetCursorPos([int]$a[1], [int]$a[2]); $o = @{ ok = $true } }
      'ctrltab' {
        [W]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero); [W]::keybd_event(0x09, 0, 0, [UIntPtr]::Zero)
        [W]::keybd_event(0x09, 0, 2, [UIntPtr]::Zero); [W]::keybd_event(0x11, 0, 2, [UIntPtr]::Zero); $o = @{ ok = $true }
      }
      'ocr' { $o = Ocr-Run $a[1] }
      'ocrinit' { if ($script:ocrEng -eq $null) { Ocr-Init }; $o = @{ ok = ($script:ocrEng -ne $null) } }
      default { $o = @{ ok = $false; error = 'unknown' } }
    }
  } catch { $o = @{ ok = $false; error = $_.Exception.Message } }
  [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 6))
}
`;

let ps = null, buf = '', ready = null;
const queue = [];

function start() {
  ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  ps.stdin.write(SCRIPT.replace(/\r?\n/g, '\n') + '\n');
  let markReady;
  ready = new Promise((r) => { markReady = r; setTimeout(r, 20000); });
  ps.stdout.setEncoding('utf8'); // keeps multi-byte characters split across chunks intact
  ps.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (line === 'READY') { markReady(); continue; }
      if (!line.startsWith('{')) continue;
      const job = queue.shift();
      if (job) { clearTimeout(job.timer); try { job.resolve(JSON.parse(line)); } catch (e) { job.resolve({ ok: false, error: `bad reply (${line.length} chars): ${e.message.slice(0, 60)}` }); } }
    }
  });
  ps.on('exit', () => { ps = null; ready = null; while (queue.length) queue.shift().resolve({ ok: false, error: 'exited' }); });
}

async function cmd(line, ms = 8000) {
  if (process.platform !== 'win32') return { ok: false, error: 'windows only' };
  if (!ps) start();
  await ready; // Add-Type compiles the C# once, which takes a few seconds
  if (!ps) return { ok: false, error: 'exited' };
  return new Promise((resolve) => {
    const job = { resolve, timer: setTimeout(() => { const k = queue.indexOf(job); if (k >= 0) queue.splice(k, 1); resolve({ ok: false, error: 'timeout' }); }, ms) };
    queue.push(job);
    ps.stdin.write(line + '\n');
  });
}

module.exports = {
  warmup: () => { if (process.platform === 'win32' && !ps) start(); },
  foreground: () => cmd('fg'),
  windowInfo: (hwnd) => cmd(`win ${Math.trunc(hwnd)}`),
  visibleWindows: () => cmd('list'),
  spotifyTitle: async () => (await cmd('spotify')).title || '',
  // Image bytes (JPEG/PNG Buffer) -> { ok, lines: [{ w: [[text, x, y, w, h], ...] }] } in the image's pixels.
  ocrWarmup: () => cmd('ocrinit', 15000), // loads the OCR engine ahead of the first look (~1.5 s once)
  ocr: (buf) => cmd(`ocr ${Buffer.from(buf).toString('base64')}`, 15000),
  moveWindow: (hwnd, x, y) => cmd(`move ${Math.trunc(hwnd)} ${Math.round(x)} ${Math.round(y)}`),
  setCursor: (x, y) => cmd(`cursor ${Math.round(x)} ${Math.round(y)}`),
  ctrlTab: () => cmd('ctrltab'),
  stop: () => { try { ps?.stdin.end(); ps?.kill(); } catch {} },
};
