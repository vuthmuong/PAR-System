$shortcutName = "PAR Loan System.lnk"
$targetPath = "wscript.exe"
$arguments = '"D:\Code PAR\launch.vbs"'
$workingDir = "D:\Code PAR"
$iconPath = "D:\Code PAR\par_icon.ico"
$desc = "PAR Loan Management System"

$desktopFolders = @(
    [System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::Desktop),
    "C:\Users\Dell\OneDrive\Desktop",
    "C:\Users\Dell\Desktop"
) | Select-Object -Unique

$sh = New-Object -ComObject WScript.Shell

foreach ($folder in $desktopFolders) {
    if (Test-Path $folder) {
        $lnkPath = Join-Path $folder $shortcutName
        $shortcut = $sh.CreateShortcut($lnkPath)
        $shortcut.TargetPath = $targetPath
        $shortcut.Arguments = $arguments
        $shortcut.WorkingDirectory = $workingDir
        $shortcut.Description = $desc
        if (Test-Path $iconPath) {
            $shortcut.IconLocation = "$iconPath,0"
        }
        $shortcut.Save()
        Write-Output "Created silent shortcut at: $lnkPath"
    }
}
