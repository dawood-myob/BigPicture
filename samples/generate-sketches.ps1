# Generates the sample sketch images in samples/sketches (Windows, uses System.Drawing).
# Re-run this script to recreate them: powershell -File samples/generate-sketches.ps1
Add-Type -AssemblyName System.Drawing

$out = Join-Path $PSScriptRoot 'sketches'
New-Item -ItemType Directory -Force -Path $out | Out-Null

$fontName = 'Segoe Print'
if (-not ([System.Drawing.FontFamily]::Families | Where-Object Name -eq $fontName)) { $fontName = 'Comic Sans MS' }
$font = New-Object System.Drawing.Font($fontName, 15)
$ink = [System.Drawing.Color]::FromArgb(255, 30, 40, 90)
$pen = New-Object System.Drawing.Pen($ink, 3)
$brush = New-Object System.Drawing.SolidBrush($ink)
$rand = New-Object System.Random(7)

function New-Canvas($w, $h) {
  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.TextRenderingHint = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::FromArgb(255, 252, 250, 242))
  return @{ Bitmap = $bmp; G = $g }
}

# A slightly wobbly line so the result looks hand drawn.
function Draw-Line($g, $x1, $y1, $x2, $y2, $arrow) {
  $mx = ($x1 + $x2) / 2 + $rand.Next(-4, 5)
  $my = ($y1 + $y2) / 2 + $rand.Next(-4, 5)
  $g.DrawCurve($pen, @(
      (New-Object System.Drawing.PointF($x1, $y1)),
      (New-Object System.Drawing.PointF($mx, $my)),
      (New-Object System.Drawing.PointF($x2, $y2))))
  if ($arrow) {
    $angle = [Math]::Atan2($y2 - $y1, $x2 - $x1)
    foreach ($d in 2.6, -2.6) {
      $g.DrawLine($pen, $x2, $y2, $x2 - 16 * [Math]::Cos($angle + $d - 3.14159), $y2 - 16 * [Math]::Sin($angle + $d - 3.14159))
    }
  }
}

function Draw-Box($g, $x, $y, $w, $h, $text) {
  $g.DrawRectangle($pen, $x, $y, $w, $h)
  $fmt = New-Object System.Drawing.StringFormat
  $fmt.Alignment = 'Center'; $fmt.LineAlignment = 'Center'
  $g.DrawString($text, $font, $brush, (New-Object System.Drawing.RectangleF($x, $y, $w, $h)), $fmt)
}

function Draw-Diamond($g, $cx, $cy, $w, $h, $text) {
  $pts = [System.Drawing.PointF[]]@(
    [System.Drawing.PointF]::new($cx, ($cy - $h / 2)), [System.Drawing.PointF]::new(($cx + $w / 2), $cy),
    [System.Drawing.PointF]::new($cx, ($cy + $h / 2)), [System.Drawing.PointF]::new(($cx - $w / 2), $cy))
  $g.DrawPolygon($pen, $pts)
  $fmt = New-Object System.Drawing.StringFormat
  $fmt.Alignment = 'Center'; $fmt.LineAlignment = 'Center'
  $g.DrawString($text, $font, $brush, (New-Object System.Drawing.RectangleF(($cx - $w / 2 + 25), ($cy - $h / 2), ($w - 50), $h)), $fmt)
}

function Save-Canvas($c, $name) {
  $c.Bitmap.Save((Join-Path $out $name), [System.Drawing.Imaging.ImageFormat]::Png)
  $c.G.Dispose(); $c.Bitmap.Dispose()
}

# 1. Login flowchart
$c = New-Canvas 700 760; $g = $c.G
Draw-Box $g 250 30 200 60 'Start'
Draw-Line $g 350 90 350 140 $true
Draw-Box $g 250 140 200 60 'Enter password'
Draw-Line $g 350 200 350 250 $true
Draw-Diamond $g 350 320 260 140 'Valid?'
Draw-Line $g 350 390 350 460 $true
$g.DrawString('yes', $font, $brush, 365, 410)
Draw-Box $g 250 460 200 60 'Show dashboard'
Draw-Line $g 480 320 600 320 $true
$g.DrawString('no', $font, $brush, 525, 285)
Draw-Box $g 520 330 150 60 'Show error'
Draw-Line $g 595 330 595 320 $false
Save-Canvas $c 'login-flow.png'

# 2. Three tier architecture
$c = New-Canvas 900 420; $g = $c.G
Draw-Box $g 40 160 170 80 'Web app'
Draw-Line $g 210 200 350 200 $true
Draw-Box $g 350 160 170 80 'API'
Draw-Line $g 520 200 660 200 $true
Draw-Box $g 660 160 190 80 'Database'
Draw-Line $g 435 240 435 330 $true
Draw-Box $g 350 330 170 60 'Queue'
Save-Canvas $c 'architecture.png'

# 3. Order process with a swimlane-style group
$c = New-Canvas 900 460; $g = $c.G
$g.DrawRectangle($pen, 30, 40, 560, 380)
$g.DrawString('Warehouse', $font, $brush, 40, 46)
Draw-Box $g 60 160 150 70 'Pick items'
Draw-Line $g 210 195 290 195 $true
Draw-Box $g 290 160 150 70 'Pack order'
Draw-Line $g 440 195 520 195 $true
Draw-Box $g 640 160 200 70 'Courier'
Draw-Line $g 520 195 640 195 $true
Draw-Box $g 300 330 160 60 'Notify buyer'
Draw-Line $g 365 230 365 330 $true
Save-Canvas $c 'order-process.png'

Write-Host "Wrote sample sketches to $out"
