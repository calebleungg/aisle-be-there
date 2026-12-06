import Foundation
import Vision
import CoreImage
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

// Cuts a head out of a photo (transparent background, tilt straightened) for use as a game face.
// Runs entirely on this Mac using Apple's Vision framework.
//   build:  swiftc -O tools/cutout.swift -o /tmp/cutout
//   use:    /tmp/cutout photo.jpg assets/guests/guest14.png 260
// then add the new file to CONFIG.guests in game.js.
let args = CommandLine.arguments
guard args.count >= 3 else { print("usage"); exit(2) }
let inURL = URL(fileURLWithPath: args[1]), outURL = URL(fileURLWithPath: args[2])
let outH = args.count > 3 ? Int(args[3])! : 260
let ciCtx = CIContext()

func load(_ url: URL) -> CGImage {
  let src = CGImageSourceCreateWithURL(url as CFURL, nil)!
  let opts: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 1600]
  return CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary)!
}
func mainFace(_ img: CGImage) -> VNFaceObservation? {
  let req = VNDetectFaceLandmarksRequest()
  try? VNImageRequestHandler(cgImage: img).perform([req])
  return (req.results ?? []).max { $0.boundingBox.width * $0.boundingBox.height < $1.boundingBox.width * $1.boundingBox.height }
}
func rotate(_ img: CGImage, by angle: CGFloat, about c: CGPoint) -> CGImage {
  let w = img.width, h = img.height
  let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  ctx.interpolationQuality = .high
  ctx.translateBy(x: c.x, y: c.y); ctx.rotate(by: angle); ctx.translateBy(x: -c.x, y: -c.y)
  ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
  return ctx.makeImage()!
}

var img = load(inURL)
guard let f0 = mainFace(img) else { print("no face: \(args[1])"); exit(1) }
// Straighten the head.
var roll = CGFloat(truncating: f0.roll ?? 0)
if let l = f0.landmarks?.leftEye, let r = f0.landmarks?.rightEye {
  let sz = CGSize(width: img.width, height: img.height)
  let lp = l.pointsInImage(imageSize: sz), rp = r.pointsInImage(imageSize: sz)
  let lc = CGPoint(x: lp.map { $0.x }.reduce(0, +) / CGFloat(lp.count), y: lp.map { $0.y }.reduce(0, +) / CGFloat(lp.count))
  let rc = CGPoint(x: rp.map { $0.x }.reduce(0, +) / CGFloat(rp.count), y: rp.map { $0.y }.reduce(0, +) / CGFloat(rp.count))
  var ang = atan2(rc.y - lc.y, rc.x - lc.x)
  if ang > .pi / 2 { ang -= .pi } else if ang < -.pi / 2 { ang += .pi }
  roll = ang
}
if abs(roll) > 0.03 {
  let c = CGPoint(x: f0.boundingBox.midX * CGFloat(img.width), y: f0.boundingBox.midY * CGFloat(img.height))
  img = rotate(img, by: -roll, about: c)
}
guard let face = mainFace(img) else { print("no face after rotate"); exit(1) }
let W = CGFloat(img.width), H = CGFloat(img.height)
let bb = face.boundingBox   // normalised, origin bottom-left
let fx = bb.midX * W, fw = bb.width * W, fh = bb.height * H
// Chin from the face contour when we have it (y up).
var chinY = bb.minY * H
var faceCx = fx
if let contour = face.landmarks?.faceContour {
  let pts = contour.pointsInImage(imageSize: CGSize(width: W, height: H))
  if let lo = pts.map({ $0.y }).min() { chinY = lo }
  let xs = pts.map { $0.x }
  if let a = xs.min(), let b = xs.max() { faceCx = (a + b) / 2 }
}
var eyeY = bb.midY * H + fh * 0.1
if let l = face.landmarks?.leftEye, let r = face.landmarks?.rightEye {
  let p = l.pointsInImage(imageSize: CGSize(width: W, height: H)) + r.pointsInImage(imageSize: CGSize(width: W, height: H))
  eyeY = p.map { $0.y }.reduce(0, +) / CGFloat(p.count)
}

// Person instance mask → pick the person whose mask covers the face.
let segReq = VNGeneratePersonInstanceMaskRequest()
let handler = VNImageRequestHandler(cgImage: img)
try handler.perform([segReq])
guard let seg = segReq.results?.first else { print("no person mask"); exit(1) }
func maskFor(_ idx: IndexSet) -> [Float] {
  let pb = try! seg.generateScaledMaskForImage(forInstances: idx, from: handler)
  let ci = CIImage(cvPixelBuffer: pb)
  let cg = ciCtx.createCGImage(ci, from: ci.extent)!
  var buf = [UInt8](repeating: 0, count: Int(W) * Int(H))
  let ctx = CGContext(data: &buf, width: Int(W), height: Int(H), bitsPerComponent: 8, bytesPerRow: Int(W), space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
  ctx.draw(cg, in: CGRect(x: 0, y: 0, width: W, height: H))
  return buf.map { Float($0) / 255 }
}
var best: [Float] = [], bestScore: Float = -1
for i in seg.allInstances {
  let m = maskFor(IndexSet(integer: i))
  var s: Float = 0
  let x0 = Int(bb.minX * W), x1 = Int(bb.maxX * W), y0 = Int((1 - bb.maxY) * H), y1 = Int((1 - bb.minY) * H)
  var y = max(0, y0); while y < min(Int(H), y1) { var x = max(0, x0); while x < min(Int(W), x1) { s += m[y * Int(W) + x]; x += 3 }; y += 3 }
  if s > bestScore { bestScore = s; best = m }
}
let iw = Int(W), ih = Int(H)
let mode = ProcessInfo.processInfo.environment["MODE"] ?? "both"
if mode != "instance" {
  let pr = VNGeneratePersonSegmentationRequest(); pr.qualityLevel = .accurate; pr.outputPixelFormat = kCVPixelFormatType_OneComponent8
  try handler.perform([pr])
  if let pb = pr.results?.first?.pixelBuffer {
    let ci = CIImage(cvPixelBuffer: pb)
    let cg = ciCtx.createCGImage(ci, from: ci.extent)!
    var buf = [UInt8](repeating: 0, count: iw * ih)
    let c2 = CGContext(data: &buf, width: iw, height: ih, bitsPerComponent: 8, bytesPerRow: iw, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
    c2.interpolationQuality = .high
    c2.draw(cg, in: CGRect(x: 0, y: 0, width: iw, height: ih))
    for i in 0..<(iw * ih) { let v = Float(buf[i]) / 255; best[i] = mode == "seg" ? v : min(best[i], v) }
  }
}
// Row index helpers (buffer rows are top-down; Vision y is bottom-up).
let chinRow = Int(H - chinY), eyeRow = Int(H - eyeY)
// Top of the hair: walk up from the eyes near the centre line until the person ends.
var topRow = eyeRow
do {
  var r = eyeRow
  while r > 0 {
    var hit = false
    for dx in stride(from: -Int(fw * 0.3), through: Int(fw * 0.3), by: 4) {
      let x = min(iw - 1, max(0, Int(faceCx) + dx)); if best[r * iw + x] > 0.5 { hit = true; break }
    }
    if !hit { break }
    topRow = r; r -= 1
  }
}
// Egg-shaped window: tall dome over the hair, narrower curve under the chin.
let faceH = CGFloat(chinRow - eyeRow)                 // eyes → chin
topRow = max(topRow, eyeRow - Int(faceH * 1.38))
let cy = CGFloat(eyeRow) + faceH * 0.12
let ryTop = cy - CGFloat(topRow) + faceH * 0.10
let ryBot = CGFloat(chinRow) - cy + faceH * 0.22
let rx = max(fw * 0.74, ryTop * 0.78)
let feather: CGFloat = 0.07
var out = [UInt8](repeating: 0, count: iw * ih * 4)
// Source pixels (RGBA, top-down).
var srcBuf = [UInt8](repeating: 0, count: iw * ih * 4)
let sctx = CGContext(data: &srcBuf, width: iw, height: ih, bitsPerComponent: 8, bytesPerRow: iw * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
sctx.draw(img, in: CGRect(x: 0, y: 0, width: iw, height: ih))
var minX = iw, maxX = 0, minY = ih, maxY = 0
for y in 0..<ih {
  for x in 0..<iw {
    let dx = (CGFloat(x) - faceCx) / rx
    let dy = (CGFloat(y) - cy) / (CGFloat(y) < cy ? ryTop : ryBot)
    let d = (dx * dx + dy * dy).squareRoot()
    if d >= 1 { continue }
    let edge = min(1, (1 - d) / feather)
    let a = CGFloat(best[y * iw + x]) * edge * CGFloat(srcBuf[(y * iw + x) * 4 + 3]) / 255
    if a <= 0.02 { continue }
    let o = (y * iw + x) * 4
    let sa = max(1, CGFloat(srcBuf[o + 3]))
    for k in 0..<3 { out[o + k] = UInt8(min(255, CGFloat(srcBuf[o + k]) / sa * 255 * a)) }
    out[o + 3] = UInt8(a * 255)
    if a > 0.3 { minX = min(minX, x); maxX = max(maxX, x); minY = min(minY, y); maxY = max(maxY, y) }
  }
}
guard maxX > minX, maxY > minY else { print("empty cutout"); exit(1) }
let full = CGContext(data: &out, width: iw, height: ih, bitsPerComponent: 8, bytesPerRow: iw * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!.makeImage()!
let pad = 3
let crop = CGRect(x: max(0, minX - pad), y: max(0, minY - pad), width: min(iw, maxX + pad) - max(0, minX - pad), height: min(ih, maxY + pad) - max(0, minY - pad))
let cropped = full.cropping(to: crop)!
let ow = Int((CGFloat(outH) * crop.width / crop.height).rounded())
let octx = CGContext(data: nil, width: ow, height: outH, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
octx.interpolationQuality = .high
octx.draw(cropped, in: CGRect(x: 0, y: 0, width: ow, height: outH))
let dest = CGImageDestinationCreateWithURL(outURL as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(dest, octx.makeImage()!, nil)
CGImageDestinationFinalize(dest)
print("ok \(inURL.lastPathComponent) -> \(ow)x\(outH) roll=\(String(format: "%.2f", roll)) crop=\(Int(crop.width))x\(Int(crop.height))")
