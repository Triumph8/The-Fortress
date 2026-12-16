// The Expo module JavaScript calls (apps/mobile/src/embeddings.ts): languages and embed for the
// built-in sentence embeddings; contextualLanguages, requestContextualAssets and embedContextual for
// Apple's contextual embedding (D20). The work
// is in Core/; this file only bridges. A refusal is { ok: false, message }.

import ExpoModulesCore

public final class FortressEmbeddingsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("FortressEmbeddings")

    AsyncFunction("languages") { () -> [[String: Any]] in
      NLEmbed.languages().map { ["code": $0.code, "dimension": $0.dimension, "revision": $0.revision] }
    }

    AsyncFunction("embed") { (texts: [String], language: String) -> [String: Any] in
      do {
        let r = try NLEmbed.embed(texts, language: language)
        return ["ok": true, "dimension": r.language.dimension, "revision": r.language.revision, "vectors": r.vectors]
      } catch let e as NLEmbedError {
        return ["ok": false, "message": e.message]
      } catch {
        return ["ok": false, "message": error.localizedDescription]
      }
    }

    AsyncFunction("contextualLanguages") { () -> [[String: Any]] in
      guard #available(iOS 17, *) else { return [] }
      return NLContextual.languages().map {
        ["code": $0.code, "dimension": $0.dimension, "revision": $0.revision, "assets": $0.assets, "maxTokens": $0.maxTokens, "model": $0.model]
      }
    }

    AsyncFunction("requestContextualAssets") { (language: String, promise: Promise) in
      guard #available(iOS 17, *) else { return promise.resolve(["ok": false, "message": "Needs iOS 17 or later."]) }
      Task {
        do {
          let available = try await NLContextual.requestAssets(language)
          promise.resolve(["ok": true, "available": available])
        } catch let e as NLEmbedError {
          promise.resolve(["ok": false, "message": e.message])
        } catch {
          promise.resolve(["ok": false, "message": error.localizedDescription])
        }
      }
    }

    AsyncFunction("embedContextual") { (texts: [String], language: String) -> [String: Any] in
      guard #available(iOS 17, *) else { return ["ok": false, "message": "Needs iOS 17 or later."] }
      do {
        let r = try NLContextual.embed(texts, language: language)
        return ["ok": true, "dimension": r.language.dimension, "revision": r.language.revision, "vectors": r.vectors]
      } catch let e as NLEmbedError {
        return ["ok": false, "message": e.message]
      } catch {
        return ["ok": false, "message": error.localizedDescription]
      }
    }
  }
}
