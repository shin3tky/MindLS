using System;
using System.Collections.Concurrent;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal sealed class HoverPopup : Form
{
    private const int EditorTextPane = 100;
    private const int RootWindow = 2;
    private const int SampleInterval = 75;
    private event Action EscapePressed;
    private readonly TextBox content = new TextBox
    {
        AccessibleName = "Mind 定義プレビューの内容",
        Multiline = true,
        ReadOnly = true,
        HideSelection = false,
        BorderStyle = BorderStyle.None,
        BackColor = SystemColors.Info,
        ForeColor = SystemColors.InfoText,
        Location = new Point(10, 7)
    };

    [STAThread]
    private static int Main(string[] args)
    {
        long handle;
        if (args.Length != 1 || !long.TryParse(args[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out handle))
            return 2;

        var editor = new IntPtr(handle);
        if (!IsWindow(editor)) return 2;
        var owner = new WindowOwner(GetAncestor(editor, RootWindow));
        SetProcessDpiAwarenessContext(new IntPtr(-4)); // Per-monitor aware v2
        Application.EnableVisualStyles();

        var commands = new ConcurrentQueue<string>();
        var reader = new Thread(() => ReadCommands(commands)) { IsBackground = true };
        reader.Start();

        using (var context = new ApplicationContext())
        using (var popup = new HoverPopup())
        using (var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true })
        using (var timer = new System.Windows.Forms.Timer { Interval = SampleInterval })
        {
            var lastLocation = "leave";
            popup.EscapePressed += delegate
            {
                popup.Dismiss(owner);
                output.WriteLine("escape");
            };
            timer.Tick += delegate
            {
                if (!IsWindow(editor))
                {
                    context.ExitThread();
                    return;
                }

                var pointer = Cursor.Position;
                var foreground = GetForegroundWindow();
                var popupFocused = popup.Visible && foreground == popup.Handle;
                var active = popupFocused || foreground == owner.Handle;
                var overPopup = active && popup.Visible && (popup.Bounds.Contains(pointer) || popup.content.Capture);
                var point = active && !overPopup ? EditorPoint(editor, pointer) : null;
                var location = !active ? "inactive" : overPopup ? "popup" : point.HasValue ? FormatPoint(point.Value) : "leave";
                if (location != lastLocation)
                {
                    lastLocation = location;
                    output.WriteLine(location);
                }

                var pointPrefix = point.HasValue ? FormatPoint(point.Value) + " " : null;
                string command;
                while (commands.TryDequeue(out command))
                {
                    if (command == null)
                    {
                        context.ExitThread();
                        return;
                    }
                    if (command == "hide") popup.Dismiss(owner);
                    else if (pointPrefix != null && command.StartsWith(pointPrefix, StringComparison.Ordinal))
                    {
                        popup.Display(owner, point.Value, Uri.UnescapeDataString(command.Substring(pointPrefix.Length)));
                        output.WriteLine("shown");
                    }
                    else if (pointPrefix != null)
                        output.WriteLine("retry");
                }
            };
            timer.Start();
            Application.Run(context);
        }
        return 0;
    }

    private HoverPopup()
    {
        Text = "Mind 定義プレビュー";
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        BackColor = SystemColors.Info;
        Font = SystemFonts.MessageBoxFont;
        Controls.Add(content);
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    protected override bool ProcessCmdKey(ref Message message, Keys keyData)
    {
        var handler = EscapePressed;
        if (keyData != Keys.Escape || handler == null) return base.ProcessCmdKey(ref message, keyData);
        handler();
        return true;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        ControlPaint.DrawBorder(e.Graphics, ClientRectangle, SystemColors.ControlDark, ButtonBorderStyle.Solid);
    }

    private void Display(IWin32Window owner, Point anchor, string text)
    {
        var workArea = Screen.FromPoint(anchor).WorkingArea;
        const int gap = 18;
        content.Text = text.Replace("\r\n", "\n").Replace("\n", Environment.NewLine);
        content.Select(0, 0);
        var flags = TextFormatFlags.TextBoxControl | TextFormatFlags.NoPrefix | TextFormatFlags.WordBreak;
        var size = TextRenderer.MeasureText(content.Text, content.Font, new Size(Math.Min(620, workArea.Width - 20), 0), flags);
        var heightLimit = Math.Max(Font.Height, Math.Max(workArea.Bottom - anchor.Y, anchor.Y - workArea.Top) - gap - 14);
        content.ScrollBars = size.Height + 4 > heightLimit ? ScrollBars.Vertical : ScrollBars.None;
        content.Size = new Size(Math.Min(size.Width + 4, workArea.Width - 20), Math.Min(size.Height + 4, heightLimit));
        ClientSize = new Size(content.Width + 20, content.Height + 14);
        var left = Math.Max(workArea.Left, Math.Min(anchor.X + 8, workArea.Right - Width));
        var top = anchor.Y + gap + Height <= workArea.Bottom ? anchor.Y + gap : anchor.Y - gap - Height;
        Location = new Point(left, Math.Max(workArea.Top, top));
        if (!Visible) Show(owner);
    }

    private void Dismiss(IWin32Window owner)
    {
        var restoreFocus = Visible && GetForegroundWindow() == Handle;
        Hide();
        if (restoreFocus) SetForegroundWindow(owner.Handle);
    }

    private static Point? EditorPoint(IntPtr editor, Point point)
    {
        if (Control.MouseButtons != MouseButtons.None) return null;
        var hit = WindowFromPoint(point);
        if (!IsChild(editor, hit) || GetDlgCtrlID(hit) != EditorTextPane) return null;
        return point;
    }

    private static string FormatPoint(Point point)
    {
        return point.X.ToString(CultureInfo.InvariantCulture) + " " + point.Y.ToString(CultureInfo.InvariantCulture);
    }

    private static void ReadCommands(ConcurrentQueue<string> commands)
    {
        try
        {
            using (var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)))
            {
                string line;
                while ((line = input.ReadLine()) != null) commands.Enqueue(line);
            }
        }
        catch (IOException) { }
        finally { commands.Enqueue(null); }
    }

    private sealed class WindowOwner : IWin32Window
    {
        public WindowOwner(IntPtr handle) { Handle = handle; }
        public IntPtr Handle { get; private set; }
    }

    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsChild(IntPtr parent, IntPtr child);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr window, int flags);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr window);
    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr value);
}
