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
  case notDownloaded(String)

  public var message: String {
    switch self {
    case let .unavailable(code): return "This device has no built-in sentence embedding for \(code)."
    case let .notDownloaded(code): return "Apple's \(code) embedding is not downloaded yet. Download it in the Library (Internet must be on)."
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

  // One lock for everything here: NLEmbedding is not documented as thread-safe.
  private static let lock = NSLock()
  // The list is worked out once per launch. Only the embedding in use stays loaded (each is a model
  // in memory), so checking every language does not keep them all.
  private static var listed: [NLEmbedLanguage]?
  private static var current: (code: String, embedding: NLEmbedding)?

  public static func languages() -> [NLEmbedLanguage] {
    lock.lock()
    defer { lock.unlock() }
    if let l = listed { return l }
    let l = candidates.compactMap { lang -> NLEmbedLanguage? in
      guard let e = NLEmbedding.sentenceEmbedding(for: lang) else { return nil }
      return NLEmbedLanguage(code: lang.rawValue, dimension: e.dimension, revision: e.revision)
    }
    listed = l
    return l
  }

  private static func embedding(_ code: String) -> NLEmbedding? { // call with the lock held
    if let c = current, c.code == code { return c.embedding }
    guard let e = NLEmbedding.sentenceEmbedding(for: NLLanguage(rawValue: code)) else { return nil }
    current = (code, e)
    return e
  }

  public static func embed(_ texts: [String], language code: String) throws -> (language: NLEmbedLanguage, vectors: [[Double]]) {
    lock.lock()
    defer { lock.unlock() }
    guard let e = embedding(code) else { throw NLEmbedError.unavailable(code) }
    let zero = [Double](repeating: 0, count: e.dimension)
    let vectors = texts.map { text -> [Double] in
      let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
      return t.isEmpty ? zero : (e.vector(for: t) ?? zero)
    }
    return (NLEmbedLanguage(code: code, dimension: e.dimension, revision: e.revision), vectors)
  }
}
