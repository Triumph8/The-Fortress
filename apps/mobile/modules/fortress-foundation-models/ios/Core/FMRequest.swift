// The request JavaScript sends (FoundationModelsRequest in packages/providers/src/apple-foundation.ts),
// as one JSON string so nothing depends on how the bridge converts nested objects and numbers.
// Plain Swift: no FoundationModels here, so it builds and is tested on any Mac.

import Foundation

public enum JSONValue: Decodable, Equatable, Sendable {
  case null
  case bool(Bool)
  case number(Double)
  case string(String)
  case array([JSONValue])
  case object([String: JSONValue])

  public init(from decoder: Decoder) throws {
    let c = try decoder.singleValueContainer()
    if c.decodeNil() {
      self = .null
    } else if let b = try? c.decode(Bool.self) {
      self = .bool(b)
    } else if let n = try? c.decode(Double.self) {
      self = .number(n)
    } else if let s = try? c.decode(String.self) {
      self = .string(s)
    } else if let a = try? c.decode([JSONValue].self) {
      self = .array(a)
    } else {
      self = .object(try c.decode([String: JSONValue].self))
    }
  }

  var string: String? { if case .string(let s) = self { return s } else { return nil } }
  var array: [JSONValue]? { if case .array(let a) = self { return a } else { return nil } }
  var object: [String: JSONValue]? { if case .object(let o) = self { return o } else { return nil } }
  var number: Double? { if case .number(let n) = self { return n } else { return nil } }
  /// A whole number, or nil (also for 1.5).
  var int: Int? {
    guard let n = number, n.rounded() == n, abs(n) < 1e15 else { return nil }
    return Int(n)
  }
}

public struct FMMessage: Decodable, Equatable, Sendable {
  public let role: String
  public let content: String
}

public struct FMRequest: Decodable, Sendable {
  public let messages: [FMMessage]
  public let temperature: Double?
  public let maxOutputTokens: Int?
  public let schema: JSONValue?
  /// Tools the model may call (FMTools.swift); absent when none are offered.
  public let tools: [FMToolSpec]?

  public static func decode(_ json: String) throws -> FMRequest {
    do {
      return try JSONDecoder().decode(FMRequest.self, from: Data(json.utf8))
    } catch {
      throw FMProblem(code: "internal", message: "The app sent Apple's model a request it could not read.")
    }
  }
}

/// An error with a provider error code (provider-spec §1) and a message for the person.
public struct FMProblem: Error, Equatable, Sendable {
  public let code: String
  public let retryable: Bool
  public let message: String

  public init(code: String, retryable: Bool = false, message: String) {
    self.code = code
    self.retryable = retryable
    self.message = message
  }
}

/// What the model is given: instructions (the system messages), earlier turns, and the new prompt.
public struct FMTurns: Equatable, Sendable {
  public enum Turn: Equatable, Sendable {
    case user(String)
    case assistant(String)
  }

  public let instructions: String?
  public let history: [Turn]
  public let prompt: String

  /// The last message must be the person's; system messages anywhere become the instructions.
  public static func from(_ messages: [FMMessage]) throws -> FMTurns {
    guard let last = messages.last, last.role == "user" else {
      throw FMProblem(code: "internal", message: "There is no message for Apple's model to answer.")
    }
    let earlier = messages.dropLast()
    let system = earlier.filter { $0.role == "system" }.map(\.content).joined(separator: "\n\n")
    let history: [Turn] = earlier.compactMap { m in
      switch m.role {
      case "user": return .user(m.content)
      case "assistant": return .assistant(m.content)
      default: return nil
      }
    }
    return FMTurns(instructions: system.isEmpty ? nil : system, history: history, prompt: last.content)
  }
}

/// Turns the model's cumulative snapshots into the pieces that are new. Compared by Unicode scalars,
/// so a character that grows (an accent or an emoji sequence arriving in parts) is not lost.
public struct FMDelta: Sendable {
  private var sent = ""

  public init() {}

  public mutating func next(_ snapshot: String) -> String {
    let previous = sent.unicodeScalars
    let current = snapshot.unicodeScalars
    sent = snapshot
    guard current.starts(with: previous) else {
      // The model revised earlier text. What was shown cannot be taken back; continue from here.
      return ""
    }
    return String(current.dropFirst(previous.count))
  }
}
