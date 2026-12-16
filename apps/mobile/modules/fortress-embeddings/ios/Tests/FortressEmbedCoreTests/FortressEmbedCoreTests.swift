// Tests for the embeddings core on a Mac: the system offers an English sentence embedding, vectors
// have its dimension, related sentences are closer than unrelated ones, empty text gets a zero
// vector, and a language the system lacks is refused rather than downloaded. Results are printed
// as GitHub notices so the CI summary shows what NaturalLanguage returned.

import Foundation
import XCTest
@testable import FortressEmbedCore

private func cosine(_ a: [Double], _ b: [Double]) -> Double {
  var dot = 0.0, na = 0.0, nb = 0.0
  for i in a.indices { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  return na > 0 && nb > 0 ? dot / (na * nb).squareRoot() : 0
}

final class EmbedTests: XCTestCase {
  func testListsBuiltInLanguages() {
    let langs = NLEmbed.languages()
    print("::notice title=NaturalLanguage sentence embeddings::\(langs.map { "\($0.code) (\($0.dimension)d, r\($0.revision))" }.joined(separator: ", "))")
    XCTAssertTrue(langs.contains { $0.code == "en" }, "\(langs)")
  }

  func testRelatedSentencesAreCloser() throws {
    let r = try NLEmbed.embed([
      "How do I keep water from freezing in winter?",
      "Insulate the water tank so it does not freeze in the cold.",
      "The novel's hero sails to a distant island.",
      "   ",
    ], language: "en")
    XCTAssertEqual(r.vectors.count, 4)
    XCTAssertTrue(r.vectors.allSatisfy { $0.count == r.language.dimension })
    let related = cosine(r.vectors[0], r.vectors[1])
    let unrelated = cosine(r.vectors[0], r.vectors[2])
    print("::notice title=NaturalLanguage similarity::related=\(String(format: "%.3f", related)) unrelated=\(String(format: "%.3f", unrelated)) dims=\(r.language.dimension)")
    XCTAssertGreaterThan(related, unrelated)
    XCTAssertEqual(r.vectors[3], [Double](repeating: 0, count: r.language.dimension))
  }

  func testUnknownLanguageIsRefused() {
    XCTAssertThrowsError(try NLEmbed.embed(["x"], language: "tlh")) { XCTAssertEqual($0 as? NLEmbedError, .unavailable("tlh")) }
  }
}

// Apple's contextual embedding (D20). GitHub's Macs may not have its files; the test does not
// download them (that is the owner's choice on the iPhone), so with no files it checks the refusal.
final class ContextualTests: XCTestCase {
  func testContextualEmbedding() throws {
    let langs = NLContextual.languages()
    print("::notice title=NaturalLanguage contextual embeddings::\(langs.map { "\($0.code) (\($0.dimension)d, r\($0.revision), \($0.assets ? "files on device" : "not downloaded"), \($0.model))" }.joined(separator: ", "))")
    guard let en = langs.first(where: { $0.code == "en" }) else { throw XCTSkip("no contextual embedding for English on this system") }
    guard en.assets else {
      XCTAssertThrowsError(try NLContextual.embed(["x"], language: "en")) { XCTAssertEqual($0 as? NLEmbedError, .notDownloaded("en")) }
      return
    }
    let r = try NLContextual.embed([
      "How do I keep water from freezing in winter?",
      "Insulate the water tank so it does not freeze in the cold.",
      "The novel's hero sails to a distant island.",
      "  ",
    ], language: "en")
    XCTAssertTrue(r.vectors.allSatisfy { $0.count == en.dimension })
    let related = cosine(r.vectors[0], r.vectors[1]), unrelated = cosine(r.vectors[0], r.vectors[2])
    print("::notice title=Contextual similarity::related=\(String(format: "%.3f", related)) unrelated=\(String(format: "%.3f", unrelated)) dims=\(en.dimension)")
    XCTAssertGreaterThan(related, unrelated)
    XCTAssertEqual(r.vectors[3], [Double](repeating: 0, count: en.dimension))
  }

  func testUnknownLanguageIsRefused() {
    XCTAssertThrowsError(try NLContextual.embed(["x"], language: "tlh")) { XCTAssertEqual($0 as? NLEmbedError, .unavailable("tlh")) }
  }
}
