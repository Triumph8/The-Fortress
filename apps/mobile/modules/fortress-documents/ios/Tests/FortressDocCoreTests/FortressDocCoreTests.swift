// Tests for the documents core on a Mac, with PDFs and images made here: a PDF with a text layer
// and details, a scanned PDF (text only as a picture), a rotated page, a password-protected PDF,
// a PNG of text, and things that are not PDFs or images. Each result is also printed as a
// GitHub notice so the CI summary shows what PDFKit and Vision actually returned.

import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers
import XCTest
@testable import FortressDocCore

/* ---------------------------------------------------------------- fixtures */

private let A4 = CGRect(x: 0, y: 0, width: 595, height: 842)

private func drawText(_ ctx: CGContext, _ text: String, at point: CGPoint, size: CGFloat) {
  let font = CTFontCreateWithName("Helvetica" as CFString, size, nil)
  let attributed = NSAttributedString(string: text, attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font])
  let line = CTLineCreateWithAttributedString(attributed)
  ctx.textPosition = point
  CTLineDraw(line, ctx)
}

/* A picture of text: black on white, `lines` from the top. */
private func textImage(_ lines: [String], width: Int = 1600, height: Int = 900) -> CGImage {
  let ctx = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
  ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
  ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
  ctx.setFillColor(CGColor(red: 0, green: 0, blue: 0, alpha: 1))
  for (i, l) in lines.enumerated() { drawText(ctx, l, at: CGPoint(x: 80, y: CGFloat(height) - 160 - CGFloat(i) * 140), size: 84) }
  return ctx.makeImage()!
}

private enum PageContent {
  case text([String])
  case picture([String])
  case blank
}

private func makePdf(_ pages: [PageContent], info: [CFString: Any] = [:]) -> Data {
  let data = NSMutableData()
  var box = A4
  let consumer = CGDataConsumer(data: data as CFMutableData)!
  let ctx = CGContext(consumer: consumer, mediaBox: &box, info as CFDictionary)!
  for page in pages {
    ctx.beginPDFPage(nil)
    switch page {
    case let .text(lines):
      for (i, l) in lines.enumerated() { drawText(ctx, l, at: CGPoint(x: 60, y: 760 - CGFloat(i) * 30), size: 18) }
    case let .picture(lines):
      ctx.draw(textImage(lines), in: CGRect(x: 30, y: 400, width: 535, height: 300))
    case .blank:
      break
    }
    ctx.endPDFPage()
  }
  ctx.closePDF()
  return data as Data
}

private func png(_ image: CGImage) -> Data {
  let data = NSMutableData()
  let dest = CGImageDestinationCreateWithData(data as CFMutableData, UTType.png.identifier as CFString, 1, nil)!
  CGImageDestinationAddImage(dest, image, nil)
  XCTAssertTrue(CGImageDestinationFinalize(dest))
  return data as Data
}

private func notice(_ title: String, _ text: String) {
  print("::notice title=\(title)::\(text.replacingOccurrences(of: "\n", with: " / "))")
}

private func words(_ s: String) -> String { s.uppercased().components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }.joined(separator: " ") }

/* -------------------------------------------------------------------- PDF */

final class PdfTests: XCTestCase {
  func testReadsEachPageAndTheDetails() throws {
    let pdf = makePdf([.text(["Bowline: a fixed loop."]), .blank, .text(["Clove hitch: quick to tie."])],
                      info: [kCGPDFContextTitle: "Knots", kCGPDFContextAuthor: "Field Desk"])
    let t = try DocPdf.read(pdf)
    XCTAssertEqual(t.pages.count, 3)
    XCTAssertTrue(t.pages[0].contains("Bowline: a fixed loop."), t.pages[0])
    XCTAssertEqual(t.pages[1].trimmingCharacters(in: .whitespacesAndNewlines), "")
    XCTAssertTrue(t.pages[2].contains("Clove hitch"), t.pages[2])
    XCTAssertEqual(t.title, "Knots")
    XCTAssertEqual(t.author, "Field Desk")
    notice("PDFKit text", "pages=\(t.pages.count) title=\(t.title ?? "-") author=\(t.author ?? "-") modified=\(t.modified ?? "-") page1=\(t.pages[0])")
  }

  func testPdfDateIsUtc() {
    XCTAssertEqual(DocPdf.pdfDate(Date(timeIntervalSince1970: 1_735_787_045)), "D:20250102030405Z")
  }

  func testPasswordProtectedIsRefused() {
    let pdf = makePdf([.text(["secret"])], info: [kCGPDFContextUserPassword: "ice", kCGPDFContextOwnerPassword: "ice"])
    XCTAssertThrowsError(try DocPdf.read(pdf)) { XCTAssertEqual($0 as? DocError, .password) }
  }

  func testNotAPdf() {
    XCTAssertThrowsError(try DocPdf.read(Data("not a pdf".utf8))) { XCTAssertEqual(($0 as? DocError)?.code, "unreadable") }
  }
}

/* -------------------------------------------------------------------- OCR */

final class OcrTests: XCTestCase {
  func testRendersAtExactSizeWithRotation() throws {
    let source = try DocPdf.open(makePdf([.blank]))
    source.page(at: 0)!.rotation = 90
    let doc = try DocPdf.open(try XCTUnwrap(source.dataRepresentation()))
    XCTAssertEqual(doc.page(at: 0)!.pageRef!.rotationAngle, 90)
    let image = try XCTUnwrap(DocOcr.render(doc.page(at: 0)!))
    XCTAssertEqual(image.width, Int(DocOcr.maxSide)) // landscape once turned
    XCTAssertEqual(image.height, Int((595 * DocOcr.maxSide / 842).rounded()))
  }

  func testRecognisesTextInAnImage() throws {
    let pages = try DocOcr.recognizeImage(png(textImage(["FORTRESS OF ICE", "SALT 2 KG"])))
    XCTAssertEqual(pages.count, 1)
    XCTAssertTrue(words(pages[0].text).contains("FORTRESS OF ICE"), pages[0].text)
    XCTAssertTrue(words(pages[0].text).contains("SALT 2 KG"), pages[0].text)
    XCTAssertGreaterThan(pages[0].confidence, 0.3)
    notice("Vision OCR (image)", "confidence=\(String(format: "%.2f", pages[0].confidence)) text=\(pages[0].text)")
  }

  func testRecognisesOnlyTheRequestedScannedPages() throws {
    let pdf = makePdf([.text(["Typed page one."]), .picture(["CRYSTAL CAVES", "KEEP WARM"]), .blank])
    XCTAssertEqual(try DocPdf.read(pdf).pages[1].trimmingCharacters(in: .whitespacesAndNewlines), "") // no text layer
    let pages = try DocOcr.recognizePdf(pdf, pages: [2, 3])
    XCTAssertEqual(pages.map(\.page), [2, 3])
    XCTAssertTrue(words(pages[0].text).contains("CRYSTAL CAVES"), pages[0].text)
    XCTAssertEqual(pages[1].text, "")
    XCTAssertEqual(pages[1].confidence, 0)
    notice("Vision OCR (scanned PDF page)", "confidence=\(String(format: "%.2f", pages[0].confidence)) text=\(pages[0].text)")
  }

  func testRefusesPagesOutsideThePdfAndNonImages() {
    let pdf = makePdf([.blank])
    XCTAssertThrowsError(try DocOcr.recognizePdf(pdf, pages: [2])) { XCTAssertEqual(($0 as? DocError)?.code, "bad-request") }
    XCTAssertThrowsError(try DocOcr.recognizeImage(Data("not an image".utf8))) { XCTAssertEqual(($0 as? DocError)?.code, "unreadable") }
  }

  func testListsLanguages() {
    let langs = DocOcr.languages()
    XCTAssertTrue(langs.contains { $0.hasPrefix("en") }, "\(langs)")
    notice("Vision OCR languages", langs.joined(separator: ", "))
  }
}
