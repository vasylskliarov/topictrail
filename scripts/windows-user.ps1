# Only for the opt-in Windows Server job on a fresh GitHub-hosted runner.
$ErrorActionPreference = 'Stop'
if ($env:TT_RUNNER_TYPE -ne 'github-hosted' -or $env:GITHUB_EVENT_NAME -ne 'workflow_dispatch' -or
    $env:RUNNER_OS -ne 'Windows' -or $env:GITHUB_REPOSITORY -ne 'vasylskliarov/topictrail') {
    throw 'Refusing to create a test account outside the disposable Windows job.'
}

$name = 'tt' + [guid]::NewGuid().ToString('N').Substring(0, 14)
$stage = Join-Path $env:PUBLIC $name
$python = (Get-Command python.exe -CommandType Application | Select-Object -First 1).Source
$user = $null
$password = [Security.SecureString]::new()
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
try {
    # Fresh process-local credential. No external secrets, command-line password
    # or saved credentials. The account gets only membership in local Users.
    $bytes = New-Object byte[] 40
    $rng.GetBytes($bytes)
    $alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+-'
    foreach ($c in 'Aa9!'.ToCharArray()) { $password.AppendChar($c) }
    foreach ($b in $bytes) { $password.AppendChar($alphabet[$b -band 63]) }
    [array]::Clear($bytes, 0, $bytes.Length)
    $password.MakeReadOnly()
    $user = New-LocalUser -Name $name -Password $password -AccountExpires (Get-Date).AddHours(1)
    $users = Get-LocalGroup -SID 'S-1-5-32-545'
    if (-not (Get-LocalGroupMember -Group $users | Where-Object { $_.SID.Value -eq $user.SID.Value })) {
        Add-LocalGroupMember -Group $users -Member $user
    }
    $credential = [Management.Automation.PSCredential]::new("$env:COMPUTERNAME\$name", $password)
    New-Item -ItemType Directory -Path "$stage\scripts" -Force | Out-Null
    Copy-Item main.go -Destination $stage
    Copy-Item scripts\smoke.py,scripts\windows_token.py -Destination "$stage\scripts"
    Copy-Item bin\packages\SHA256SUMS,bin\packages\*-windows-amd64.zip -Destination $stage
    $options = @{
        FilePath = $python
        ArgumentList = @('-B', 'scripts\smoke.py', '.', '--expected-sid', $user.SID.Value)
        WorkingDirectory = $stage
        Credential = $credential
        LoadUserProfile = $true
        UseNewEnvironment = $true
        PassThru = $true
        Wait = $true
    }
    $child = Start-Process @options
    if ($child.ExitCode -ne 0) { throw "Unprivileged archive test failed ($($child.ExitCode))." }
    Write-Host 'Verified separate Windows user, isAdmin=false, no linked elevation token, ZIP SHA-256 and demo HTTP responses.'
} finally {
    $rng.Dispose()
    $password.Dispose()
    if ($null -ne $user) { Remove-LocalUser -SID $user.SID }
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}
