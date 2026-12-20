using System;
using System.Globalization;
using System.IO;
using System.Text;
using System.Windows.Forms;

internal static class FilePicker
{
    [STAThread]
    private static int Main(string[] args)
    {
        long handle;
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

    private sealed class EditorWindow : IWin32Window
    {
        public EditorWindow(long handle)
        {
            Handle = new IntPtr(handle);
        }

        public IntPtr Handle { get; private set; }
    }
}
