// Phần chạy trên Windows của tính năng Điều khiển máy tính: chụp màn hình, bấm chuột, gõ phím.
// desktopHelper.ts biên dịch tệp này bằng trình biên dịch có sẵn trong Windows, nên chỉ dùng C# 5.
// Nhận lệnh từng dòng ở đầu vào, gửi gói ra đầu ra: 4 byte độ dài, 1 byte loại, nội dung.
// Đầu vào đóng lại là tự nhả hết phím và thoát.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class Win {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct CURSORINFO { public int cbSize, flags; public IntPtr hCursor; public POINT pt; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy, mouseData, dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public int type; public UNION u; }
  [StructLayout(LayoutKind.Sequential)] public struct BITMAPINFO { public int size, width, height; public short planes, bits; public int comp, image, xp, yp, used, important, colors; }

  [DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] list, int size);
  [DllImport("user32.dll")] public static extern bool GetCursorInfo(ref CURSORINFO ci);
  [DllImport("user32.dll")] public static extern IntPtr LoadCursor(IntPtr inst, int id);
  [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
  [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
  [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
  [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr o);
  [DllImport("gdi32.dll")] public static extern IntPtr CreateDIBSection(IntPtr dc, ref BITMAPINFO bi, uint use, out IntPtr bits, IntPtr sec, uint off);
  [DllImport("gdi32.dll")] public static extern bool BitBlt(IntPtr d, int x, int y, int w, int h, IntPtr s, int sx, int sy, uint rop);
  [DllImport("gdi32.dll")] public static extern bool StretchBlt(IntPtr d, int x, int y, int w, int h, IntPtr s, int sx, int sy, int sw, int sh, uint rop);
  [DllImport("gdi32.dll")] public static extern int SetStretchBltMode(IntPtr dc, int mode);
  [DllImport("gdi32.dll")] public static extern bool GdiFlush();
  [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);
  [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32.dll", SetLastError = true)] public static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr t);
  [DllImport("msvcrt.dll")] public static extern int memcmp(IntPtr a, IntPtr b, UIntPtr n);
}

/// <summary>Bảng nhỏ trên máy tính cho biết đang có ai điều khiển.</summary>
class Notice : Form {
  readonly Label title = new Label(), when = new Label();
  readonly Button stop = new Button(), off = new Button();
  readonly System.Windows.Forms.Timer shrink = new System.Windows.Forms.Timer();
  readonly float k;
  Point grab;
  bool small;
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams {
    get { CreateParams p = base.CreateParams; p.ExStyle |= 0x08000000 | 0x80 | 0x8; return p; }
  }
  public Notice() {
    using (Graphics g = CreateGraphics()) k = g.DpiX / 96f;
    FormBorderStyle = FormBorderStyle.None;
    ShowInTaskbar = false;
    TopMost = true;
    StartPosition = FormStartPosition.Manual;
    AutoScaleMode = AutoScaleMode.None;
    BackColor = Color.FromArgb(23, 33, 43);
    title.ForeColor = Color.White;
    title.Font = new Font("Segoe UI", 10.5f, FontStyle.Bold);
    when.ForeColor = Color.FromArgb(169, 184, 199);
    when.Font = new Font("Segoe UI", 9f);
    Style(stop, "Ngắt", Color.FromArgb(166, 61, 51));
    Style(off, "Ngắt và không cho vào nữa", Color.FromArgb(43, 58, 73));
    stop.Click += delegate { Program.Kick("kicked"); };
    off.Click += delegate { Program.Kick("locked"); };
    foreach (Control c in new Control[] { title, when, stop, off }) Controls.Add(c);
    foreach (Control c in new Control[] { this, title, when }) {
      c.MouseDown += delegate(object s, MouseEventArgs e) { grab = Cursor.Position; if (small) Lay(false); };
      c.MouseMove += delegate(object s, MouseEventArgs e) {
        if (e.Button != MouseButtons.Left) return;
        Point now = Cursor.Position;
        Location = new Point(Left + now.X - grab.X, Top + now.Y - grab.Y);
        grab = now;
      };
    }
    shrink.Interval = 9000;
    shrink.Tick += delegate { if (!Bounds.Contains(Cursor.Position)) Lay(true); };
  }
  static void Style(Button b, string text, Color back) {
    b.Text = text;
    b.FlatStyle = FlatStyle.Flat;
    b.FlatAppearance.BorderSize = 0;
    b.BackColor = back;
    b.ForeColor = Color.White;
    b.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
    b.TabStop = false;
  }
  int P(int v) { return (int)Math.Round(v * k); }
  void Lay(bool min) {
    small = min;
    when.Visible = off.Visible = !min;
    int right = Right, bottom = Bottom;
    bool first = !Visible;
    Size = min ? new Size(P(300), P(42)) : new Size(P(330), P(112));
    title.SetBounds(P(14), P(min ? 11 : 12), P(min ? 210 : 300), P(22));
    when.SetBounds(P(14), P(34), P(300), P(20));
    if (min) stop.SetBounds(P(232), P(6), P(60), P(30));
    else { stop.SetBounds(P(12), P(66), P(84), P(36)); off.SetBounds(P(104), P(66), P(214), P(36)); }
    if (first) {
      Rectangle a = Screen.PrimaryScreen.WorkingArea;
      right = a.Right - P(14); bottom = a.Bottom - P(14);
    }
    Location = new Point(right - Width, bottom - Height);
    using (GraphicsPath r = new GraphicsPath()) {
      int d = P(24);
      r.AddArc(0, 0, d, d, 180, 90); r.AddArc(Width - d, 0, d, d, 270, 90);
      r.AddArc(Width - d, Height - d, d, d, 0, 90); r.AddArc(0, Height - d, d, d, 90, 90);
      r.CloseFigure();
      Region = new Region(r);
    }
  }
  public void Open(string who) {
    title.Text = who + " đang điều khiển";
    when.Text = "Bắt đầu lúc " + DateTime.Now.ToString("HH:mm", CultureInfo.InvariantCulture);
    Lay(false);
    Show();
    shrink.Start();
  }
}

static class Program {
  static readonly Stream output = Console.OpenStandardOutput();
  static readonly object outLock = new object(), gate = new object();
  static readonly HashSet<int> keys = new HashSet<int>(), buttons = new HashSet<int>();
  static Notice notice;
  static Bitmap demo;
  static string demoLog;
  static int demoX = 300, demoY = 300;

  static bool running, fresh;
  static int credit, screenNo, quality = 70, scale = 100;
  static Rectangle area;
  static double wheelX, wheelY;

  static void Send(char type, byte[] data, int size) {
    lock (outLock) {
      output.Write(BitConverter.GetBytes(size + 1), 0, 4);
      output.WriteByte((byte)type);
      output.Write(data, 0, size);
      output.Flush();
    }
  }
  static void SendText(char type, string s) { byte[] b = Encoding.UTF8.GetBytes(s); Send(type, b, b.Length); }
  public static void Kick(string why) { SendText('B', why); }

  static Screen[] Screens() {
    Screen[] all = Screen.AllScreens;
    // Màn chính đứng đầu, còn lại từ trái qua phải
    Array.Sort(all, delegate(Screen a, Screen b) {
      if (a.Primary != b.Primary) return a.Primary ? -1 : 1;
      return a.Bounds.X.CompareTo(b.Bounds.X);
    });
    return all;
  }
  static string lastScreens = "";
  static void ReportScreens() {
    StringBuilder s = new StringBuilder();
    if (demo != null) s.Append("0 0 1920 1080;1920 0 1920 1080");
    else foreach (Screen x in Screens()) {
      if (s.Length > 0) s.Append(';');
      s.AppendFormat("{0} {1} {2} {3}", x.Bounds.X, x.Bounds.Y, x.Bounds.Width, x.Bounds.Height);
    }
    string now = s.ToString();
    if (now == lastScreens) return;
    lastScreens = now;
    SendText('S', now);
  }
  /// <summary>Số màn hình có nghĩa là xem mọi màn cùng lúc, ghép đúng chỗ như đang kê trong Windows.</summary>
  const int ALL = 15;
  static Rectangle AreaOf(int n) {
    if (demo != null) return new Rectangle(n == 1 ? 1920 : 0, 0, n == ALL ? 3840 : 1920, 1080);
    if (n == ALL) return SystemInformation.VirtualScreen;
    Screen[] all = Screens();
    return all[n >= 0 && n < all.Length ? n : 0].Bounds;
  }

  // ---- Chuột, phím ----
  static void Put(Win.INPUT i) { Win.SendInput(1, new Win.INPUT[] { i }, Marshal.SizeOf(typeof(Win.INPUT))); }
  static void Mouse(int flags, int data, int x, int y) {
    Win.INPUT i = new Win.INPUT();
    i.u.mi.dwFlags = flags; i.u.mi.mouseData = data; i.u.mi.dx = x; i.u.mi.dy = y;
    Put(i);
  }
  static void MoveTo(int x, int y) {
    x = Math.Max(0, Math.Min(area.Width - 1, x)); y = Math.Max(0, Math.Min(area.Height - 1, y));
    if (demo != null) { demoX = x; demoY = y; return; }
    Rectangle v = SystemInformation.VirtualScreen;
    int nx = (int)Math.Ceiling((area.X + x - v.X) * 65536.0 / v.Width);
    int ny = (int)Math.Ceiling((area.Y + y - v.Y) * 65536.0 / v.Height);
    Mouse(0x8000 | 0x4000 | 0x1, 0, nx, ny);
  }
  static void Button(int b, bool down) {
    if (down) buttons.Add(b); else if (!buttons.Remove(b)) return;
    if (demo != null) { if (down) DemoDraw(b == 1 ? Color.OrangeRed : Color.DodgerBlue, null); return; }
    int[] on = { 0x2, 0x8, 0x20 }, off = { 0x4, 0x10, 0x40 };
    Mouse(down ? on[b] : off[b], 0, 0, 0);
  }
  static void Wheel(double dx, double dy) {
    wheelX += dx * 1.2; wheelY += dy * 1.2;
    int x = (int)(wheelX / 40) * 40, y = (int)(wheelY / 40) * 40;
    wheelX -= x; wheelY -= y;
    if (demo != null) return;
    if (y != 0) Mouse(0x800, -y, 0, 0);
    if (x != 0) Mouse(0x1000, x, 0, 0);
  }
  static bool Extended(int vk) {
    return (vk >= 0x21 && vk <= 0x28) || vk == 0x2C || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C || vk == 0x5D || vk == 0x6F || vk == 0x90 || vk == 0xA3 || vk == 0xA5;
  }
  static void Key(int vk, bool down) {
    if (vk <= 0 || vk > 254) return;
    if (down) keys.Add(vk); else if (!keys.Remove(vk)) return;
    if (demo != null) return;
    Win.INPUT i = new Win.INPUT();
    i.type = 1;
    i.u.ki.wVk = (ushort)vk;
    i.u.ki.wScan = (ushort)Win.MapVirtualKey((uint)vk, 0);
    i.u.ki.dwFlags = (down ? 0u : 2u) | (Extended(vk) ? 1u : 0u);
    Put(i);
  }
  static bool Held(int vk) {
    // Trái hay phải đều tính là đang giữ
    int left = vk == 0x10 ? 0xA0 : vk == 0x11 ? 0xA2 : vk == 0x12 ? 0xA4 : vk;
    return keys.Contains(vk) || keys.Contains(left) || (left != vk && keys.Contains(left + 1));
  }
  /// <summary>Bấm một tổ hợp. Phím người dùng đang giữ sẵn thì để yên.</summary>
  static void Press(params int[] combo) {
    List<int> mine = new List<int>();
    foreach (int k in combo) if (!Held(k)) { mine.Add(k); Key(k, true); }
    mine.Reverse();
    foreach (int k in mine) Key(k, false);
  }
  static void Type(string s) {
    if (demo != null) { DemoDraw(Color.Black, s); return; }
    foreach (char c in s.Replace("\r\n", "\n")) {
      if (c == '\n') { Press(0x0D); continue; }
      if (c == '\t') { Press(0x09); continue; }
      Win.INPUT i = new Win.INPUT();
      i.type = 1; i.u.ki.wScan = c; i.u.ki.dwFlags = 4;
      Put(i);
      i.u.ki.dwFlags = 6;
      Put(i);
    }
  }
  static void Release() {
    foreach (int k in new List<int>(keys)) Key(k, false);
    foreach (int b in new List<int>(buttons)) Button(b, false);
  }
  static void Copy(int key) {
    uint before = Win.GetClipboardSequenceNumber();
    Press(0x11, key);
    string got = "";
    if (demo != null) { SendText('C', "Chữ mẫu đã chép"); return; }
    for (int n = 0; n < 25 && Win.GetClipboardSequenceNumber() == before; n++) Thread.Sleep(20);
    if (Win.GetClipboardSequenceNumber() == before) { SendText('N', ""); return; }
    Thread.Sleep(40);
    notice.Invoke((MethodInvoker)delegate {
      for (int n = 0; n < 5; n++) {
        try { got = Clipboard.ContainsText() ? Clipboard.GetText() : ""; break; } catch { Thread.Sleep(60); }
      }
    });
    SendText('C', got);
  }
  static void Paste(string s) {
    if (demo != null) { DemoDraw(Color.Black, s); return; }
    bool ok = false;
    notice.Invoke((MethodInvoker)delegate {
      for (int n = 0; n < 5 && !ok; n++) {
        try { Clipboard.SetText(s); ok = true; } catch { Thread.Sleep(60); }
      }
    });
    if (ok) Press(0x11, 0x56); else Type(s);
  }
  /// <summary>Chụp màn đang xem vào bộ nhớ tạm của máy tính, để bấm dán ở đâu cũng được.</summary>
  static void Shot() {
    if (demo != null) { SendText('P', "ok"); return; }
    bool ok = false;
    notice.Invoke((MethodInvoker)delegate {
      // Bảng báo đang có người điều khiển không lọt vào ảnh
      bool shown = notice.Visible;
      notice.Visible = false;
      Thread.Sleep(120);
      try {
        Rectangle r = area;
        using (Bitmap b = new Bitmap(r.Width, r.Height, PixelFormat.Format24bppRgb)) {
          using (Graphics g = Graphics.FromImage(b)) g.CopyFromScreen(r.Location, Point.Empty, r.Size);
          for (int n = 0; n < 5 && !ok; n++) {
            try { Clipboard.SetImage(b); ok = true; } catch { Thread.Sleep(60); }
          }
        }
      } catch { }
      notice.Visible = shown;
    });
    SendText('P', ok ? "ok" : "no");
  }
  static void DemoPaint(Graphics g, int n, int w, int h) {
    int each = n == ALL ? w / 2 : w;
    for (int i = 0; i * each < w; i++) {
      g.DrawImage(demo, new Rectangle(i * each, 0, each, h), new Rectangle(0, 0, 1920, 1080), GraphicsUnit.Pixel);
      if (n == 1 || i == 1) g.DrawString("Màn 2", new Font("Segoe UI", 60f), Brushes.Crimson, i * each + 100, 100);
    }
  }
  static void DemoDraw(Color c, string s) {
    if (s != null && s.Length > 60) s = s.Substring(0, 60);
    lock (gate) using (Graphics g = Graphics.FromImage(demo)) {
      g.SmoothingMode = SmoothingMode.AntiAlias;
      using (SolidBrush b = new SolidBrush(c)) {
        if (s == null) g.FillEllipse(b, demoX - 9, demoY - 9, 18, 18);
        else using (Font f = new Font("Segoe UI", 15f)) { g.DrawString(s, f, b, demoX + 12, demoY - 14); demoX += (int)g.MeasureString(s, f).Width; }
      }
    }
  }

  static string Text(string b64) { return Encoding.UTF8.GetString(Convert.FromBase64String(b64)); }
  static void Handle(string line) {
    string[] a = line.Split(' ');
    Func<int, int> n = delegate(int i) { return a.Length > i ? (int)double.Parse(a[i], CultureInfo.InvariantCulture) : 0; };
    if (demoLog != null && a[0] != "ack") File.AppendAllText(demoLog, line + "\n");
    switch (a[0]) {
      case "start":
        lock (gate) {
          screenNo = n(1); quality = n(2); scale = n(3);
          area = AreaOf(screenNo);
          credit = 2; running = true; fresh = true;
        }
        lastScreens = "";
        ReportScreens();
        if (demo == null) { string who = Text(a[4]); notice.BeginInvoke((MethodInvoker)delegate { notice.Open(who); }); }
        break;
      case "ack": lock (gate) { credit = Math.Min(3, credit + 1); Monitor.Pulse(gate); } break;
      case "view":
        lock (gate) { screenNo = n(1); quality = n(2); scale = n(3); area = AreaOf(screenNo); fresh = true; }
        break;
      case "m": MoveTo(n(1), n(2)); break;
      case "b": if (a.Length > 4) MoveTo(n(3), n(4)); Button(Math.Max(0, Math.Min(2, n(1))), n(2) == 1); break;
      case "w": Wheel(n(1), n(2)); break;
      case "k": Key(n(1), n(2) == 1); break;
      case "up": Release(); break;
      case "t": Type(Text(a[1])); break;
      case "copy": Copy(n(1) == 0x58 ? 0x58 : 0x43); break;
      case "press": { List<int> l = new List<int>(); for (int i = 1; i < a.Length; i++) l.Add(n(i)); Press(l.ToArray()); } break;
      case "paste": Paste(Text(a[1])); break;
      case "shot": Shot(); break;
    }
  }

  // ---- Chụp màn hình ----
  static bool Blocked() {
    if (demo != null) return File.Exists(demoLog + ".khoa");
    IntPtr d = Win.OpenInputDesktop(0, false, 1);
    if (d == IntPtr.Zero) return true;
    Win.CloseDesktop(d);
    return false;
  }
  static bool AdminOnTop() {
    if (demo != null) return false;
    uint pid;
    Win.GetWindowThreadProcessId(Win.GetForegroundWindow(), out pid);
    IntPtr p = pid == 0 ? IntPtr.Zero : Win.OpenProcess(0x1000, false, pid);
    if (p == IntPtr.Zero) return false;
    IntPtr t;
    bool open = Win.OpenProcessToken(p, 8, out t);
    bool denied = !open && Marshal.GetLastWin32Error() == 5;
    if (open) Win.CloseHandle(t);
    Win.CloseHandle(p);
    return denied;
  }
  static readonly int[] CURSORS = { 32512, 32513, 32649, 32514, 32515, 32645, 32644, 32642, 32643, 32646, 32648, 32650 };

  static void CaptureLoop() {
    IntPtr[] kinds = Array.ConvertAll(CURSORS, delegate(int id) { return Win.LoadCursor(IntPtr.Zero, id); });
    ImageCodecInfo jpeg = Array.Find(ImageCodecInfo.GetImageEncoders(), delegate(ImageCodecInfo c) { return c.MimeType == "image/jpeg"; });
    IntPtr mem = Win.CreateCompatibleDC(IntPtr.Zero), now = IntPtr.Zero, old = IntPtr.Zero, nowBits = IntPtr.Zero, oldBits = IntPtr.Zero;
    int w = 0, h = 0, lastX = -2, lastY = -2, lastKind = -1, quiet = 0;
    bool lastAdmin = false, admin = false, blocked = false;
    long checkedAt = 0;
    MemoryStream pack = new MemoryStream(1 << 20), one = new MemoryStream(1 << 18);
    for (;;) {
      Rectangle r; int q, s; bool all;
      lock (gate) {
        while (!running || credit <= 0) Monitor.Wait(gate, 200);
        r = area; q = quality; s = scale; all = fresh; fresh = false;
      }
      long began = Environment.TickCount;
      if (began - checkedAt > 700) {
        checkedAt = began;
        ReportScreens();
        admin = AdminOnTop();
        // Giữ màn hình và máy không ngủ trong lúc đang điều khiển
        Win.SetThreadExecutionState(3);
        Rectangle real = AreaOf(screenNo);
        if (real != r) { lock (gate) { area = real; fresh = true; } continue; }
      }
      bool stuck = Blocked();
      if (stuck != blocked) { blocked = stuck; SendText('E', stuck ? "blocked" : "ok"); if (!stuck) all = true; }
      if (stuck) { lock (gate) fresh = true; Thread.Sleep(400); continue; }

      // Ghép nhiều màn 4K thì hình quá lớn, iPhone không vẽ nổi, nên thu lại cho vừa
      int most = (int)(Math.Sqrt(12e6 / ((double)r.Width * r.Height)) * 100);
      if (s > most) s = Math.Max(10, most);
      int nw = Math.Max(1, r.Width * s / 100), nh = Math.Max(1, r.Height * s / 100);
      if (nw != w || nh != h) {
        if (now != IntPtr.Zero) { Win.SelectObject(mem, IntPtr.Zero); Win.DeleteObject(now); Win.DeleteObject(old); }
        w = nw; h = nh;
        Win.BITMAPINFO bi = new Win.BITMAPINFO();
        bi.size = 40; bi.width = w; bi.height = -h; bi.planes = 1; bi.bits = 32;
        now = Win.CreateDIBSection(IntPtr.Zero, ref bi, 0, out nowBits, IntPtr.Zero, 0);
        old = Win.CreateDIBSection(IntPtr.Zero, ref bi, 0, out oldBits, IntPtr.Zero, 0);
        all = true;
      }
      Win.SelectObject(mem, now);
      bool ok = true;
      int cx, cy, kind = 0;
      if (demo != null) {
        lock (gate) using (Graphics g = Graphics.FromHdc(mem)) {
          DemoPaint(g, screenNo, w, h);
        }
        cx = demoX; cy = demoY;
      } else {
        IntPtr dc = Win.GetDC(IntPtr.Zero);
        if (s == 100) ok = Win.BitBlt(mem, 0, 0, w, h, dc, r.X, r.Y, 0x00CC0020);
        else { Win.SetStretchBltMode(mem, 4); ok = Win.StretchBlt(mem, 0, 0, w, h, dc, r.X, r.Y, r.Width, r.Height, 0x00CC0020); }
        Win.ReleaseDC(IntPtr.Zero, dc);
        Win.CURSORINFO ci = new Win.CURSORINFO();
        ci.cbSize = Marshal.SizeOf(typeof(Win.CURSORINFO));
        Win.GetCursorInfo(ref ci);
        cx = ci.pt.X - r.X; cy = ci.pt.Y - r.Y;
        kind = (ci.flags & 1) == 0 ? 255 : Math.Max(0, Array.IndexOf(kinds, ci.hCursor));
      }
      Win.GdiFlush();
      if (!ok) { lock (gate) fresh = true; Thread.Sleep(200); continue; }

      List<Rectangle> tiles = all ? Whole(w, h) : Changed(nowBits, oldBits, w, h);
      if (tiles.Count == 0 && cx == lastX && cy == lastY && kind == lastKind && admin == lastAdmin) {
        // Màn hình đứng yên thì nhìn thưa lại cho nhẹ máy
        quiet++;
        Thread.Sleep(quiet > 60 ? 90 : 25);
        continue;
      }
      if (tiles.Count > 0 || quiet > 0) quiet = 0;
      lastX = cx; lastY = cy; lastKind = kind; lastAdmin = admin;
      pack.SetLength(0);
      BinaryWriter o = new BinaryWriter(pack);
      o.Write((byte)((all ? 1 : 0) | (admin ? 2 : 0)));
      o.Write((ushort)w); o.Write((ushort)h); o.Write((ushort)r.Width); o.Write((ushort)r.Height);
      o.Write((short)Math.Max(-9999, Math.Min(32000, cx))); o.Write((short)Math.Max(-9999, Math.Min(32000, cy)));
      o.Write((byte)kind); o.Write((byte)screenNo); o.Write((ushort)tiles.Count);
      using (EncoderParameters p = new EncoderParameters(1)) {
        p.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)q);
        foreach (Rectangle t in tiles) {
          one.SetLength(0);
          using (Bitmap b = new Bitmap(t.Width, t.Height, w * 4, PixelFormat.Format32bppRgb, IntPtr.Add(nowBits, (t.Y * w + t.X) * 4))) b.Save(one, jpeg, p);
          o.Write((ushort)t.X); o.Write((ushort)t.Y); o.Write((ushort)t.Width); o.Write((ushort)t.Height);
          o.Write((uint)one.Length);
          o.Write(one.GetBuffer(), 0, (int)one.Length);
        }
      }
      o.Flush();
      lock (gate) credit--;
      Send('F', pack.GetBuffer(), (int)pack.Length);
      IntPtr x = now; now = old; old = x;
      x = nowBits; nowBits = oldBits; oldBits = x;
      int spent = (int)(Environment.TickCount - began);
      if (spent < 30) Thread.Sleep(30 - spent);
    }
  }
  /// <summary>Cắt thành bốn dải để hình đầu hiện dần, khỏi chờ cả khối lớn.</summary>
  static List<Rectangle> Whole(int w, int h) {
    List<Rectangle> l = new List<Rectangle>();
    int step = (h / 4 + 15) & ~15;
    for (int y = 0; y < h; y += step) l.Add(new Rectangle(0, y, w, Math.Min(step, h - y)));
    return l;
  }
  /// <summary>Chỉ lấy những ô khác hình trước, gộp các ô liền nhau.</summary>
  static List<Rectangle> Changed(IntPtr a, IntPtr b, int w, int h) {
    const int B = 64;
    List<Rectangle> l = new List<Rectangle>();
    int cols = (w + B - 1) / B, hit = 0, total = 0;
    for (int y = 0; y < h; y += B) {
      int bh = Math.Min(B, h - y), from = -1;
      for (int c = 0; c <= cols; c++) {
        bool diff = false;
        if (c < cols) {
          total++;
          int x = c * B, bytes = Math.Min(B, w - x) * 4;
          for (int i = 0; i < bh && !diff; i++) {
            int off = ((y + i) * w + x) * 4;
            diff = Win.memcmp(IntPtr.Add(a, off), IntPtr.Add(b, off), (UIntPtr)(uint)bytes) != 0;
          }
        }
        if (diff) { hit++; if (from < 0) from = c; continue; }
        if (from < 0) continue;
        Rectangle n = new Rectangle(from * B, y, Math.Min(c * B, w) - from * B, bh);
        from = -1;
        int up = l.FindIndex(delegate(Rectangle t) { return t.X == n.X && t.Width == n.Width && t.Bottom == n.Y; });
        if (up >= 0) l[up] = new Rectangle(n.X, l[up].Y, n.Width, l[up].Height + n.Height); else l.Add(n);
      }
    }
    return hit * 10 > total * 6 ? Whole(w, h) : l;
  }

  /// <summary>Chụp một tấm rồi thoát: một byte số màn hình, sau đó là ảnh. full thì giữ nguyên cỡ.</summary>
  static int Picture(int n, bool full) {
    if (Blocked()) return 3;
    Rectangle r = AreaOf(n);
    using (Bitmap b = new Bitmap(r.Width, r.Height, PixelFormat.Format24bppRgb))
    using (MemoryStream m = new MemoryStream()) {
      using (Graphics g = Graphics.FromImage(b)) {
        if (demo == null) g.CopyFromScreen(r.Location, Point.Empty, r.Size);
        else {
          DemoPaint(g, n, r.Width, r.Height);
        }
      }
      if (full) b.Save(m, ImageFormat.Png);
      else {
        int w = Math.Min(n == ALL ? 1920 : 1280, r.Width), h = Math.Max(1, r.Height * w / r.Width);
        ImageCodecInfo jpeg = Array.Find(ImageCodecInfo.GetImageEncoders(), delegate(ImageCodecInfo c) { return c.MimeType == "image/jpeg"; });
        using (Bitmap small = new Bitmap(w, h, PixelFormat.Format24bppRgb))
        using (EncoderParameters p = new EncoderParameters(1)) {
          using (Graphics g = Graphics.FromImage(small)) {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.DrawImage(b, 0, 0, w, h);
          }
          p.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 78L);
          small.Save(m, jpeg, p);
        }
      }
      output.WriteByte((byte)(demo != null ? 2 : Screen.AllScreens.Length));
      output.Write(m.GetBuffer(), 0, (int)m.Length);
      output.Flush();
    }
    return 0;
  }

  [STAThread]
  static void Main(string[] args) {
    try { Win.SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
    if (args.Length > 2 && args[0] == "--demo") { demo = new Bitmap(args[1]); demo.SetResolution(96, 96); demoLog = args[2]; }
    int pic = Array.IndexOf(args, "--pic");
    if (pic >= 0) {
      int code = 4;
      try { code = Picture(int.Parse(args[pic + 1]), args[pic + 2] == "full"); } catch (Exception e) { Console.Error.WriteLine(e.Message); }
      Environment.Exit(code);
    }
    notice = new Notice();
    IntPtr force = notice.Handle;
    Thread cap = new Thread(CaptureLoop);
    cap.IsBackground = true;
    cap.Start();
    Thread read = new Thread(delegate() {
      StreamReader lines = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII);
      string line;
      while ((line = lines.ReadLine()) != null) {
        try { Handle(line); } catch (Exception e) { Console.Error.WriteLine(e.Message); }
      }
      Release();
      Environment.Exit(0);
    });
    read.IsBackground = true;
    read.Start();
    Application.Run();
  }
}
