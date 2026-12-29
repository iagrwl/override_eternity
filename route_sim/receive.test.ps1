. "$PSScriptRoot/receive.ps1"
$source = Get-Content "$PSScriptRoot/../src/util/telemetry.cpp" -Raw
$header = [regex]::Match($source, '"(elapsed_ms,[^"]+)\\n"').Groups[1].Value
$row = '0,-61.50000,0.00000,90.00000,123,456,-1,789,0,0.00000,0.00000,-61.50000,0.00000,1'
$row += ',1020,0.6500,0.5200,used_y,123,4.8400,0.150000,90,63,outlier,456,30.0000,0.000000,21,54,angle,789,32.0000,0.000000,45,52'
$second = '10' + $row.Substring(1).Replace('outlier','small')
$folder = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
try {
    $lines = @('console','@ROUTE_BEGIN,2',$header,$row,'EKF,123,FRL',$second,'@ROUTE_END,2')
    $csv = Save-RouteTransfer ([IO.StringReader]::new(($lines -join "`r`n"))) $folder
    if ((Get-Content $csv).Count -ne 3) { throw 'Incorrect CSV length' }
    node -e "const r=require(process.argv[1]).parse(require('fs').readFileSync(process.argv[2],'utf8')); if(r.duration!==10||!r.ekfEnabled)process.exit(1)" "$PSScriptRoot/src/replay.js" $csv
    if ($LASTEXITCODE) { throw 'Simulator rejected recording' }
    foreach ($bad in @('', $row, '10,invalid')) {
        $lines[5] = $bad
        $rejected = $false
        try { Save-RouteTransfer ([IO.StringReader]::new(($lines -join "`n"))) $folder }
        catch { $rejected = $true }
        if (!$rejected) { throw 'Invalid transfer accepted' }
    }
    Write-Host 'USB receiver and simulator checks passed.'
} finally {
    if ($csv) { [IO.File]::Delete($csv) }
    if ([IO.Directory]::Exists($folder)) { [IO.Directory]::Delete($folder) }
}
