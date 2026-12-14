// The Expo module JavaScript calls (apps/mobile/src/documents.ts): status, readPdf and
// recognizeText. The work is in Core/; this file only bridges. Results are plain dictionaries,
// with { ok: false, code, message } for a refusal, so JavaScript never has to parse native errors.
// Async functions run off the main thread.

import ExpoModulesCore

public final class FortressDocumentsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("FortressDocuments")

    AsyncFunction("status") { () -> [String: Any] in
      ["pdf": true, "ocr": true, "languages": DocOcr.languages()]
    }

    AsyncFunction("readPdf") { (data: Data) -> [String: Any] in
      do {
        let t = try DocPdf.read(data)
        var out: [String: Any] = ["ok": true, "pages": t.pages]
        if let v = t.title { out["title"] = v }
        if let v = t.author { out["author"] = v }
        if let v = t.modified { out["modified"] = v }
        return out
      } catch {
        return Self.refusal(error)
      }
    }

    AsyncFunction("recognizeText") { (data: Data, kind: String, pages: [Int]) -> [String: Any] in
      do {
        let result: [DocOcrPage]
        switch kind {
        case "image": result = try DocOcr.recognizeImage(data)
        case "pdf": result = try DocOcr.recognizePdf(data, pages: pages)
        default: throw DocError.badRequest("Unknown kind \(kind).")
        }
        return ["ok": true, "pages": result.map { ["page": $0.page, "text": $0.text, "confidence": $0.confidence] as [String: Any] }]
      } catch {
        return Self.refusal(error)
      }
    }
  }

  private static func refusal(_ error: Error) -> [String: Any] {
    if let e = error as? DocError { return ["ok": false, "code": e.code, "message": e.message] }
    return ["ok": false, "code": "failed", "message": error.localizedDescription]
  }
}
