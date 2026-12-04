import AppKit
import CoreGraphics
import Foundation

guard CommandLine.arguments.count >= 2 else {
  fputs("Usage: swift render-icon.swift <output-png-path> [source-image-path]\n", stderr)
  exit(1)
}

let outputPath = CommandLine.arguments[1]
let sourcePath = CommandLine.arguments.count >= 3 ? CommandLine.arguments[2] : nil
let size = 1024
let colorSpace = CGColorSpaceCreateDeviceRGB()

guard let ctx = CGContext(
  data: nil,
  width: size,
  height: size,
  bitsPerComponent: 8,
  bytesPerRow: 0,
  space: colorSpace,
  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else {
  fputs("Could not create graphics context.\n", stderr)
  exit(1)
}

let fullRect = CGRect(x: 0, y: 0, width: size, height: size)
ctx.clear(fullRect)
ctx.interpolationQuality = .high

let inset: CGFloat = 100
let tileRect = fullRect.insetBy(dx: inset, dy: inset)
let cornerRadius: CGFloat = 186
let tilePath = CGPath(roundedRect: tileRect, cornerWidth: cornerRadius, cornerHeight: cornerRadius, transform: nil)

func hasTransparentCorners(_ image: CGImage) -> Bool {
  let w = image.width
  let h = image.height
  guard w >= 4, h >= 4 else { return false }
  guard let probe = CGContext(
    data: nil,
    width: w,
    height: h,
    bitsPerComponent: 8,
    bytesPerRow: w * 4,
    space: colorSpace,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
  ) else { return false }
  probe.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
  guard let ptr = probe.data?.assumingMemoryBound(to: UInt8.self) else { return false }
  let corners = [(1, 1), (w - 2, 1), (1, h - 2), (w - 2, h - 2)]
  var transparentCount = 0
  for (x, y) in corners {
    let alpha = ptr[(y * w + x) * 4 + 3]
    if alpha < 16 { transparentCount += 1 }
  }
  return transparentCount >= 3
}

if let sourcePath {
  guard let nsImage = NSImage(contentsOfFile: sourcePath),
        let cgImage = nsImage.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    fputs("Could not load source icon image at \(sourcePath)\n", stderr)
    exit(1)
  }

  let imgW = CGFloat(cgImage.width)
  let imgH = CGFloat(cgImage.height)

  if hasTransparentCorners(cgImage) {
    // Source already has transparent margins/shape: fit cleanly into 1024x1024 preserving aspect ratio.
    let scale = min(CGFloat(size) / imgW, CGFloat(size) / imgH)
    let drawW = imgW * scale
    let drawH = imgH * scale
    let drawRect = CGRect(x: (CGFloat(size) - drawW) / 2, y: (CGFloat(size) - drawH) / 2, width: drawW, height: drawH)
    ctx.draw(cgImage, in: drawRect)
  } else {
    // Source is an opaque square artwork: frame inside Apple's standard macOS squircle with subtle depth.
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -18), blur: 36, color: CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 0.30))
    ctx.addPath(tilePath)
    ctx.setFillColor(CGColor(srgbRed: 0.145, green: 0.353, blue: 0.286, alpha: 1.0))
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(tilePath)
    ctx.clip()
    let scale = max(tileRect.width / imgW, tileRect.height / imgH)
    let drawW = imgW * scale
    let drawH = imgH * scale
    let drawRect = CGRect(
      x: tileRect.midX - drawW / 2,
      y: tileRect.midY - drawH / 2,
      width: drawW,
      height: drawH
    )
    ctx.draw(cgImage, in: drawRect)
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(tilePath)
    ctx.setStrokeColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.14))
    ctx.setLineWidth(4)
    ctx.strokePath()
    ctx.restoreGState()
  }
} else {
  // Default vector fallback matching app/icon.svg
  ctx.saveGState()
  ctx.setShadow(offset: CGSize(width: 0, height: -18), blur: 36, color: CGColor(srgbRed: 0.05, green: 0.09, blue: 0.07, alpha: 0.32))
  ctx.addPath(tilePath)
  ctx.setFillColor(CGColor(srgbRed: 0.145, green: 0.353, blue: 0.286, alpha: 1.0))
  ctx.fillPath()
  ctx.restoreGState()

  ctx.saveGState()
  ctx.addPath(tilePath)
  ctx.clip()
  let gradColors = [
    CGColor(srgbRed: 0.196, green: 0.451, blue: 0.369, alpha: 1.0),
    CGColor(srgbRed: 0.114, green: 0.275, blue: 0.224, alpha: 1.0),
  ] as CFArray
  if let gradient = CGGradient(colorsSpace: colorSpace, colors: gradColors, locations: [0.0, 1.0]) {
    ctx.drawLinearGradient(
      gradient,
      start: CGPoint(x: size / 2, y: Int(tileRect.maxY)),
      end: CGPoint(x: size / 2, y: Int(tileRect.minY)),
      options: []
    )
  }
  ctx.restoreGState()

  ctx.saveGState()
  ctx.addPath(tilePath)
  ctx.setStrokeColor(CGColor(srgbRed: 0.99, green: 0.99, blue: 0.97, alpha: 0.18))
  ctx.setLineWidth(6)
  ctx.strokePath()
  ctx.restoreGState()

  let scale: CGFloat = tileRect.width / 32.0
  let ox = tileRect.minX
  let oy = tileRect.minY
  func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
    return CGPoint(x: ox + x * scale, y: oy + (32.0 - y) * scale)
  }

  ctx.saveGState()
  ctx.setStrokeColor(CGColor(srgbRed: 0.988, green: 0.988, blue: 0.980, alpha: 1.0))
  ctx.setLineWidth(2.1 * scale)
  ctx.setLineCap(.round)
  ctx.setLineJoin(.round)

  let bookPath = CGMutablePath()
  bookPath.move(to: pt(9.5, 8.5))
  bookPath.addLine(to: pt(20.5, 8.5))
  bookPath.addArc(tangent1End: pt(22.5, 8.5), tangent2End: pt(22.5, 10.5), radius: 2.0 * scale)
  bookPath.addLine(to: pt(22.5, 23.5))
  bookPath.addLine(to: pt(11.5, 23.5))
  bookPath.addArc(tangent1End: pt(9.5, 23.5), tangent2End: pt(9.5, 25.5), radius: 2.0 * scale)
  bookPath.addLine(to: pt(9.5, 8.5))
  ctx.addPath(bookPath)
  ctx.strokePath()

  let basePath = CGMutablePath()
  basePath.move(to: pt(9.5, 23.5))
  basePath.addLine(to: pt(22.5, 23.5))
  ctx.addPath(basePath)
  ctx.strokePath()
  ctx.restoreGState()
}

guard let image = ctx.makeImage() else {
  fputs("Could not render image.\n", stderr)
  exit(1)
}

let rep = NSBitmapImageRep(cgImage: image)
guard let pngData = rep.representation(using: .png, properties: [:]) else {
  fputs("Could not encode PNG.\n", stderr)
  exit(1)
}

do {
  try pngData.write(to: URL(fileURLWithPath: outputPath))
} catch {
  fputs("Could not write PNG: \(error)\n", stderr)
  exit(1)
}
