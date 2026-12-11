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
}
"@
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
      }
      'move' { [void][W]::SetWindowPos([IntPtr][int64]$a[1], [IntPtr]::Zero, [int]$a[2], [int]$a[3], 0, 0, 0x15); $o = @{ ok = $true } }
      'cursor' { [void][W]::SetCursorPos([int]$a[1], [int]$a[2]); $o = @{ ok = $true } }
      'ctrltab' {
        [W]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero); [W]::keybd_event(0x09, 0, 0, [UIntPtr]::Zero)
        [W]::keybd_event(0x09, 0, 2, [UIntPtr]::Zero); [W]::keybd_event(0x11, 0, 2, [UIntPtr]::Zero); $o = @{ ok = $true }
      }
      default { $o = @{ ok = $false; error = 'unknown' } }
    }
  } catch { $o = @{ ok = $false; error = $_.Exception.Message } }
  [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress))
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
  ps.stdout.on('data', (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (line === 'READY') { markReady(); continue; }
      if (!line.startsWith('{')) continue;
      const job = queue.shift();
      if (job) { clearTimeout(job.timer); try { job.resolve(JSON.parse(line)); } catch { job.resolve({ ok: false }); } }
    }
  });
  ps.on('exit', () => { ps = null; ready = null; while (queue.length) queue.shift().resolve({ ok: false, error: 'exited' }); });
}

async function cmd(line) {
  if (process.platform !== 'win32') return { ok: false, error: 'windows only' };
  if (!ps) start();
  await ready; // Add-Type compiles the C# once, which takes a few seconds
  if (!ps) return { ok: false, error: 'exited' };
  return new Promise((resolve) => {
    const job = { resolve, timer: setTimeout(() => { const k = queue.indexOf(job); if (k >= 0) queue.splice(k, 1); resolve({ ok: false, error: 'timeout' }); }, 8000) };
    queue.push(job);
    ps.stdin.write(line + '\n');
  });
}

module.exports = {
  warmup: () => { if (process.platform === 'win32' && !ps) start(); },
  foreground: () => cmd('fg'),
  moveWindow: (hwnd, x, y) => cmd(`move ${Math.trunc(hwnd)} ${Math.round(x)} ${Math.round(y)}`),
  setCursor: (x, y) => cmd(`cursor ${Math.round(x)} ${Math.round(y)}`),
  ctrlTab: () => cmd('ctrltab'),
  stop: () => { try { ps?.stdin.end(); ps?.kill(); } catch {} },
};
