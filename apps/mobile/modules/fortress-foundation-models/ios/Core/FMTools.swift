// Tool calling for Apple's on-device model (contracts/tools-spec.md §6). JavaScript sends the tools
// it offers with the request. When the model calls one, Swift sends a "tool-call" event and waits;
// the orchestrator in JavaScript decides, asks the person if needed, runs the tool and answers with
// toolResult(callId, output). Swift never runs a tool itself.

import Foundation

/// A tool as JavaScript offers it: its name for the model, what it does, and a JSON Schema for its
/// arguments (the structured-output subset, provider-spec §5; an object with no properties is allowed).
public struct FMToolSpec: Decodable, Equatable, Sendable {
  public let name: String
  public let description: String
  public let parameters: JSONValue
}

/// Calls waiting for JavaScript's answer, by call id. A stopped request answers its waiting call
/// itself, so the model's session can end.
public final class FMToolCalls: @unchecked Sendable {
  public static let stopped = "Stopped by the user before this tool ran."

  private let lock = NSLock()
  private var waiting: [String: CheckedContinuation<String, Never>] = [:]
  private var cancelled: Set<String> = []

  public init() {}

  public var count: Int { lock.withLock { waiting.count } }

  /// Registers the call, then `send`s it to JavaScript, then waits for `answer`.
  public func wait(_ callId: String, send: () -> Void) async -> String {
    await withTaskCancellationHandler {
      await withCheckedContinuation { (c: CheckedContinuation<String, Never>) in
        let stoppedFirst = lock.withLock { () -> Bool in
          if cancelled.remove(callId) != nil { return true }
          waiting[callId] = c
          return false
        }
        if stoppedFirst {
          c.resume(returning: FMToolCalls.stopped)
        } else {
          send()
        }
      }
    } onCancel: {
      let c = self.lock.withLock { () -> CheckedContinuation<String, Never>? in
        if let c = self.waiting.removeValue(forKey: callId) { return c }
        self.cancelled.insert(callId) // stopped before the wait began
        return nil
      }
      c?.resume(returning: FMToolCalls.stopped)
    }
  }

  /// JavaScript's answer. An unknown or already answered id is ignored.
  public func answer(_ callId: String, _ output: String) {
    let c = lock.withLock { waiting.removeValue(forKey: callId) }
    c?.resume(returning: output)
  }
}

#if canImport(FoundationModels)
import FoundationModels

/// One of JavaScript's tools, as FoundationModels sees it. Its arguments arrive as GeneratedContent
/// shaped by `parameters`, and go to JavaScript as JSON.
@available(iOS 26.0, macOS 26.0, *)
public struct FMBridgeTool: Tool {
  public typealias Arguments = GeneratedContent
  public typealias Output = String

  public let name: String
  public let description: String
  public let parameters: GenerationSchema
  public var includesSchemaInInstructions: Bool { true }
  let ask: @Sendable (_ name: String, _ argumentsJSON: String) async -> String

  public init(name: String, description: String, parameters: GenerationSchema, ask: @escaping @Sendable (String, String) async -> String) {
    self.name = name
    self.description = description
    self.parameters = parameters
    self.ask = ask
  }

  public func call(arguments: GeneratedContent) async throws -> String {
    await ask(name, arguments.jsonString)
  }

  /// The tools whose arguments fit what Apple's model can generate; the others are left out
  /// (reported in `skipped`), so one unusual tool does not stop the rest.
  public static func make(_ specs: [FMToolSpec], ask: @escaping @Sendable (String, String) async -> String) -> (tools: [FMBridgeTool], skipped: [String]) {
    var tools: [FMBridgeTool] = []
    var skipped: [String] = []
    for spec in specs {
      if let schema = try? FMSchema.arguments(spec.parameters, tool: spec.name) {
        tools.append(FMBridgeTool(name: spec.name, description: spec.description, parameters: schema, ask: ask))
      } else {
        skipped.append(spec.name)
      }
    }
    return (tools, skipped)
  }
}
#endif
