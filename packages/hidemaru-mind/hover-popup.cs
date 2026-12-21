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
    private readonly Label content = new Label
    {
        UseMnemonic = false,
        BackColor = SystemColors.Info,
        ForeColor = SystemColors.InfoText,
        Padding = new Padding(10, 7, 10, 7),
        Location = new Point(1, 1)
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
            Point? lastPoint = null;
            timer.Tick += delegate
            {
                if (!IsWindow(editor))
                {
                    context.ExitThread();
                    return;
                }

                var point = EditorPoint(editor, owner.Handle);
                if (point != lastPoint)
                {
                    if (!point.HasValue) popup.Hide();
                    lastPoint = point;
                    output.WriteLine(point.HasValue ? FormatPoint(point.Value) : "leave");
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
                    if (command == "hide") popup.Hide();
                    else if (pointPrefix != null && command.StartsWith(pointPrefix, StringComparison.Ordinal))
                        popup.Display(owner, point.Value, Uri.UnescapeDataString(command.Substring(pointPrefix.Length)));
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
        BackColor = SystemColors.ControlDark;
        Font = SystemFonts.MessageBoxFont;
        Controls.Add(content);
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    protected override CreateParams CreateParams
    {
        get
        {
            const int NoActivate = 0x08000000;
            const int ToolWindow = 0x00000080;
            var parameters = base.CreateParams;
            parameters.ExStyle |= NoActivate | ToolWindow;
            return parameters;
        }
    }

    private void Display(IWin32Window owner, Point anchor, string text)
    {
        var workArea = Screen.FromPoint(anchor).WorkingArea;
        const int gap = 18;
        content.Text = text;
        content.MaximumSize = new Size(Math.Min(640, workArea.Width - 2), workArea.Height - 2);
        content.Size = content.GetPreferredSize(content.MaximumSize);
        ClientSize = new Size(content.Width + 2, content.Height + 2);
        var left = Math.Max(workArea.Left, Math.Min(anchor.X + 8, workArea.Right - Width));
        var top = anchor.Y + gap + Height <= workArea.Bottom ? anchor.Y + gap : anchor.Y - gap - Height;
        Location = new Point(left, Math.Max(workArea.Top, top));
        if (!Visible) Show(owner);
    }

    private static Point? EditorPoint(IntPtr editor, IntPtr root)
    {
        if (GetForegroundWindow() != root || Control.MouseButtons != MouseButtons.None) return null;
        var point = Cursor.Position;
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
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr window);
    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr value);
}
