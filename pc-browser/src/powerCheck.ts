import { execFile } from 'node:child_process';

/** Máy tính đã chỉnh đủ để bật từ xa chưa. Chỉ xem, không đổi gì. null = không đọc được. */
export interface PowerCheck {
  /** Đang nối mạng bằng dây */
  wired: boolean | null;
  /** Card mạng được phép đánh thức máy */
  wake: boolean | null;
  /** Kiểu tắt nhanh của Windows đang bật, tắt kiểu này thì không bật lại qua mạng được */
  fastStartup: boolean | null;
  /** Bật từ xa mà không ai đụng vào thì bao nhiêu giây sau máy ngủ lại, 0 = không ngủ lại */
  sleepsAgain: number | null;
  /** Thức dậy thì dừng ở màn hình khoá, lúc đó không điều khiển từ xa được */
  locksOnWake: boolean | null;
  /** Chương trình này tự chạy khi vào Windows */
  autoStart: boolean | null;
  /** Bật máy lên phải gõ mật khẩu mới vào được Windows */
  password: boolean | null;
}

const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$r = @{}
$a = Get-NetAdapter -Physical | Where-Object { $_.Status -eq 'Up' -and $_.MacAddress -eq $env:SONAI_MAC } | Select-Object -First 1
if (-not $a) { $a = Get-NetAdapter -Physical | Where-Object Status -eq 'Up' | Select-Object -First 1 }
if ($a) {
  $r.wired = $a.MediaType -eq '802.3'
  $armed = powercfg /devicequery wake_armed
  if ($armed) { $r.wake = [bool](@($armed) | Where-Object { $_.Trim() -eq $a.InterfaceDescription }) }
}
$p = Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power'
if ($p) { $r.fastStartup = $p.HiberbootEnabled -eq 1 }
$hex = [regex]::Matches((powercfg /qh scheme_current sub_sleep unattendsleep | Out-String), '0x([0-9a-f]{8})')
if ($hex.Count -ge 2) { $r.sleepsAgain = [Convert]::ToInt32($hex[$hex.Count - 2].Groups[1].Value, 16) }
$hex = [regex]::Matches((powercfg /qh scheme_current sub_none consolelock | Out-String), '0x([0-9a-f]{8})')
if ($hex.Count -ge 2) { $r.locksOnWake = [Convert]::ToInt32($hex[$hex.Count - 2].Groups[1].Value, 16) -ne 0 }
$ws = New-Object -ComObject WScript.Shell
$links = Get-ChildItem ([Environment]::GetFolderPath('Startup')) -Filter *.lnk
$r.autoStart = [bool]($links | Where-Object { $ws.CreateShortcut($_.FullName).Arguments -match 'chay-ngam\\.vbs' })
$u = Get-LocalUser $env:USERNAME
if ($u) {
  $auto = (Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon').AutoAdminLogon
  $r.password = [bool]$u.PasswordLastSet -and "$auto" -ne '1'
}
$r | ConvertTo-Json -Compress
`;

export function checkPower(mac: string): Promise<PowerCheck> {
  const none: PowerCheck = {
    wired: null,
    wake: null,
    fastStartup: null,
    sleepsAgain: null,
    locksOnWake: null,
    autoStart: null,
    password: null,
  };
  if (process.platform !== 'win32') return Promise.resolve(none);
  return new Promise((resolve) => {
    execFile(
      'powershell',
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(SCRIPT, 'utf16le').toString('base64'),
      ],
      {
        windowsHide: true,
        timeout: 20_000,
        env: { ...process.env, SONAI_MAC: mac.replaceAll(':', '-') },
      },
      (_err, out) => {
        try {
          resolve({ ...none, ...(JSON.parse(out.trim()) as Partial<PowerCheck>) });
        } catch {
          resolve(none);
        }
      }
    );
  });
}
