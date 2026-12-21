// RouenWindow: Rouen's own window on Windows (dev/design/windows-window.md, 2.1.5-t1). Rouen's pages from the server it
// runs, drawn by WebView2, in a window titled Rouen with no address bar.
//
// Started by lib/windows-window.js with:
//   --url <page>     Rouen's page, http://localhost:<PORT>/
//   --data <dir>     WebView2's own folder (its cache, the pages' storage), outside the install that updates overlay
//   --state <file>   where the window's size and place are kept between runs
//   --pid <n>        the process holding Rouen's console: the window closes when it ends
//   --pid-exe <file> that process's executable: watched only while the process is that program, so that a number
//                    Windows has since given to another process (a console.pid left from an earlier run) is not
// Run from a copy outside the install (lib/windows-window.js stageProgram), so that a window open never holds a file an
// update overlays. Exits 0 when closed, 2 on arguments it does not know, 3 when WebView2 is not on this computer or
// cannot start, or on any fault: the bootstrap then opens the browser, as it did before the window.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace RouenWindow
{
    /// <summary>What the window was started with.</summary>
    internal sealed class Options
    {
        public Uri Url;
        public string Data;
        public string State;
        public int Pid;
        public string PidExe;

        /// <summary>The arguments, or null when one is unknown, has no value, or the page or folder is missing.</summary>
        public static Options Parse(string[] args)
        {
            var o = new Options();
            for (int i = 0; i < args.Length; i += 2)
            {
                if (i + 1 >= args.Length) return null;
                string v = args[i + 1];
                switch (args[i])
                {
                    case "--url":
                        if (!Uri.TryCreate(v, UriKind.Absolute, out o.Url)) return null;
                        break;
                    case "--data":
                        o.Data = v;
                        break;
                    case "--state":
                        o.State = v;
                        break;
                    case "--pid":
                        if (!int.TryParse(v, NumberStyles.None, CultureInfo.InvariantCulture, out o.Pid)) return null;
                        break;
                    case "--pid-exe":
                        o.PidExe = v;
                        break;
                    default:
                        return null;
                }
            }
            bool web = o.Url != null && (o.Url.Scheme == Uri.UriSchemeHttp || o.Url.Scheme == Uri.UriSchemeHttps);
            return web && !string.IsNullOrEmpty(o.Data) ? o : null;
        }
    }

    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            Options o = Options.Parse(args);
            if (o == null) return 2;
            try
            {
                if (!HasWebView2()) return 3;
                // A fault anywhere ends the window with 3, and the bootstrap opens the browser: no Windows Forms error box.
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                var form = new RouenForm(o);
                Application.Run(form);
                return form.Failed ? 3 : 0;
            }
            catch (Exception)
            {
                return 3;
            }
        }

        /// <summary>Whether WebView2 is on this computer: the package names its version, or throws when there is none.</summary>
        private static bool HasWebView2()
        {
            try
            {
                return !string.IsNullOrEmpty(CoreWebView2Environment.GetAvailableBrowserVersionString());
            }
            catch (WebView2RuntimeNotFoundException)
            {
                return false;
            }
        }
    }

    /// <summary>The window: one WebView2 filling it.</summary>
    internal sealed class RouenForm : Form
    {
        /// <summary>Rouen's dark background (public/style.css --bg), shown until the page paints.</summary>
        private static readonly Color Background = Color.FromArgb(0x17, 0x19, 0x1c);
        /// <summary>How long after the server could not be reached the page is asked for again.</summary>
        private const int AgainMs = 2000;

        private readonly Options o;
        private readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill };
        private readonly Timer again = new Timer { Interval = AgainMs };
        private Process console;
        private bool closing;
        private FormWindowState shown = FormWindowState.Normal;

        /// <summary>WebView2 could not start here: the bootstrap opens the browser instead.</summary>
        public bool Failed { get; private set; }

        public RouenForm(Options o)
        {
            this.o = o;
            Text = "Rouen";
            BackColor = Background;
            web.DefaultBackgroundColor = Background;
            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch (Exception)
            {
                // Windows' own icon instead: the window works the same without Rouen's.
            }
            StartPosition = FormStartPosition.Manual;
            Place.Restore(this, o.State);
            Controls.Add(web);
            again.Tick += (s, e) =>
            {
                again.Stop();
                if (web.CoreWebView2 != null) web.CoreWebView2.Navigate(o.Url.AbsoluteUri);
            };
            // Kept as it moves, not only as it closes: Windows ending it (a shutdown, the console's process killed) runs
            // no close.
            ResizeEnd += (s, e) => Place.Keep(this, o.State);
            SizeChanged += (s, e) =>
            {
                if (WindowState == shown) return;
                shown = WindowState;
                if (shown != FormWindowState.Minimized) Place.Keep(this, o.State);
            };
        }

        protected override async void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            if (!WatchConsole()) return;
            try
            {
                Directory.CreateDirectory(o.Data);
                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, o.Data);
                await web.EnsureCoreWebView2Async(env);
            }
            catch (Exception)
            {
                // Closed while WebView2 was starting: nothing failed, and no browser should open.
                if (IsDisposed || closing) return;
                Failed = true;
                Close();
                return;
            }
            if (IsDisposed || closing) return;
            Ready();
            CoreWebView2 core = web.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            // A new window or tab for another site: the default browser, as a link from an app does.
            core.NewWindowRequested += (s, ev) =>
            {
                if (!Web(ev.Uri)) return;
                ev.Handled = true;
                Outside(ev.Uri);
            };
            // The page itself going to another site: that site in the default browser, Rouen staying here.
            core.NavigationStarting += (s, ev) =>
            {
                if (!Web(ev.Uri) || SameSite(ev.Uri)) return;
                ev.Cancel = true;
                Outside(ev.Uri);
            };
            // The server not answering (starting, restarting after an update): asked again in a moment.
            core.NavigationCompleted += (s, ev) =>
            {
                if (!ev.IsSuccess && Unreachable(ev.WebErrorStatus)) again.Start();
            };
            core.Navigate(o.Url.AbsoluteUri);
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            closing = true;
            Place.Keep(this, o.State);
            base.OnFormClosing(e);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                again.Dispose();
                if (console != null) console.Dispose();
            }
            base.Dispose(disposing);
        }

        /// <summary>
        /// Says the window is up, one line on the output the bootstrap reads: a second Rouen.exe waits for it before it
        /// ends, so that a window failing to start still gets the browser.
        /// </summary>
        private static void Ready()
        {
            try
            {
                Console.Out.WriteLine("ready");
                Console.Out.Flush();
            }
            catch (Exception)
            {
                // Nobody reading (the first Rouen.exe stopped reading once told): nothing waits on it.
            }
        }

        /// <summary>
        /// Closes the window when the process holding Rouen's console ends: false when it has already, and the window
        /// closes before it shows anything.
        /// </summary>
        private bool WatchConsole()
        {
            if (o.Pid <= 0) return true;
            try
            {
                console = Process.GetProcessById(o.Pid);
                if (!string.IsNullOrEmpty(o.PidExe) && !SameFile(console.MainModule.FileName, o.PidExe))
                {
                    // Another program has that number now: not Rouen's console, so not watched.
                    console.Dispose();
                    console = null;
                    return true;
                }
                console.EnableRaisingEvents = true;
                console.Exited += (s, e) =>
                {
                    try
                    {
                        if (!IsDisposed) BeginInvoke(new Action(Close));
                    }
                    catch (InvalidOperationException)
                    {
                        // The window is already closing: nothing left to close.
                    }
                };
                if (console.HasExited)
                {
                    BeginInvoke(new Action(Close));
                    return false;
                }
            }
            catch (Exception)
            {
                // Not running (a console.pid left from an earlier run), or not ours to watch: the window stays until it
                // is closed, as a browser tab does.
                console = null;
            }
            return true;
        }

        private static bool SameFile(string a, string b)
        {
            return string.Equals(Path.GetFullPath(a), Path.GetFullPath(b), StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>An address the default browser opens: http, https or mailto.</summary>
        private static bool Web(string uri)
        {
            Uri u;
            if (!Uri.TryCreate(uri, UriKind.Absolute, out u)) return false;
            return u.Scheme == Uri.UriSchemeHttp || u.Scheme == Uri.UriSchemeHttps || u.Scheme == Uri.UriSchemeMailto;
        }

        /// <summary>Rouen's own address: the same scheme, host and port as the page it was started with.</summary>
        private bool SameSite(string uri)
        {
            Uri u;
            if (!Uri.TryCreate(uri, UriKind.Absolute, out u)) return false;
            return u.Scheme == o.Url.Scheme && string.Equals(u.Host, o.Url.Host, StringComparison.OrdinalIgnoreCase) && u.Port == o.Url.Port;
        }

        private static void Outside(string uri)
        {
            try
            {
                Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true });
            }
            catch (Exception)
            {
                // No browser set for it: the link does nothing, as one that fails to open in a browser shows nothing.
            }
        }

        /// <summary>Errors that mean the server is not answering yet, rather than a page that is wrong.</summary>
        private static bool Unreachable(CoreWebView2WebErrorStatus status)
        {
            switch (status)
            {
                case CoreWebView2WebErrorStatus.CannotConnect:
                case CoreWebView2WebErrorStatus.ConnectionAborted:
                case CoreWebView2WebErrorStatus.ConnectionReset:
                case CoreWebView2WebErrorStatus.Disconnected:
                case CoreWebView2WebErrorStatus.ServerUnreachable:
                case CoreWebView2WebErrorStatus.Timeout:
                    return true;
                default:
                    return false;
            }
        }
    }

    /// <summary>The window's size and place between runs: one line, "x y width height maximised", in pixels.</summary>
    internal static class Place
    {
        /// <summary>The kept place when it is still on a screen, else a window of 1280 by 860 at 100 % in the middle.</summary>
        public static void Restore(Form f, string file)
        {
            Rectangle main = Screen.PrimaryScreen.WorkingArea;
            float scale = f.DeviceDpi / 96f;
            int w = Math.Min((int)(1280 * scale), main.Width * 9 / 10), h = Math.Min((int)(860 * scale), main.Height * 9 / 10);
            f.Bounds = new Rectangle(main.Left + (main.Width - w) / 2, main.Top + (main.Height - h) / 2, w, h);
            f.MinimumSize = new Size((int)(360 * scale), (int)(480 * scale));
            if (string.IsNullOrEmpty(file)) return;
            string[] p;
            try
            {
                p = File.ReadAllText(file).Trim().Split(' ');
            }
            catch (Exception)
            {
                return; // none kept yet, or unreadable: the default place
            }
            int x, y, kw, kh;
            if (p.Length != 5 || !Int(p[0], out x) || !Int(p[1], out y) || !Int(p[2], out kw) || !Int(p[3], out kh)) return;
            var kept = new Rectangle(x, y, kw, kh);
            if (kw < 200 || kh < 200 || !OnAScreen(kept)) return;
            f.Bounds = kept;
            if (p[4] == "1") f.WindowState = FormWindowState.Maximized;
        }

        /// <summary>Keeps the window's place: its place before it was maximised or minimised, and whether it is maximised.</summary>
        public static void Keep(Form f, string file)
        {
            if (string.IsNullOrEmpty(file)) return;
            Rectangle r = f.WindowState == FormWindowState.Normal ? f.Bounds : f.RestoreBounds;
            int max = f.WindowState == FormWindowState.Maximized ? 1 : 0;
            try
            {
                File.WriteAllText(file, string.Format(CultureInfo.InvariantCulture, "{0} {1} {2} {3} {4}", r.X, r.Y, r.Width, r.Height, max));
            }
            catch (Exception)
            {
                // Not kept: the next window opens at the default place, and nothing else is lost.
            }
        }

        private static bool Int(string s, out int n)
        {
            return int.TryParse(s, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out n);
        }

        /// <summary>Whether enough of the place is on a screen to take hold of: a screen unplugged since leaves none.</summary>
        private static bool OnAScreen(Rectangle r)
        {
            foreach (Screen s in Screen.AllScreens)
            {
                Rectangle i = Rectangle.Intersect(s.WorkingArea, r);
                if (i.Width >= 100 && i.Height >= 100) return true;
            }
            return false;
        }
    }
}
