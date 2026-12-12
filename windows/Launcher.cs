using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle(Identity.Name)]
[assembly: AssemblyProduct(Identity.Name)]
[assembly: AssemblyCompany("OmarRez2")]
[assembly: AssemblyVersion("1.0.1.0")]

internal sealed class Launcher : Form {
    readonly WebView2 view=new WebView2();
    readonly Process server=new Process();
    readonly string app=Directory.GetParent(Application.StartupPath).FullName;
    readonly System.Windows.Forms.Timer poll=new System.Windows.Forms.Timer {Interval=250};
    bool closing, checking, started;
    readonly bool diagnostic;
    static int result;
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();

    [STAThread]
    static int Main(string[] args) {
        try {
            Identity.SetCurrentProcessExplicitAppUserModelID(Identity.Id);
            string current;
            Identity.GetCurrentProcessExplicitAppUserModelID(out current);
            if (current!=Identity.Id) throw new Exception("Cannot set application identity.");
            if (args.Length==2 && (args[0]=="install" || args[0]=="check" || args[0]=="remove")) {
                string folder=args[1];
                if (folder=="DesktopDirectory" || folder=="Programs")
                    folder=Environment.GetFolderPath((Environment.SpecialFolder)Enum.Parse(typeof(Environment.SpecialFolder),folder));
                if (!Path.IsPathRooted(folder)) return 1;
                Identity.Link(args[0],folder);
                return 0;
            }
            bool test=args.Length==1 && args[0]=="--self-test";
            if (test) result=2;
            SetProcessDPIAware();
            bool first;
            using (var signal=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\"+Identity.Id,out first)) {
                if (!first) { signal.Set(); return result; }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new Launcher(signal,test));
            }
            return result;
        } catch(Exception e) {
            if (args.Length==0) MessageBox.Show(e.Message,Identity.Name);
            else Console.Error.WriteLine(e.Message);
            return 1;
        }
    }

    Launcher(EventWaitHandle signal, bool test) {
        diagnostic=test;
        Text=Identity.Name;
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor=Color.FromArgb(13,14,17);
        StartPosition=FormStartPosition.CenterScreen;
        var size=Screen.PrimaryScreen.WorkingArea.Size;
        Size=new Size(Math.Min(1560,size.Width),Math.Min(980,size.Height));
        MinimumSize=new Size(640,480);
        view.Dock=DockStyle.Fill;
        view.DefaultBackgroundColor=BackColor;
        Controls.Add(view);
        poll.Tick+=delegate {
            if (signal.WaitOne(0)) {
                if (WindowState==FormWindowState.Minimized) WindowState=FormWindowState.Normal;
                Activate();
            }
            if (started && server.HasExited && !closing) { closing=true; Close(); }
        };
        Shown+=Open;
        FormClosing+=Confirm;
        FormClosed+=delegate {
            poll.Stop();
            if (started && !server.HasExited) server.StandardInput.Close();
            server.Dispose();
        };
    }

    async void Open(object sender,EventArgs args) {
        try {
            var node=Path.Combine(Directory.GetParent(app).FullName,"node-path.txt");
            var exe=File.Exists(node) ? File.ReadAllText(node).Trim() : "node.exe";
            server.StartInfo=new ProcessStartInfo(exe,"server.js --no-open --native") {
                WorkingDirectory=app,UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true
            };
            server.StartInfo.EnvironmentVariables["CLAUDE_CONFIG_DIR"]=Directory.GetParent(Directory.GetParent(app).FullName).FullName;
            server.Start();
            started=true;
            var line=server.StandardOutput.ReadLineAsync();
            if (await Task.WhenAny(line,Task.Delay(15000))!=line) throw new Exception("Local server startup timed out.");
            string url=await line;
            if (url==null || !Regex.IsMatch(url,@"^http://127\.0\.0\.1:[0-9]{1,5}/#[0-9a-f]{48}$"))
                throw new Exception("Cannot start the local server. Close any other manager and check the Node installation.");
            string origin=new Uri(url).GetLeftPart(UriPartial.Authority);
            string profile=Path.Combine(Directory.GetParent(app).FullName,"webview2");
            var environment=await CoreWebView2Environment.CreateAsync(null,profile);
            await view.EnsureCoreWebView2Async(environment);
            var web=view.CoreWebView2;
            web.Settings.AreDevToolsEnabled=false;
            web.Settings.AreDefaultContextMenusEnabled=false;
            web.Settings.AreBrowserAcceleratorKeysEnabled=false;
            web.Settings.IsStatusBarEnabled=false;
            web.Settings.IsPasswordAutosaveEnabled=false;
            web.Settings.IsGeneralAutofillEnabled=false;
            web.NewWindowRequested+=(s,e)=>e.Handled=true;
            web.NavigationStarting+=(s,e)=>e.Cancel=!e.Uri.StartsWith(origin+"/",StringComparison.Ordinal);
            web.PermissionRequested+=(s,e)=>e.State=CoreWebView2PermissionState.Deny;
            web.WindowCloseRequested+=(s,e)=>Close();
            if (diagnostic) {
                web.NavigationCompleted+=async (s,e)=>{
                    // Inspect only readiness flags. Never log the local URL or editor data.
                    try {
                        for (int attempt=0;attempt<80 && !closing;attempt++) {
                            string ready=await web.ExecuteScriptAsync("!!document.querySelector('#termBody .line') && !!document.querySelector('#tabs button') && location.hash===''");
                            if (ready=="true" && Icon!=null && Text==Identity.Name && ShowInTaskbar) {
                                result=0;
                                break;
                            }
                            await Task.Delay(125);
                        }
                    } finally { closing=true; Close(); }
                };
            }
            web.Navigate(url);
            poll.Start();
        } catch(Exception e) {
            if (IsDisposed) return;
            if (diagnostic) Console.Error.WriteLine(e.Message);
            else MessageBox.Show(this,e.Message+"\nCheck Node.js and Microsoft WebView2 Runtime. Browser fallback: node setup.js start --no-open",Identity.Name);
            closing=true;
            Close();
        }
    }

    async void Confirm(object sender,FormClosingEventArgs e) {
        if (closing || view.CoreWebView2==null || e.CloseReason==CloseReason.WindowsShutDown) return;
        e.Cancel=true;
        if (checking) return;
        checking=true;
        try {
            var dirty=await view.CoreWebView2.ExecuteScriptAsync("typeof cfg!=='undefined' && !!cfg && JSON.stringify(cfg)!==appliedJSON && undoStack.length>0");
            if (dirty=="true" && MessageBox.Show(this,"Close and discard unapplied edits?",Text,MessageBoxButtons.YesNo)!=DialogResult.Yes) return;
        } catch(InvalidOperationException) { }
        finally { checking=false; }
        closing=true;
        Close();
    }
}
