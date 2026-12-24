// More PC control (Windows): exact volume, screen brightness, windows (minimize, maximize, focus, close),
// and finding and opening the user's own files. What the user said never goes into a script as code: it is
// passed to PowerShell through environment variables, and file paths are checked to be inside their home.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

function ps(script, env = {}, ms = 20000) {
  return new Promise((resolve) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, env: { ...process.env, ...env } });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    const t = setTimeout(() => p.kill(), ms);
    p.on('exit', (code) => { clearTimeout(t); resolve({ code, out: out.trim(), err: err.trim() }); });
    p.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out: '', err: e.message }); });
  });
}
const notWindows = () => process.platform !== 'win32';

// ---------- volume (Core Audio) ----------
const AUDIO = `
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int f(); int g(); int h(); int i();
  int SetMasterVolumeLevelScalar(float fLevel, Guid ctx);
  int j();
  int GetMasterVolumeLevelScalar(out float pfLevel);
  int k(); int l(); int m(); int n();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid ctx);
  int GetMute(out bool pbMute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid id, int clsCtx, int activationParams, out IAudioEndpointVolume aev); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int f(); int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorComObject { }
public class DpAudio {
  static IAudioEndpointVolume Vol() {
    var e = new MMDeviceEnumeratorComObject() as IMMDeviceEnumerator;
    IMMDevice dev = null; Marshal.ThrowExceptionForHR(e.GetDefaultAudioEndpoint(0, 1, out dev));
    IAudioEndpointVolume v = null; var id = typeof(IAudioEndpointVolume).GUID;
    Marshal.ThrowExceptionForHR(dev.Activate(ref id, 23, 0, out v)); return v;
  }
  public static int Get() { float f = 0; Marshal.ThrowExceptionForHR(Vol().GetMasterVolumeLevelScalar(out f)); return (int)Math.Round(f * 100); }
  public static void Set(int p) { var v = Vol(); Marshal.ThrowExceptionForHR(v.SetMasterVolumeLevelScalar(p / 100f, Guid.Empty)); if (p > 0) v.SetMute(false, Guid.Empty); }
}
'@
`;
async function getVolume() {
  const r = await ps(`${AUDIO}[DpAudio]::Get()`);
  const n = Number(r.out.split(/\s+/).pop());
  return Number.isFinite(n) && r.code === 0 ? n : null;
}

// ---------- windows ----------
const WIN = `
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public class DpWin {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
}
'@
$q = $env:DP_Q; $exe = $env:DP_EXE
$wins = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -and $_.ProcessName -notmatch '^(electron|ApplicationFrameHost|TextInputHost|SystemSettings)$' }
`;
const WIN_PICK = `
$hit = $wins | Where-Object { ($exe -and $_.ProcessName -ieq $exe) -or $_.ProcessName -like "*$q*" -or $_.MainWindowTitle -like "*$q*" } | Select-Object -First 5
if (-not $hit) { 'NONE'; exit }
`;

// ---------- files ----------
const pcfiles = require('./pcfiles');
const HOME = os.homedir();
const ROOTS = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Videos', 'Music', 'OneDrive'].map((d) => path.join(HOME, d)).filter((d) => fs.existsSync(d));
const SKIP = /^(node_modules|\.git|\.cache|AppData|\$Recycle\.Bin|__pycache__|venv|\.venv|dist|build)$/i;
const NEVER_OPEN = /\.(exe|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|msp|scr|com|pif|lnk|reg|hta|cpl|jar|appref-ms)$/i;
const fold = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();
function findFiles({ query, days, ext }) {
  const words = fold(query).split(' ').filter(Boolean);
  const exts = String(ext || '').toLowerCase().split(/[ ,]+/).filter(Boolean).map((e) => (e.startsWith('.') ? e : `.${e}`));
  const since = Number(days) > 0 ? Date.now() - Number(days) * 86400000 : 0;
  const hits = [];
  let seen = 0;
  const walk = (dir, depth) => {
    if (depth > 5 || seen > 40000) return;
    let list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of list) {
      seen++;
      const full = path.join(dir, d.name);
      if (d.isDirectory()) { if (!SKIP.test(d.name) && !d.name.startsWith('.')) walk(full, depth + 1); continue; }
      const name = fold(d.name);
      if (words.length && !words.every((w) => name.includes(w))) continue;
      if (exts.length && !exts.includes(path.extname(d.name).toLowerCase())) continue;
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      if (since && st.mtimeMs < since) continue;
      hits.push({ path: full, mtime: st.mtimeMs, size: st.size });
    }
  };
  const roots = [...ROOTS, ...pcfiles.picked()];
  for (const r of roots.filter((x, i) => !roots.some((y, j) => j !== i && pcfiles.inside(x, y) && (j < i || !pcfiles.inside(y, x))))) walk(r, 0);
  return hits.sort((a, b) => b.mtime - a.mtime).slice(0, 8);
}
const human = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const when = (t) => new Date(t).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' });
const insideHome = (p) => { const r = path.resolve(p); return r.toLowerCase().startsWith(HOME.toLowerCase() + path.sep) || pcfiles.picked().some((d) => pcfiles.inside(r, d)); };

function tools({ findApp, shell }) {
  return {
    set_volume: {
      description: 'Set the PC\'s Windows volume to an exact level, or tell the current level. "volume 30", "kecilin volume jadi 20%", "volumenya berapa?". For a few steps up or down use media; for Spotify\'s own volume use spotify_volume.',
      params: { percent: { type: 'integer', description: '0-100; leave out to just tell the current level' } },
      optional: ['percent'],
      async run({ percent }) {
        if (notWindows()) return 'Failed: only on the Windows PC.';
        const was = await getVolume();
        if (was === null) return 'Failed: couldn\'t reach the Windows volume.';
        if (percent === undefined || percent === null || percent === '') return `The volume is at ${was}%.`;
        const p = Math.max(0, Math.min(100, Math.round(Number(percent))));
        const r = await ps(`${AUDIO}[DpAudio]::Set(${p}); [DpAudio]::Get()`);
        if (r.code !== 0) return `Failed: ${r.err.split('\n')[0] || 'volume not changed'}`;
        return `Volume set to ${p}% (was ${was}%).`;
      },
    },
    set_brightness: {
      description: 'Set the screen brightness (0-100), or tell the current level. Works on laptop screens; most desktop monitors don\'t allow it from Windows.',
      params: { percent: { type: 'integer', description: '0-100; leave out to just tell the current level' } },
      optional: ['percent'],
      async run({ percent }) {
        if (notWindows()) return 'Failed: only on the Windows PC.';
        const cur = await ps('(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction Stop | Select-Object -First 1).CurrentBrightness');
        const was = Number(cur.out);
        if (cur.code !== 0 || !cur.out || !Number.isFinite(was)) return 'Failed: this screen doesn\'t let Windows change its brightness (desktop monitors usually don\'t; use the monitor\'s own buttons).';
        if (percent === undefined || percent === null || percent === '') return `Brightness is at ${was}%.`;
        const p = Math.max(0, Math.min(100, Math.round(Number(percent))));
        const r = await ps(`Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{Timeout=1; Brightness=${p}} | Out-Null`);
        return r.code === 0 ? `Brightness set to ${p}% (was ${was}%).` : `Failed: ${r.err.split('\n')[0] || 'brightness not changed'}`;
      },
    },
    window_control: {
      description: 'Control open windows on the PC: minimize, maximize, restore, focus (bring to front), close (asks first; the app may ask to save), list (what\'s open), or minimize_all (show the desktop). app = app name or part of the window title, e.g. "chrome", "word", "laporan".',
      params: {
        action: { type: 'string', enum: ['minimize', 'maximize', 'restore', 'focus', 'close', 'list', 'minimize_all'] },
        app: { type: 'string', description: 'App name or part of the window title' },
      },
      optional: ['app'],
      confirm: ({ action, app }) => (action === 'close' ? `Close the ${app} window? Unsaved work there may ask to be saved.` : null),
      async run({ action, app }) {
        if (notWindows()) return 'Failed: only on the Windows PC.';
        if (action === 'minimize_all') { await ps('(New-Object -ComObject Shell.Application).MinimizeAll()'); return 'Minimized all windows.'; }
        if (action === 'list') {
          const r = await ps(`${WIN}$wins | ForEach-Object { $_.ProcessName + ' | ' + $_.MainWindowTitle }`);
          return r.out ? `Open windows:\n${r.out.split(/\r?\n/).slice(0, 20).join('\n')}` : 'No windows are open.';
        }
        if (!String(app || '').trim()) return 'Failed: which window?';
        const a = findApp?.(app);
        const env = { DP_Q: String(app).replace(/[*?[\]`]/g, '').slice(0, 80), DP_EXE: a?.exe ? a.exe.replace(/\.exe$/i, '') : '' };
        const verb = {
          minimize: '$hit | ForEach-Object { [DpWin]::ShowWindowAsync($_.MainWindowHandle, 6) | Out-Null }',
          maximize: '$hit | Select-Object -First 1 | ForEach-Object { [DpWin]::ShowWindowAsync($_.MainWindowHandle, 3) | Out-Null; [DpWin]::SetForegroundWindow($_.MainWindowHandle) | Out-Null }',
          restore: '$hit | ForEach-Object { [DpWin]::ShowWindowAsync($_.MainWindowHandle, 9) | Out-Null }',
          focus: '$hit | Select-Object -First 1 | ForEach-Object { if ([DpWin]::IsIconic($_.MainWindowHandle)) { [DpWin]::ShowWindowAsync($_.MainWindowHandle, 9) | Out-Null }; [DpWin]::SetForegroundWindow($_.MainWindowHandle) | Out-Null }',
          close: '$hit | Select-Object -First 1 | ForEach-Object { $_.CloseMainWindow() | Out-Null }',
        }[action];
        if (!verb) return `Unknown window action ${action}.`;
        const r = await ps(`${WIN}${WIN_PICK}${verb}; $hit | ForEach-Object { 'W ' + $_.MainWindowTitle }`, env);
        if (r.out.includes('NONE')) return `Failed: no open window matches "${app}".`;
        const titles = r.out.split(/\r?\n/).filter((l) => l.startsWith('W ')).map((l) => l.slice(2));
        if (r.code !== 0 || !titles.length) return `Failed: ${r.err.split('\n')[0] || 'window not found'}`;
        const shown = (action === 'minimize' || action === 'restore') ? titles : titles.slice(0, 1);
        return `${{ minimize: 'Minimized', maximize: 'Maximized', restore: 'Restored', focus: 'Brought to the front', close: 'Asked to close' }[action]}: ${shown.map((t) => `"${t.slice(0, 60)}"`).join(', ')}.`;
      },
    },
    find_file: {
      description: 'Find the user\'s files by name in Desktop, Documents, Downloads, Pictures, Videos, Music and OneDrive (newest first). "cari file laporan", "file pdf yang aku download kemarin" (ext pdf, days 2). Then open_file to open one on the PC, or pc_file to send it to their phone or read what is in it.',
      params: {
        query: { type: 'string', description: 'Words in the file name; can be empty when ext/days narrow it' },
        ext: { type: 'string', description: 'Optional extensions, e.g. "pdf" or "docx,xlsx"' },
        days: { type: 'number', description: 'Optional: only files changed in the last N days' },
      },
      optional: ['ext', 'days'],
      async run(args) {
        if (!fold(args.query) && !args.ext && !args.days) return 'Failed: tell me part of the name, the type or when.';
        const hits = findFiles(args);
        if (!hits.length) return `No files found${args.query ? ` named like "${args.query}"` : ''}.`;
        return `Found (newest first):\n${hits.map((h, i) => `${i + 1}. ${h.path} (${human(h.size)}, ${when(h.mtime)})`).join('\n')}`;
      },
    },
    open_file: {
      description: 'Open one of the user\'s files (or folders) with its normal app, by full path from find_file. Programs and scripts are never opened.',
      params: { path: { type: 'string', description: 'Full path, from find_file' } },
      async run({ path: p }) {
        if (!p || !insideHome(p)) return 'Failed: I only open files inside your user folder.';
        if (NEVER_OPEN.test(p)) return 'Failed: that\'s a program or script; I don\'t open those.';
        if (!fs.existsSync(p)) return 'Failed: that file is not there any more.';
        const err = await shell.openPath(path.resolve(p));
        return err ? `Failed: ${err}` : `Opened ${path.basename(p)}.`;
      },
    },
  };
}

module.exports = { tools, findFiles, insideHome, NEVER_OPEN, getVolume };
