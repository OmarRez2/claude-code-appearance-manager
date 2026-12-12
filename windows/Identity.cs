using System;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;

// Explorer matches the process and both links by the same version-independent ID.
internal static class Identity {
    internal const string Id = "OmarRez2.ClaudeCode.AppearanceManager";
    internal const string Name = "Claude Code Appearance Manager";
    [DllImport("shell32.dll", CharSet=CharSet.Unicode, PreserveSig=false)]
    internal static extern void SetCurrentProcessExplicitAppUserModelID(string id);
    [DllImport("shell32.dll", PreserveSig=false)]
    internal static extern void GetCurrentProcessExplicitAppUserModelID([MarshalAs(UnmanagedType.LPWStr)] out string id);
    [StructLayout(LayoutKind.Sequential, Pack=4)]
    struct Key { public Guid Format; public uint Number; }
    [StructLayout(LayoutKind.Explicit, Size=24)]
    struct Value {
        [FieldOffset(0)] public ushort Type;
        [FieldOffset(8)] public IntPtr Text;
    }
    [ComImport, Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface Store {
        void GetCount(out uint n);
        void GetAt(uint i, out Key key);
        void GetValue(ref Key key, out Value value);
        void SetValue(ref Key key, ref Value value);
        void Commit();
    }
    [DllImport("shell32.dll", CharSet=CharSet.Unicode, PreserveSig=false)]
    static extern void SHGetPropertyStoreFromParsingName(string file, IntPtr ctx, uint flags, ref Guid iid, out Store store);
    [DllImport("ole32.dll")]
    static extern int PropVariantClear(ref Value value);

    static string Property(string file, bool write) {
        Guid iid = typeof(Store).GUID;
        Key key = new Key {Format=new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"),Number=5};
        Store store;
        SHGetPropertyStoreFromParsingName(file,IntPtr.Zero,write ? 2u : 0u,ref iid,out store);
        Value v = new Value();
        try {
            if (write) {
                v.Type=31;
                v.Text=Marshal.StringToCoTaskMemUni(Id);
                store.SetValue(ref key,ref v);
                store.Commit();
                return Id;
            }
            store.GetValue(ref key,out v);
            return v.Type==31 ? Marshal.PtrToStringUni(v.Text) : null;
        } finally {
            PropVariantClear(ref v);
            Marshal.FinalReleaseComObject(store);
        }
    }
    // Explorer can expand an 8.3 target while retaining the short icon path.
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern uint GetLongPathName(string path, StringBuilder buffer, uint size);
    static string Expanded(string path) {
        var buffer=new StringBuilder(32768);
        uint length=GetLongPathName(path,buffer,(uint)buffer.Capacity);
        return length>0 && length<buffer.Capacity ? buffer.ToString() : path;
    }

    internal static void Link(string action, string folder) {
        string file=Path.Combine(folder,Name+".lnk");
        string exe=Expanded(Application.ExecutablePath);
        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic link=shell.CreateShortcut(file);
        if (File.Exists(file)) {
            if ((File.GetAttributes(file)&FileAttributes.ReparsePoint)!=0) throw new IOException("Linked shortcut path");
            bool same=String.Equals(Expanded((string)link.TargetPath),exe,StringComparison.OrdinalIgnoreCase);
            string legacy=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),@".claude\appearance-manager\launch.vbs");
            bool old=String.Equals(Path.GetFileName(link.TargetPath),"wscript.exe",StringComparison.OrdinalIgnoreCase)
                && String.Equals(link.Arguments.Trim('"'),legacy,StringComparison.OrdinalIgnoreCase);
            if (action=="remove") {
                if (same && Property(file,false)==Id) File.Delete(file);
                return;
            }
            if (action=="check") {
                if (!same) throw new IOException("Shortcut executable mismatch");
                if (link.Arguments!="") throw new IOException("Unexpected shortcut arguments");
                if (Property(file,false)!=Id) throw new IOException("Shortcut AppUserModelID mismatch");
                string icon=link.IconLocation;
                int comma=icon.LastIndexOf(',');
                if (comma<1 || icon.Substring(comma+1).Trim()!="0" ||
                    !String.Equals(Expanded(icon.Substring(0,comma).Trim('"')),exe,StringComparison.OrdinalIgnoreCase))
                    throw new IOException("Shortcut icon mismatch");
                return;
            }
            if (!same && !old) throw new IOException("Existing shortcut has another target");
        } else if (action=="check") throw new IOException("Missing shortcut");
        else if (action=="remove") return;
        Directory.CreateDirectory(folder);
        link.TargetPath=exe;
        link.Arguments="";
        link.Description=Name;
        link.IconLocation=exe+",0";
        link.WorkingDirectory=Path.GetDirectoryName(exe);
        link.WindowStyle=1;
        link.Save();
        Property(file,true);
        if (Property(file,false)!=Id) throw new IOException("Shortcut identity not saved");
    }
}
