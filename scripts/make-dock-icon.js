// Saves the packaged app's icon the way macOS draws it, with its glass edge and shadow, for use in `pnpm dev`.
// Run on a Mac after `pnpm dist`, whenever build/icon.png changes:
//   osascript -l JavaScript scripts/make-dock-icon.js "$PWD/dist/mac-arm64/BetterPrinter.app" "$PWD/build/icon-dock.png"
ObjC.import('AppKit')
function run([app, out]) {
  const icon = $.NSWorkspace.sharedWorkspace.iconForFile(app)
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, 512, 512, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0)
  $.NSGraphicsContext.saveGraphicsState
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep))
  icon.drawInRect($.NSMakeRect(0, 0, 512, 512))
  $.NSGraphicsContext.restoreGraphicsState
  rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).writeToFileAtomically(out, true)
}
