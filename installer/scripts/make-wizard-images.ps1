<#
.SYNOPSIS
  Draws the pictures of the setup wizards from the logo: installer\assets\dialog.bmp (first and
  last page, 493x312) and banner.bmp (top of the other pages, 493x58).

.DESCRIPTION
  Run it again after the logo changes; the pictures are committed, so building the installers
  does not need it. The wizard writes its texts over the right part of dialog.bmp and the left
  part of banner.bmp, which therefore stay white.
#>
param(
  [string]$Logo = (Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) 'client\public\logo-mark.png')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$assets = Join-Path (Split-Path $PSScriptRoot -Parent) 'assets'
New-Item -ItemType Directory -Force $assets | Out-Null
$mark = [System.Drawing.Image]::FromFile($Logo)

function New-Canvas([int]$width, [int]$height) {
  $bitmap = New-Object System.Drawing.Bitmap $width, $height, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.SmoothingMode = 'AntiAlias'
  $graphics.InterpolationMode = 'HighQualityBicubic'
  $graphics.PixelOffsetMode = 'HighQuality'
  $graphics.Clear([System.Drawing.Color]::White)
  return $bitmap, $graphics
}

# The mark in white (same shape, every pixel white), for the colored panel.
function Draw-WhiteMark($graphics, [System.Drawing.Rectangle]$target, [single]$opacity) {
  $matrix = New-Object System.Drawing.Imaging.ColorMatrix
  $matrix.Matrix00 = 0; $matrix.Matrix11 = 0; $matrix.Matrix22 = 0
  $matrix.Matrix40 = 1; $matrix.Matrix41 = 1; $matrix.Matrix42 = 1
  $matrix.Matrix33 = $opacity
  $attributes = New-Object System.Drawing.Imaging.ImageAttributes
  $attributes.SetColorMatrix($matrix)
  $graphics.DrawImage($mark, $target, 0, 0, $mark.Width, $mark.Height, [System.Drawing.GraphicsUnit]::Pixel, $attributes)
  $attributes.Dispose()
}

# First and last page: a panel in the logo's color on the left, with the mark.
$bitmap, $graphics = New-Canvas 493 312
$panel = New-Object System.Drawing.Rectangle 0, 0, 164, 312
$brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush $panel, ([System.Drawing.Color]::FromArgb(0x50, 0x53, 0xD8)), ([System.Drawing.Color]::FromArgb(0x39, 0x3B, 0xAA)), 60.0
$graphics.FillRectangle($brush, $panel)
Draw-WhiteMark $graphics (New-Object System.Drawing.Rectangle 26, 34, 112, 112) 1.0
# A large, faint copy running off the bottom corner.
$graphics.SetClip($panel)
Draw-WhiteMark $graphics (New-Object System.Drawing.Rectangle -70, 150, 260, 260) 0.10
$graphics.ResetClip()
$brush.Dispose(); $graphics.Dispose()
$bitmap.Save((Join-Path $assets 'dialog.bmp'), [System.Drawing.Imaging.ImageFormat]::Bmp)
$bitmap.Dispose()

# Other pages: the mark at the right end of a white strip.
$bitmap, $graphics = New-Canvas 493 58
$graphics.DrawImage($mark, (New-Object System.Drawing.Rectangle 441, 8, 42, 42))
$graphics.Dispose()
$bitmap.Save((Join-Path $assets 'banner.bmp'), [System.Drawing.Imaging.ImageFormat]::Bmp)
$bitmap.Dispose()
$mark.Dispose()

Write-Host "Written: $assets\dialog.bmp, $assets\banner.bmp" -ForegroundColor Green
