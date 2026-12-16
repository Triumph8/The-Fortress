// Apple's contextual embedding (NaturalLanguage's NLContextualEmbedding, iOS 17+), for semantic
// search on iPhones whose iOS has no built-in sentence embedding (decision D20, option a).
// Its files may not be on the device: they are fetched only by requestAssets, which the app calls
// after the owner confirms and only with the Internet switch on. iOS makes that download itself.
// It gives a vector per token; a passage's vector is their mean. Empty text gets a zero vector.

import Foundation
import NaturalLanguage

public struct NLContextualLanguage: Equatable {
  public let code: String // BCP 47, e.g. "en"
  public let dimension: Int
  public let revision: Int
  public let assets: Bool // its files are on the device
  public let maxTokens: Int
  public let model: String // one model serves several languages of a script
}

@available(iOS 17, macOS 14, *)
public enum NLContextual {
  private static let lock = NSLock()
  private static var current: (code: String, embedding: NLContextualEmbedding)?

  private static func describe(_ lang: NLLanguage, _ e: NLContextualEmbedding) -> NLContextualLanguage {
    NLContextualLanguage(code: lang.rawValue, dimension: e.dimension, revision: e.revision, assets: e.hasAvailableAssets,
                         maxTokens: e.maximumSequenceLength, model: e.modelIdentifier)
  }

  /* Every candidate language iOS has a contextual embedding for, downloaded or not. */
  public static func languages() -> [NLContextualLanguage] {
    NLEmbed.candidates.compactMap { lang in NLContextualEmbedding(language: lang).map { describe(lang, $0) } }
  }

  /* Asks iOS for the embedding's files (a download from Apple when they are missing). True when they are now on the device. */
  public static func requestAssets(_ code: String) async throws -> Bool {
    guard let e = NLContextualEmbedding(language: NLLanguage(rawValue: code)) else { throw NLEmbedError.unavailable(code) }
    if e.hasAvailableAssets { return true }
    return try await e.requestAssets() == .available
  }

  private static func embedding(_ code: String) throws -> NLContextualEmbedding { // call with the lock held
    if let c = current, c.code == code { return c.embedding }
    guard let e = NLContextualEmbedding(language: NLLanguage(rawValue: code)) else { throw NLEmbedError.unavailable(code) }
    guard e.hasAvailableAssets else { throw NLEmbedError.notDownloaded(code) }
    try e.load()
    current = (code, e)
    return e
  }

  public static func embed(_ texts: [String], language code: String) throws -> (language: NLContextualLanguage, vectors: [[Double]]) {
    lock.lock()
    defer { lock.unlock() }
    let e = try embedding(code)
    let lang = NLLanguage(rawValue: code)
    let zero = [Double](repeating: 0, count: e.dimension)
    // Past the model's token limit the rest of a passage would not count; keep the input near it.
    let maxChars = max(512, e.maximumSequenceLength * 4)
    let vectors = try texts.map { text -> [Double] in
      let t = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(maxChars))
      if t.isEmpty { return zero }
      let r = try e.embeddingResult(for: t, language: lang)
      var sum = zero
      var n = 0
      r.enumerateTokenVectors(in: t.startIndex..<t.endIndex) { v, _ in
        for i in 0..<min(v.count, sum.count) { sum[i] += v[i] }
        n += 1
        return true
      }
      return n == 0 ? zero : sum.map { $0 / Double(n) }
    }
    return (describe(lang, e), vectors)
  }
}
