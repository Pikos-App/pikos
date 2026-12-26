import AppKit

/// Prints, for each picture given, how far it is from the icon macOS draws for the app: the mean
/// difference in colour per pixel, brightness left out.
///
///   swift scripts/app-icon-distance.swift <app> <picture>...
func pixels(_ image: NSImage, inset: CGFloat) -> [UInt8] {
  let side = 64
  let bitmap = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side, bitsPerSample: 8,
    samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
    bytesPerRow: side * 4, bitsPerPixel: 32)!
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
  NSGraphicsContext.current!.imageInterpolation = .high
  NSColor.gray.setFill()
  let frame = NSRect(x: 0, y: 0, width: side, height: side)
  frame.fill()
  let margin = CGFloat(side) * inset
  image.draw(in: frame.insetBy(dx: margin, dy: margin), from: .zero, operation: .sourceOver, fraction: 1)
  return Array(UnsafeBufferPointer(start: bitmap.bitmapData!, count: side * side * 4))
}

/// The clear margin macOS draws around an app's icon, which the pictures don't have.
let iconMargin: CGFloat = 0.1

/// A pixel's colour without its brightness, which the glass macOS lays over an icon changes.
func hue(_ pixels: [UInt8], _ at: Int) -> (Int, Int) {
  let (red, green, blue) = (Int(pixels[at]), Int(pixels[at + 1]), Int(pixels[at + 2]))
  return (red - green, green - blue)
}

let arguments = Array(CommandLine.arguments.dropFirst())
let drawn = pixels(NSWorkspace.shared.icon(forFile: arguments[0]), inset: 0)
for path in arguments.dropFirst() {
  guard let picture = NSImage(contentsOfFile: path) else {
    fatalError("no picture at \(path)")
  }
  let expected = pixels(picture, inset: iconMargin)
  let total = stride(from: 0, to: drawn.count, by: 4).reduce(0) { sum, at in
    let (a, b) = (hue(drawn, at), hue(expected, at))
    return sum + abs(a.0 - b.0) + abs(a.1 - b.1)
  }
  print(String(format: "%.1f", Double(total) / Double(drawn.count / 4)), path)
}
