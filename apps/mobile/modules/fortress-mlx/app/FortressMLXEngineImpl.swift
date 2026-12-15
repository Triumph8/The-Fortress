// MLX models for The Fortress (M6b): the engine the FortressMLX Expo module finds by name. It is
// compiled into the app target, not the pod, because MLX is published only as a Swift package
// (plugins/with-mlx.js copies this file into the generated project and adds the packages, pinned:
// mlx-swift-lm 3.32.3, mlx-swift 0.32.3, swift-transformers 1.3.0).
//
// It reads model files that are already on the phone; it never reaches the network (the app's
// gateway downloads them). In the iOS Simulator it reports "simulator" and runs nothing: MLX
// needs GPU features the Simulator lacks.
import Foundation
// internal, as in Expo's generated ExpoModulesProvider.swift: Swift 6 rejects mixing a plain import
// with an internal one. Nothing here is public; @objc still registers the class by name.
internal import FortressMLX
import Metal
import MLX
import MLXLLM
import MLXLMCommon
import Tokenizers
import os

// MARK: - Tokenizer: swift-transformers seen as MLXLMCommon's Tokenizer, loaded from the model's folder only.

struct FortressTokenizerLoader: MLXLMCommon.TokenizerLoader {
  func load(from directory: URL) async throws -> any MLXLMCommon.Tokenizer {
    let upstream = try await Tokenizers.AutoTokenizer.from(modelFolder: directory)
    return FortressTokenizer(upstream: upstream)
  }
}

struct FortressTokenizer: MLXLMCommon.Tokenizer, @unchecked Sendable {
  let upstream: any Tokenizers.Tokenizer

  func encode(text: String, addSpecialTokens: Bool) -> [Int] { upstream.encode(text: text, addSpecialTokens: addSpecialTokens) }
  func decode(tokenIds: [Int], skipSpecialTokens: Bool) -> String { upstream.decode(tokens: tokenIds, skipSpecialTokens: skipSpecialTokens) }
  func convertTokenToId(_ token: String) -> Int? { upstream.convertTokenToId(token) }
  func convertIdToToken(_ id: Int) -> String? { upstream.convertIdToToken(id) }
  var bosToken: String? { upstream.bosToken }
  var eosToken: String? { upstream.eosToken }
  var unknownToken: String? { upstream.unknownToken }

  func applyChatTemplate(messages: [[String: any Sendable]], tools: [[String: any Sendable]]?, additionalContext: [String: any Sendable]?) throws -> [Int] {
    do {
      return try upstream.applyChatTemplate(messages: messages, tools: tools, additionalContext: additionalContext)
    } catch Tokenizers.TokenizerError.missingChatTemplate {
      throw MLXLMCommon.TokenizerError.missingChatTemplate
    }
  }
}

// MARK: - One model kept loaded; another folder replaces it.

actor FortressModelHolder {
  private var directory: URL?
  private var current: ModelContainer?

  func container(for url: URL) async throws -> ModelContainer {
    if let current, directory == url { return current }
    current = nil
    directory = nil
    MLX.Memory.clearCache()
    let loaded = try await LLMModelFactory.shared.loadContainer(from: url, using: FortressTokenizerLoader())
    current = loaded
    directory = url
    return loaded
  }
}

// MARK: - Requests (providers/src/mlx.ts MlxRequest)

struct FortressMLXRequest: Decodable {
  struct Message: Decodable {
    let role: String
    let content: String
  }
  let directory: String
  let family: String
  let messages: [Message]
  let temperature: Double?
  let maxOutputTokens: Int?
  let contextWindow: Int
}

final class FortressMLXTaskRun: NSObject, FortressMLXRun {
  private let task: Task<Void, Never>
  init(_ task: Task<Void, Never>) { self.task = task }
  func cancel() { task.cancel() }
}

@objc(FortressMLXEngineImpl)
final class FortressMLXEngineImpl: NSObject, FortressMLXEngine {
  private let holder = FortressModelHolder()

  required override init() {
    super.init()
  }

  func status() -> [String: Any] {
    #if targetEnvironment(simulator)
    return ["availability": "unavailable", "reason": "simulator"]
    #else
    guard let device = MTLCreateSystemDefaultDevice(), device.supportsFamily(.metal3) else {
      return ["availability": "unavailable", "reason": "no-metal"]
    }
    return ["availability": "available", "memoryBytes": Int(os_proc_available_memory())]
    #endif
  }

  func start(_ requestJSON: String, onEvent: @escaping ([String: Any]) -> Void) -> FortressMLXRun {
    let holder = self.holder
    let task = Task.detached(priority: .userInitiated) {
      await FortressMLXEngineImpl.run(requestJSON, holder: holder, onEvent: onEvent)
    }
    return FortressMLXTaskRun(task)
  }

  static func fail(_ onEvent: ([String: Any]) -> Void, _ code: String, _ message: String, retryable: Bool = false) {
    onEvent(["type": "error", "code": code, "retryable": retryable, "message": message])
  }

  static func run(_ json: String, holder: FortressModelHolder, onEvent: @escaping ([String: Any]) -> Void) async {
    #if targetEnvironment(simulator)
    fail(onEvent, "unavailable", "MLX models cannot run in the iOS Simulator.")
    #else
    let request: FortressMLXRequest
    do {
      request = try JSONDecoder().decode(FortressMLXRequest.self, from: Data(json.utf8))
    } catch {
      return fail(onEvent, "internal", "The request to the MLX model was not valid: \(error.localizedDescription)")
    }
    do {
      // A small buffer cache: the phone's memory is shared with everything else.
      MLX.Memory.cacheLimit = 32 * 1024 * 1024
      let container = try await holder.container(for: URL(fileURLWithPath: request.directory, isDirectory: true))
      if Task.isCancelled { return onEvent(["type": "done", "finishReason": "cancelled"]) }

      let chat: [MLXLMCommon.Chat.Message] = request.messages.map { m in
        switch m.role {
        case "system": return .system(m.content)
        case "assistant": return .assistant(m.content)
        default: return .user(m.content)
        }
      }
      // Qwen3 can think aloud first; the Fortress asks it not to (and drops any that still arrives).
      let extra: [String: any Sendable]? = request.family == "qwen3" ? ["enable_thinking": false] : nil
      let input = try await container.prepare(input: MLXLMCommon.UserInput(chat: chat, additionalContext: extra))
      let promptTokens = input.text.tokens.size
      if promptTokens >= request.contextWindow {
        return fail(onEvent, "context-overflow", "The conversation is too long for this model (\(promptTokens) of \(request.contextWindow) tokens). Start a new conversation or shorten it.")
      }
      let room = request.contextWindow - promptTokens
      let parameters = MLXLMCommon.GenerateParameters(
        maxTokens: min(request.maxOutputTokens ?? 1024, room),
        temperature: Float(request.temperature ?? 0.6),
        topP: 0.95
      )
      var finish = "stop"
      let stream = try await container.generate(input: input, parameters: parameters)
      for await item in stream {
        if Task.isCancelled { break }
        switch item {
        case .chunk(let text):
          if !text.isEmpty { onEvent(["type": "text", "delta": text]) }
        case .info(let info):
          if case .length = info.stopReason { finish = "length" }
        default:
          break
        }
      }
      onEvent(["type": "done", "finishReason": Task.isCancelled ? "cancelled" : finish])
    } catch {
      if Task.isCancelled { return onEvent(["type": "done", "finishReason": "cancelled"]) }
      fail(onEvent, "internal", "The MLX model failed: \(error.localizedDescription)")
    }
    #endif
  }
}
