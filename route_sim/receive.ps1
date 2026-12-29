param([string]$Port)
$ErrorActionPreference = 'Stop'

function Save-RouteTransfer($Reader, [string]$Directory) {
    $rows = [System.Collections.Generic.List[string]]::new()
    $expected = 0
    $previous = -1
    $header = 'elapsed_ms,x_in,y_in,theta_deg,front_mm,right_mm,back_mm,left_mm,reset_mask,reset_dx_in,reset_dy_in,raw_x_in,raw_y_in,ekf_enabled'
    $extended = $header + ',ekf_tick_ms,ekf_sd_x_in,ekf_sd_y_in,ekf_front_status,ekf_front_mm,ekf_front_expected_in,ekf_front_gain,ekf_front_size,ekf_front_confidence,ekf_right_status,ekf_right_mm,ekf_right_expected_in,ekf_right_gain,ekf_right_size,ekf_right_confidence,ekf_left_status,ekf_left_mm,ekf_left_expected_in,ekf_left_gain,ekf_left_size,ekf_left_confidence'
    $pattern = '^(\d+)(,-?\d+\.\d{5}){3}(,-?\d+){5}(,-?\d+\.\d{5}){4},[01]'
    while ($null -ne ($line = $Reader.ReadLine())) {
        $line = $line.TrimEnd([char]13)
        if (!$expected) {
            if ($line -notmatch '@ROUTE_BEGIN,(\d+)$') { continue }
            $expected = [int]$Matches[1]
            if ($expected -lt 1 -or $expected -gt 12001) { throw 'Invalid recording length.' }
            Write-Host "Receiving $expected samples..."
            continue
        }
        if ($line -eq "@ROUTE_END,$expected") {
            if ($rows.Count -ne $expected + 1) { throw 'Missing samples. Retry USB EXPORT.' }
            [void][IO.Directory]::CreateDirectory($Directory)
            $path = Join-Path $Directory ("run-" + (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '.csv')
            $file = [IO.File]::Open($path, 'CreateNew', 'Write', 'None')
            try {
                $bytes = [Text.Encoding]::ASCII.GetBytes(($rows -join "`n") + "`n")
                $file.Write($bytes, 0, $bytes.Length)
            } finally { $file.Dispose() }
            return $path
        }
        if ($line.StartsWith('@ROUTE_')) { throw 'Interrupted transfer. Retry USB EXPORT.' }
        if (!$rows.Count) {
            if ($line -eq $extended) {
                $pattern += ',\d+(,\d+\.\d{4}){2}(,(used_x|used_y|turn|motion|angle|corner|range|no_return|error|outlier|small|pending),-?\d+,-?\d+\.\d{4},\d+\.\d{6},-?\d+,-?\d+){3}'
            } elseif ($line -ne $header) { continue }
            $rows.Add($line)
            continue
        }
        # Ignore EKF diagnostics and other non-CSV console messages.
        if ($line -notmatch '^\d+,') { continue }
        if ($line -notmatch ($pattern + '$') -or
            [long]$Matches[1] -le $previous -or $rows.Count -gt $expected) {
            throw 'Damaged or out-of-order row. Retry USB EXPORT.'
        }
        $previous = [long]$Matches[1]
        $rows.Add($line)
    }
    throw 'Transfer ended before the final marker.'
}

if ($MyInvocation.InvocationName -eq '.') { return }
if (!$Port) {
    $ports = @(Get-PnpDevice -PresentOnly -Class Ports -ErrorAction SilentlyContinue |
        Where-Object { $_.FriendlyName -match 'VEX.*User.*\(COM\d+\)' })
    if ($ports.Count -ne 1) {
        throw 'Connect the Brain directly or specify its VEX User Port, e.g. receive.ps1 -Port COM5.'
    }
    $Port = [regex]::Match($ports[0].FriendlyName, 'COM\d+').Value
}
$serial = [IO.Ports.SerialPort]::new($Port, 115200)
$serial.ReadBufferSize = 65536
$serial.ReadTimeout = 60000
try {
    $serial.Open()
    $serial.DiscardInBuffer()
    Write-Host "Listening on $Port. Tap TOOLS > USB EXPORT on the Brain."
    $path = Save-RouteTransfer $serial (Join-Path $PSScriptRoot 'recordings')
    Write-Host "Saved $path"
    Write-Host 'Open index.html and drop the CSV onto the field.'
} finally { $serial.Dispose() }
