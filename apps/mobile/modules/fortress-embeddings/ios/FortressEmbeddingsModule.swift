// The Expo module JavaScript calls (apps/mobile/src/embeddings.ts): languages and embed. The work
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
  }
}
