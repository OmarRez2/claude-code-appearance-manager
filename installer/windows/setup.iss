; Per-user Windows installer for Claude Code Appearance Manager (Inno Setup 6.4+ / 7).
; Built by tools/build.py windows-installer, which passes AppVersion, Arch (x64|arm64), Payload and OutputDir.
; No administrator rights, no services, no machine-wide changes, and no changes to Claude Code settings on install.

#define AppName "Claude Code Appearance Manager"
#define AppExe "Claude Code Appearance Manager.exe"
#define AUMID "OmarRez2.ClaudeCode.AppearanceManager"
#ifndef AppVersion
  #error AppVersion is required
#endif
#ifndef Arch
  #define Arch "x64"
#endif
#ifndef Payload
  #error Payload is required
#endif
#ifndef OutputDir
  #define OutputDir "..\..\dist"
#endif
#ifdef TestIdentity
  ; Isolated identity for automated install tests: separate uninstall entry, folder and shortcut names.
  #define Id "0A54AC90-2678-4856-A301-84091A363C7C"
  #define Shown AppName + " (Test)"
  #define Suffix "-test"
#else
  #define Id "3BEE0FBB-2281-4F28-865E-8E1F5C4937E3"
  #define Shown AppName
  #define Suffix ""
#endif

[Setup]
AppId={{{#Id}}
AppName={#Shown}
AppVersion={#AppVersion}
AppVerName={#Shown} {#AppVersion}
AppPublisher=OmarRez2
AppPublisherURL=https://github.com/OmarRez2/claude-code-appearance-manager
AppSupportURL=https://github.com/OmarRez2/claude-code-appearance-manager/issues
AppUpdatesURL=https://github.com/OmarRez2/claude-code-appearance-manager/releases
AppCopyright=MIT License
VersionInfoVersion={#AppVersion}.0
VersionInfoProductName={#AppName}
DefaultDirName={autopf}\{#Shown}
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=lowest
#if Arch == "arm64"
ArchitecturesAllowed=arm64
ArchitecturesInstallIn64BitMode=arm64
#else
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
#endif
MinVersion=10.0.17763
OutputDir={#OutputDir}
OutputBaseFilename=claude-code-appearance-manager-{#AppVersion}-windows-{#Arch}-setup{#Suffix}
SetupIconFile={#Payload}\icon.ico
UninstallDisplayIcon={app}\native\{#AppExe}
UninstallDisplayName={#Shown}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
; The running window holds this mutex; Setup asks the user to close it instead of replacing files in use.
#ifndef TestIdentity
AppMutex=OmarRez2.ClaudeCode.AppearanceManager.Running
#endif
CloseApplications=yes
RestartApplications=no
SetupLogging=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

; Upgrade only files owned by this package. Never clear a user-selected directory.
[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
#ifdef TestIdentity
; Tests never touch the real Start menu or desktop.
Name: "{app}\test-links\{#Shown}"; Filename: "{app}\native\{#AppExe}"; WorkingDir: "{app}"; AppUserModelID: "{#AUMID}"
#else
Name: "{autoprograms}\{#Shown}"; Filename: "{app}\native\{#AppExe}"; WorkingDir: "{app}"; AppUserModelID: "{#AUMID}"; Comment: "Design the Claude Code status line and theme"
Name: "{autodesktop}\{#Shown}"; Filename: "{app}\native\{#AppExe}"; WorkingDir: "{app}"; AppUserModelID: "{#AUMID}"; Tasks: desktopicon
#endif

[Run]
Filename: "{app}\native\{#AppExe}"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent

#ifndef TestIdentity
[UninstallDelete]
; Browser cache of the window only. Preferences, backups, themes and the runtime a status line may use are kept.
Type: filesandordirs; Name: "{localappdata}\ClaudeCodeAppearanceManager\webview2"
#endif

[Code]
const
  WebView2Key = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';

function HasVersion(Root: Integer; Key: String): Boolean;
var V: String;
begin
  Result := RegQueryStringValue(Root, Key, 'pv', V) and (V <> '') and (V <> '0.0.0.0');
end;

function WebView2Installed: Boolean;
begin
  Result := HasVersion(HKLM32, 'SOFTWARE\' + WebView2Key) or HasVersion(HKLM64, 'SOFTWARE\' + WebView2Key)
    or HasVersion(HKCU, 'Software\' + WebView2Key);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var Code: Integer;
begin
  if (CurStep = ssPostInstall) and not WizardSilent and not WebView2Installed then
    // Nothing is downloaded or installed without the user's choice.
    if MsgBox('This app shows its window with the Microsoft Edge WebView2 Runtime, which was not found.' + #13#10#13#10 +
              'Windows 11 includes it. Open Microsoft''s download page now?', mbConfirmation, MB_YESNO) = IDYES then
      ShellExec('open', 'https://developer.microsoft.com/microsoft-edge/webview2/', '', '', SW_SHOWNORMAL, ewNoWait, Code);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var Code: Integer; Node, Script: String;
begin
  if (CurUninstallStep <> usUninstall) or UninstallSilent then exit;
  Node := ExpandConstant('{app}\runtime\node.exe');
  Script := ExpandConstant('{app}\setup.js');
  if not (FileExists(Node) and FileExists(Script)) then exit;
  // Exit code 10: Claude Code uses this manager's status line and the earlier one can be restored.
  if Exec(Node, '"' + Script + '" uninstall-check', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 10) then
    if MsgBox('Claude Code still uses this app''s status line.' + #13#10#13#10 +
              'Yes: restore the status line you had before connecting.' + #13#10 +
              'No: keep it. It keeps working after uninstalling, because it runs from per-user copies.',
              mbConfirmation, MB_YESNO) = IDYES then
      if not Exec(Node, '"' + Script + '" disconnect', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Code) or (Code <> 0) then
        MsgBox('The status line could not be restored automatically, probably because Claude Code settings were changed since. Your settings were left unchanged.', mbInformation, MB_OK);
end;
