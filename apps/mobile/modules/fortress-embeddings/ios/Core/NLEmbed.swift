// Sentence embeddings from NaturalLanguage, on the device. Only embeddings the system already has
// are used: NLEmbedding.sentenceEmbedding(for:) returns nil for a language without one, and that
// language is simply not offered. Nothing is downloaded and nothing leaves the device.
// A text the embedding cannot place gets a zero vector, which the search treats as "no match".

import Foundation
import NaturalLanguage

public struct NLEmbedLanguage: Equatable {
  public let code: String // BCP 47, e.g. "en"
  public let dimension: Int
  public let revision: Int
}

public enum NLEmbedError: Error, Equatable {
  case unavailable(String)

  public var message: String {
    switch self {
    case let .unavailable(code): return "This device has no built-in sentence embedding for \(code)."
    }
  }
}

public enum NLEmbed {
  /* Languages to look for; the system decides which it has. */
  static let candidates: [NLLanguage] = [
    .english, .french, .german, .spanish, .italian, .portuguese, .dutch, .swedish, .danish, .norwegian, .finnish,
    .polish, .czech, .russian, .ukrainian, .turkish, .greek, .hebrew, .arabic, .hindi, .japanese, .korean,
    .simplifiedChinese, .traditionalChinese, .vietnamese, .thai, .indonesian,
  ]

  private static let lock = NSLock()
  private static var cache: [String: NLEmbedding] = [:]

  public static func languages() -> [NLEmbedLanguage] {
    candidates.compactMap { lang in
      guard let e = embedding(lang.rawValue) else { return nil }
      return NLEmbedLanguage(code: lang.rawValue, dimension: e.dimension, revision: e.revision)
    }
  }

  static func embedding(_ code: String) -> NLEmbedding? {
    lock.lock()
    defer { lock.unlock() }
    if let e = cache[code] { return e }
    guard let e = NLEmbedding.sentenceEmbedding(for: NLLanguage(rawValue: code)) else { return nil }
    cache[code] = e
    return e
  }

  public static func embed(_ texts: [String], language code: String) throws -> (language: NLEmbedLanguage, vectors: [[Double]]) {
    guard let e = embedding(code) else { throw NLEmbedError.unavailable(code) }
    lock.lock() // NLEmbedding is not documented as thread-safe
    defer { lock.unlock() }
    let zero = [Double](repeating: 0, count: e.dimension)
    let vectors = texts.map { text -> [Double] in
      let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
      return t.isEmpty ? zero : (e.vector(for: t) ?? zero)
    }
    return (NLEmbedLanguage(code: code, dimension: e.dimension, revision: e.revision), vectors)
  }
}
