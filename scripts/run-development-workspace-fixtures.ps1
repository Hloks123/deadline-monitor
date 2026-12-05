param([switch] $ResetPasswords, [switch] $Acceptance)

$ErrorActionPreference = 'Stop'
if ($ResetPasswords -and $Acceptance) {
    throw 'Choose either password reset or acceptance, not both.'
}

function Test-FixturePassword {
    param([string] $Password)

    $characterCount = [regex]::Matches($Password, '[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S]').Count
    return $characterCount -ge 14 -and
        $Password -cmatch '[A-Z]' -and
        $Password -cmatch '[a-z]' -and
        $Password -cmatch '[0-9]' -and
        $Password -cmatch '[^A-Za-z0-9\s]' -and
        -not $Password.Contains([char] 0)
}

$repositoryRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')).TrimEnd('\')
$currentDirectory = [System.IO.Path]::GetFullPath($PWD.ProviderPath).TrimEnd('\')
if (-not [string]::Equals($currentDirectory, $repositoryRoot, [StringComparison]::OrdinalIgnoreCase) -or
    -not (Test-Path -LiteralPath (Join-Path $repositoryRoot '.git')) -or
    -not (Test-Path -LiteralPath (Join-Path $repositoryRoot 'scripts\setup-development-workspace-fixtures.mjs'))) {
    throw 'Run this launcher from the Deadline Monitor repository root.'
}

$fixtures = @(
    @{ Label = 'Test Administrator'; Variable = 'DM_TEST_ADMIN_PASSWORD' }
    @{ Label = 'Test Workspace Manager'; Variable = 'DM_TEST_MANAGER_PASSWORD' }
    @{ Label = 'Test Workspace Member'; Variable = 'DM_TEST_MEMBER_PASSWORD' }
    @{ Label = 'Test Isolated Member'; Variable = 'DM_TEST_ISOLATED_PASSWORD' }
    @{ Label = 'Test Consultant'; Variable = 'DM_TEST_CONSULTANT_PASSWORD' }
)

$processInfo = New-Object System.Diagnostics.ProcessStartInfo
$processInfo.FileName = 'node'
$processInfo.Arguments = '--env-file=.env.local scripts/setup-development-workspace-fixtures.mjs'
if ($Acceptance) {
    $processInfo.Arguments = '--env-file=.env.local scripts/test-phase-3-2-workspace-acceptance.mjs'
} elseif ($ResetPasswords) {
    $processInfo.Arguments += ' --reset-passwords'
}
$processInfo.WorkingDirectory = $repositoryRoot
$processInfo.UseShellExecute = $false
$usedPasswords = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::Ordinal)
$process = $null
$password = $null

try {
    Write-Host 'The existing fixture development-project safety gate remains authoritative.'
    if ($Acceptance) {
        & node '--env-file=.env.local' 'scripts\test-phase-3-2-workspace-acceptance.mjs' '--preflight'
        if ($LASTEXITCODE -ne 0) {
            throw 'Acceptance preflight failed; no fixture passwords were requested.'
        }
    }
    foreach ($fixture in $fixtures) {
        while ($true) {
            $securePassword = Read-Host "Enter $(if ($ResetPasswords) { 'new ' })password for $($fixture.Label)" -AsSecureString
            if ($null -eq $securePassword) {
                throw 'Password entry cancelled; fixture not run.'
            }
            $pointer = [IntPtr]::Zero
            try {
                $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
                $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
            }
            finally {
                if ($pointer -ne [IntPtr]::Zero) {
                    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
                }
                $securePassword.Dispose()
            }

            if ((Test-FixturePassword $password) -and $usedPasswords.Add($password)) {
                $processInfo.EnvironmentVariables[$fixture.Variable] = $password
                $password = $null
                break
            }
            $password = $null
            Write-Host 'Use at least 14 characters, uppercase, lowercase, a number, a special character, and a different password for each account.'
        }
    }

    $process = [System.Diagnostics.Process]::Start($processInfo)
    if ($null -eq $process) {
        throw 'Could not start the fixture process.'
    }
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) {
        throw "Fixture process failed with exit code $($process.ExitCode)."
    }
}
finally {
    foreach ($fixture in $fixtures) {
        $processInfo.EnvironmentVariables.Remove($fixture.Variable)
    }
    $usedPasswords.Clear()
    $password = $null
    if ($null -ne $process) {
        $process.Dispose()
    }
}
