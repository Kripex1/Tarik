; Builds Tarik-Setup.exe. Installs for the current user, so no admin password is needed.
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
[Setup]
AppId={{7E3C1B52-5A0F-4C57-9D0B-3E1F6E2C9A41}
AppName=Tarik
AppVersion={#AppVersion}
AppPublisher=Kripex1
AppPublisherURL=https://github.com/Kripex1/Tarik
DefaultDirName={localappdata}\Programs\Tarik
DisableProgramGroupPage=yes
DisableDirPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\dist
OutputBaseFilename=Tarik-Setup
SetupIconFile=tarik.ico
UninstallDisplayIcon={app}\Tarik.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=force

[InstallDelete]
Type: filesandordirs; Name: "{app}\_internal"

[Files]
Source: "..\dist\Tarik\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Tasks]
Name: desktopicon; Description: "Add a shortcut to the desktop"

[Icons]
Name: "{autoprograms}\Tarik"; Filename: "{app}\Tarik.exe"
Name: "{autodesktop}\Tarik"; Filename: "{app}\Tarik.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\Tarik.exe"; Description: "Open Tarik"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{localappdata}\TarikData"
