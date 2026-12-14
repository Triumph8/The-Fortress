// The Expo module JavaScript calls (apps/mobile/src/foundation-models.ts): status, start, cancel,
// toolResult (the answer to a "tool-call" event), and "onEvent" for each request's events. The work is in Core/; this file only bridges.
// FoundationModels is weak-linked, so on iOS before 26 every call reports that it needs iOS 26.

import ExpoModulesCore
#if canImport(FoundationModels)
import FoundationModels
#endif

public final class FortressFoundationModelsModule: Module {
  // Created on first use (iOS 26+ only); held as AnyObject because the type needs iOS 26.
  private var runnerBox: AnyObject?

  public func definition() -> ModuleDefinition {
    Name("FortressFoundationModels")

    Events("onEvent")

    AsyncFunction("status") { () -> [String: Any] in
      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        return FMStatus.of(SystemLanguageModel.default)
      }
      #endif
      return ["availability": "unavailable", "reason": "ios-too-old"]
    }

    Function("start") { (id: String, request: String) in
      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        self.runner().start(id: id, json: request) { [weak self] event in
          self?.sendEvent("onEvent", event.mapValues { $0 as Any? })
        }
        return
      }
      #endif
      self.sendEvent("onEvent", [
        "id": id, "type": "error", "code": "unavailable", "retryable": false,
        "message": "Apple's on-device model needs iOS 26 or later.",
      ])
    }

    Function("cancel") { (id: String) in
      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        (self.runnerBox as? FMRunner)?.cancel(id: id)
      }
      #endif
    }

    Function("toolResult") { (callId: String, output: String) in
      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        (self.runnerBox as? FMRunner)?.toolResult(callId: callId, output: output)
      }
      #endif
    }
  }

  #if canImport(FoundationModels)
  @available(iOS 26.0, *)
  private func runner() -> FMRunner {
    if let r = runnerBox as? FMRunner { return r }
    let r = FMRunner()
    runnerBox = r
    return r
  }
  #endif
}
