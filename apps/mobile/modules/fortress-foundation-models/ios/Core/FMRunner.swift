// Runs requests on Apple's on-device model and reports each as events (FoundationModelsEvent in
// packages/providers/src/apple-foundation.ts): text deltas or one structured reply, then exactly one
// "done" or "error". With tools, also "tool-call" events, each waiting for toolResult (FMTools.swift).
// Never touches the network; the model runs on the device.

import Foundation
#if canImport(FoundationModels)
import FoundationModels

public typealias FMEvent = [String: Any]

@available(iOS 26.0, macOS 26.0, *)
public enum FMStatus {
  /// What iOS says about the model, for FoundationModelsStatus.
  public static func of(_ model: SystemLanguageModel) -> FMEvent {
    switch model.availability {
    case .available:
      return ["availability": "available", "contextSize": contextSize(model)]
    case .unavailable(let reason):
      return ["availability": "unavailable", "reason": FMStatus.reason(reason)]
    }
  }

  public static func reason(_ r: SystemLanguageModel.Availability.UnavailableReason) -> String {
    switch r {
    case .deviceNotEligible: return "device-not-eligible"
    case .appleIntelligenceNotEnabled: return "apple-intelligence-off"
    case .modelNotReady: return "model-not-ready"
    @unknown default: return "unknown"
    }
  }

  /// iOS reports the size from 26.4; before that Apple documents 4,096 tokens.
  public static func contextSize(_ model: SystemLanguageModel) -> Int {
    if #available(iOS 26.4, macOS 26.4, *) { return model.contextSize }
    return 4096
  }
}

@available(iOS 26.0, macOS 26.0, *)
public enum FMErrors {
  /// Maps anything the model throws to a provider error (provider-spec §1).
  public static func problem(_ error: Error) -> FMProblem {
    if let p = error as? FMProblem { return p }
    if error is CancellationError { return FMProblem(code: "cancelled", message: "Stopped.") }
    if let e = error as? LanguageModelSession.GenerationError {
      switch e {
      case .exceededContextWindowSize:
        return FMProblem(code: "context-overflow", message: "This conversation is too long for Apple's on-device model. Start a new conversation or send a shorter message.")
      case .guardrailViolation:
        return FMProblem(code: "guardrail", message: "Apple's on-device model declined: its safety guardrails flagged the request or the reply.")
      case .refusal:
        return FMProblem(code: "guardrail", message: "Apple's on-device model refused to answer this.")
      case .assetsUnavailable:
        return FMProblem(code: "unavailable", retryable: true, message: "Apple's on-device model is not ready on this iPhone right now. Apple Intelligence may be off, or the model may still be downloading.")
      case .rateLimited:
        return FMProblem(code: "unavailable", retryable: true, message: "Apple's on-device model is busy. Try again in a moment.")
      case .concurrentRequests:
        return FMProblem(code: "internal", retryable: true, message: "Apple's on-device model is still answering another request.")
      case .unsupportedLanguageOrLocale:
        return FMProblem(code: "unsupported", message: "Apple's on-device model does not support this language yet.")
      case .unsupportedGuide:
        return FMProblem(code: "unsupported", message: "This structured-output schema uses a rule Apple's on-device model does not support.")
      case .decodingFailure:
        return FMProblem(code: "internal", retryable: true, message: "Apple's on-device model could not produce a reply in the requested structure.")
      default:
        return FMProblem(code: "internal", message: "Apple's on-device model failed: \(e.localizedDescription)")
      }
    }
    return FMProblem(code: "internal", message: "Apple's on-device model failed: \(error.localizedDescription)")
  }

  public static func event(_ p: FMProblem) -> FMEvent {
    ["type": "error", "code": p.code, "retryable": p.retryable, "message": p.message]
  }
}

@available(iOS 26.0, macOS 26.0, *)
public enum FMSession {
  /// A session that already holds the instructions and the earlier turns; the prompt is sent next.
  public static func make(_ turns: FMTurns, model: SystemLanguageModel, tools: [FMBridgeTool] = []) -> LanguageModelSession {
    var entries: [Transcript.Entry] = []
    // The model learns of the tools from the instructions entry; the session runs them.
    let definitions = tools.map { Transcript.ToolDefinition(tool: $0) }
    if turns.instructions != nil || !definitions.isEmpty {
      let segments = turns.instructions.map { [text($0)] } ?? []
      entries.append(.instructions(Transcript.Instructions(segments: segments, toolDefinitions: definitions)))
    }
    for turn in turns.history {
      switch turn {
      case .user(let content):
        entries.append(.prompt(Transcript.Prompt(segments: [text(content)])))
      case .assistant(let content):
        entries.append(.response(Transcript.Response(assetIDs: [], segments: [text(content)])))
      }
    }
    return LanguageModelSession(model: model, tools: tools, transcript: Transcript(entries: entries))
  }

  static func text(_ content: String) -> Transcript.Segment {
    .text(Transcript.TextSegment(content: content))
  }
}

/// Keeps the running requests so Stop can cancel them.
@available(iOS 26.0, macOS 26.0, *)
public final class FMRunner: @unchecked Sendable {
  private let lock = NSLock()
  private var tasks: [String: Task<Void, Never>] = [:]
  private let model: SystemLanguageModel
  /// Tool calls waiting for JavaScript, across all requests (call ids are unique).
  public let calls = FMToolCalls()

  public init(model: SystemLanguageModel = .default) {
    self.model = model
  }

  public var running: Int { lock.withLock { tasks.count } }

  /// Starts a request; `emit` receives its events (each with "id") from a background task.
  public func start(id: String, json: String, emit: @escaping @Sendable (FMEvent) -> Void) {
    let model = self.model
    let calls = self.calls
    lock.withLock {
      tasks[id] = Task { [weak self] in
        await FMRunner.run(json: json, model: model, calls: calls) { event in
          var e = event
          e["id"] = id
          emit(e)
        }
        self?.finished(id)
      }
    }
  }

  public func cancel(id: String) {
    let task = lock.withLock { tasks[id] }
    task?.cancel()
  }

  /// JavaScript's answer to a "tool-call" event.
  public func toolResult(callId: String, output: String) {
    calls.answer(callId, output)
  }

  private func finished(_ id: String) {
    lock.withLock { _ = tasks.removeValue(forKey: id) }
  }

  /// One request from start to its single terminal event.
  public static func run(json: String, model: SystemLanguageModel, calls: FMToolCalls = FMToolCalls(), emit: @escaping @Sendable (FMEvent) -> Void) async {
    do {
      let request = try FMRequest.decode(json)
      let turns = try FMTurns.from(request.messages)
      if case .unavailable(let reason) = model.availability {
        throw FMProblem(code: "unavailable", message: "Apple's on-device model is not available (\(FMStatus.reason(reason))).")
      }
      // Each call goes to JavaScript as an event and waits for its answer.
      let made = FMBridgeTool.make(request.tools ?? []) { name, arguments in
        let callId = UUID().uuidString
        return await calls.wait(callId) {
          emit(["type": "tool-call", "callId": callId, "name": name, "arguments": arguments])
        }
      }
      if !made.skipped.isEmpty { emit(["type": "tools-skipped", "names": made.skipped]) }
      let session = FMSession.make(turns, model: model, tools: made.tools)
      let options = GenerationOptions(sampling: nil, temperature: request.temperature, maximumResponseTokens: request.maxOutputTokens)
      if let schema = request.schema {
        let generationSchema = try FMSchema.make(schema)
        let response = try await session.respond(to: turns.prompt, schema: generationSchema, options: options)
        try Task.checkCancellation()
        emit(["type": "structured", "json": response.content.jsonString])
      } else {
        var delta = FMDelta()
        for try await snapshot in session.streamResponse(to: turns.prompt, options: options) {
          try Task.checkCancellation()
          let piece = delta.next(snapshot.content)
          if !piece.isEmpty { emit(["type": "text", "delta": piece]) }
        }
      }
      try Task.checkCancellation()
      emit(["type": "done", "finishReason": "stop"])
    } catch {
      if Task.isCancelled || error is CancellationError {
        emit(["type": "done", "finishReason": "cancelled"])
      } else {
        emit(FMErrors.event(FMErrors.problem(error)))
      }
    }
  }
}
#endif
