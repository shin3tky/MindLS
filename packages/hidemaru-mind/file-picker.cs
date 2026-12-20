using System;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class FilePicker
{
    [STAThread]
    private static int Main(string[] args)
    {
        long handle;
        if (args.Length >= 2 && args[0] == "--wait-for-editor")
        {
            if (!long.TryParse(args[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out handle))
                return 2;
            return WaitForEditor(new IntPtr(handle));
        }
        if (args.Length == 4 && args[0] == "--input-path")
        {
            if (!long.TryParse(args[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out handle))
                return 2;
            return InputPath(new EditorWindow(handle), args[2], args[3]);
        }
        if (args.Length != 4 || !long.TryParse(args[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out handle))
            return 2;

        // マクロからは末尾に区切りのあるフォルダーとファイル名を受け取る。
        var folder = args[1];
        var savedName = args[2];
        Application.EnableVisualStyles();
        using (var dialog = new OpenFileDialog
        {
            Title = "標準入力ファイルを選択",
            InitialDirectory = folder,
            FileName = File.Exists(folder + savedName) ? savedName : string.Empty,
            Filter = "すべてのファイル (*.*)|*.*",
            CheckFileExists = true,
            RestoreDirectory = true
        })
        {
            if (dialog.ShowDialog(new EditorWindow(handle)) != DialogResult.OK)
                return 1;

            File.WriteAllText(args[3], dialog.FileName, new UTF8Encoding(true));
            return 0;
        }
    }

    private static int InputPath(IWin32Window owner, string initialPath, string output)
    {
        Application.EnableVisualStyles();
        using (var dialog = new Form
        {
            Text = "標準入力ファイルのパスを確認・入力",
            StartPosition = FormStartPosition.CenterParent,
            FormBorderStyle = FormBorderStyle.FixedDialog,
            AutoSize = true,
            AutoSizeMode = AutoSizeMode.GrowAndShrink,
            AutoScaleMode = AutoScaleMode.Font,
            MaximizeBox = false,
            MinimizeBox = false
        })
        {
            var layout = new TableLayoutPanel
            {
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                ColumnCount = 1,
                Dock = DockStyle.Fill,
                Padding = new Padding(12)
            };
            var description = new Label
            {
                AutoSize = true,
                Text = "標準入力に使う UTF-8 ファイルのパスを入力してください。空欄は入力なしです。\r\n相対パスは .src のフォルダーが基準です。"
            };
            var input = new TextBox
            {
                AccessibleName = "標準入力ファイルのパス",
                Anchor = AnchorStyles.Left | AnchorStyles.Right,
                Text = initialPath,
                Width = 480
            };
            var buttons = new FlowLayoutPanel
            {
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                Anchor = AnchorStyles.Right
            };
            var accept = new Button { Text = "OK", DialogResult = DialogResult.OK };
            var cancel = new Button { Text = "キャンセル", DialogResult = DialogResult.Cancel };
            buttons.Controls.Add(accept);
            buttons.Controls.Add(cancel);
            layout.Controls.Add(description);
            layout.Controls.Add(input);
            layout.Controls.Add(buttons);
            dialog.Controls.Add(layout);
            dialog.AcceptButton = accept;
            dialog.CancelButton = cancel;
            dialog.ActiveControl = input;
            input.SelectAll();

            var result = dialog.ShowDialog(owner);
            File.WriteAllText(output, input.Text, new UTF8Encoding(true));
            return result == DialogResult.OK ? 0 : 1;
        }
    }

    private static int WaitForEditor(IntPtr editor)
    {
        const uint rootWindow = 2;
        var root = GetAncestor(editor, rootWindow);
        if (root == IntPtr.Zero)
            return 1;

        // Give the shell time to activate the new or existing Explorer window.
        Thread.Sleep(300);

        while (IsWindow(editor))
        {
            if (GetForegroundWindow() == root)
                return 0;
            Thread.Sleep(100);
        }
        return 1;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr GetAncestor(IntPtr window, uint flags);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindow(IntPtr window);

    private sealed class EditorWindow : IWin32Window
    {
        public EditorWindow(long handle)
        {
            Handle = new IntPtr(handle);
        }

        public IntPtr Handle { get; private set; }
    }
}
