// Text recognition (OCR) with Vision, on the device: an image file (every frame of a multi-page
// TIFF is a page), or chosen pages of a PDF rendered to images. Vision's accurate recogniser with
// language correction; each page's lines in Vision's reading order and the mean confidence of
// what it read. Nothing is downloaded and nothing leaves the device.

import CoreGraphics
import Foundation
import ImageIO
import PDFKit
import Vision

public struct DocOcrPage: Equatable {
  public let page: Int // 1-based
  public let text: String
  public let confidence: Double // 0–1; 0 when nothing was read
}

public enum DocOcr {
  /* The longest side a page is rendered at: enough for body text, bounded for memory. */
  public static let maxSide: CGFloat = 2200

  public static func languages() -> [String] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    return (try? request.supportedRecognitionLanguages()) ?? []
  }

  public static func recognize(_ image: CGImage) throws -> (text: String, confidence: Double) {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    if #available(iOS 16.0, macOS 13.0, *) { request.automaticallyDetectsLanguage = true }
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    let best = (request.results ?? []).compactMap { $0.topCandidates(1).first }
    let text = best.map(\.string).joined(separator: "\n")
    let confidence = best.isEmpty ? 0 : best.reduce(0.0) { $0 + Double($1.confidence) } / Double(best.count)
    return (text, confidence)
  }

  /* Every frame of an image file (one for PNG/JPEG/HEIC; one per page for TIFF). */
  public static func frames(_ data: Data) throws -> [CGImage] {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { throw DocError.unreadable("This image could not be read.") }
    let count = CGImageSourceGetCount(source)
    let images = (0..<count).compactMap { CGImageSourceCreateImageAtIndex(source, $0, nil) }
    if images.isEmpty { throw DocError.unreadable("This image could not be read.") }
    return images
  }

  public static func recognizeImage(_ data: Data) throws -> [DocOcrPage] {
    try frames(data).enumerated().map { i, image in
      try autoreleasepool {
        let r = try recognize(image)
        return DocOcrPage(page: i + 1, text: r.text, confidence: r.confidence)
      }
    }
  }

  /* The given 1-based pages of a PDF, rendered on white and recognised one at a time. */
  public static func recognizePdf(_ data: Data, pages: [Int]) throws -> [DocOcrPage] {
    let doc = try DocPdf.open(data)
    for p in pages where p < 1 || p > doc.pageCount {
      throw DocError.badRequest("Page \(p) is not in this PDF (it has \(doc.pageCount)).")
    }
    return try pages.map { p in
      try autoreleasepool {
        guard let page = doc.page(at: p - 1), let image = render(page) else { return DocOcrPage(page: p, text: "", confidence: 0) }
        let r = try recognize(image)
        return DocOcrPage(page: p, text: r.text, confidence: r.confidence)
      }
    }
  }

  /* A page as an image on white, its /Rotate applied, longest side `maxSide` pixels exactly
     (drawn with CoreGraphics, so the size does not depend on the screen's scale). */
  public static func render(_ page: PDFPage) -> CGImage? {
    guard let cg = page.pageRef else { return nil }
    let box = cg.getBoxRect(.mediaBox)
    let turned = (cg.rotationAngle % 180) != 0
    let w = turned ? box.height : box.width
    let h = turned ? box.width : box.height
    guard w > 0, h > 0 else { return nil }
    let scale = maxSide / max(w, h)
    let pw = Int((w * scale).rounded()), ph = Int((h * scale).rounded())
    guard let ctx = CGContext(
      data: nil, width: pw, height: ph, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
    ) else { return nil }
    ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    ctx.fill(CGRect(x: 0, y: 0, width: pw, height: ph))
    ctx.interpolationQuality = .high
    ctx.scaleBy(x: scale, y: scale)
    // Maps the box (with the page's rotation) onto the target; it never scales up, hence scaleBy above.
    ctx.concatenate(cg.getDrawingTransform(.mediaBox, rect: CGRect(x: 0, y: 0, width: w, height: h), rotate: 0, preserveAspectRatio: true))
    ctx.drawPDFPage(cg)
    return ctx.makeImage()
  }
}
