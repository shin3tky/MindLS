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
            return WaitForEditor(new IntPtr(handle), args.Length == 3 && args[2] == "explorer");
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

    private static int WaitForEditor(IntPtr editor, bool openedExplorer)
    {
        const uint rootWindow = 2;
        var root = GetAncestor(editor, rootWindow);
        if (root == IntPtr.Zero)
            return 1;

        if (openedExplorer)
        {
            // Give the shell time to activate the new or existing Explorer window.
            Thread.Sleep(300);
        }
        else if (GetForegroundWindow() == root)
        {
            // The popup was dismissed while the editor still had focus.
            return 1;
        }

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
