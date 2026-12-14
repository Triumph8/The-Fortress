// A PDF's text layer and details through PDFKit: the text of each page in order, the title, the
// author and the modification date (as a PDF date, "D:YYYYMMDDHHmmSSZ", which the shared ingest
// code reads). A password-protected PDF is reported as such; its text is never guessed at.

import Foundation
import PDFKit

public enum DocError: Error, Equatable {
  case unreadable(String)
  case password
  case badRequest(String)

  public var code: String {
    switch self {
    case .unreadable: return "unreadable"
    case .password: return "password"
    case .badRequest: return "bad-request"
    }
  }

  public var message: String {
    switch self {
    case let .unreadable(m), let .badRequest(m): return m
    case .password: return "This PDF is password-protected."
    }
  }
}

public struct DocPdfText: Equatable {
  public let pages: [String]
  public let title: String?
  public let author: String?
  public let modified: String?
}

public enum DocPdf {
  public static func open(_ data: Data) throws -> PDFDocument {
    guard let doc = PDFDocument(data: data) else { throw DocError.unreadable("This is not a readable PDF.") }
    if doc.isLocked { throw DocError.password }
    return doc
  }

  public static func read(_ data: Data) throws -> DocPdfText {
    let doc = try open(data)
    var pages: [String] = []
    pages.reserveCapacity(doc.pageCount)
    for i in 0..<doc.pageCount {
      autoreleasepool { pages.append(doc.page(at: i)?.string ?? "") }
    }
    let attrs = doc.documentAttributes ?? [:]
    let text = { (key: PDFDocumentAttribute) -> String? in
      guard let s = attrs[key] as? String else { return nil }
      let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
      return t.isEmpty ? nil : t
    }
    let modified = (attrs[PDFDocumentAttribute.modificationDateAttribute] as? Date).map(pdfDate)
    return DocPdfText(pages: pages, title: text(.titleAttribute), author: text(.authorAttribute), modified: modified)
  }

  /* "D:20250102030405Z" (UTC). */
  public static func pdfDate(_ date: Date) -> String {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.timeZone = TimeZone(identifier: "UTC")
    f.dateFormat = "yyyyMMddHHmmss"
    return "D:\(f.string(from: date))Z"
  }
}
