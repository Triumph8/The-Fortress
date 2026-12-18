// The Expo module for on-device images (D23). It holds no Stable Diffusion code: the engine is
// compiled into the app target (FortressImagesEngineImpl.swift, see the podspec) and found here by
// name. Without it (a build without images) the module reports "not-in-build".
// No network: model files are downloaded by the app's network gateway, never from Swift.
import ExpoModulesCore
import Foundation

@objc public protocol FortressImagesRun: NSObjectProtocol {
  func cancel()
}

@objc public protocol FortressImagesEngine: NSObjectProtocol {
  init()
  /// ["availability": "available" | "unavailable", "reason": String?, "memoryBytes": Int?]
  func status() -> [String: Any]
  /// Starts one image (JSON, see src/images.ts ImageRequest). Events until "done", "cancelled" or "error".
  func start(_ requestJSON: String, onEvent: @escaping ([String: Any]) -> Void) -> FortressImagesRun
}

public class FortressImagesModule: Module {
  private lazy var engine: FortressImagesEngine? = {
    guard let cls = NSClassFromString("FortressImagesEngineImpl") as? FortressImagesEngine.Type else { return nil }
    return cls.init()
  }()
  private var runs: [String: FortressImagesRun] = [:]
  private let lock = NSLock()

  private func forget(_ id: String) {
    lock.lock()
    runs[id] = nil
    lock.unlock()
  }

  public func definition() -> ModuleDefinition {
    Name("FortressImages")
    Events("onEvent")

    AsyncFunction("status") { () -> [String: Any] in
      guard let engine = self.engine else { return ["availability": "unavailable", "reason": "not-in-build"] }
      return engine.status()
    }

    Function("start") { (id: String, request: String) in
      guard let engine = self.engine else {
        self.sendEvent("onEvent", ["id": id, "type": "error", "code": "unavailable", "message": "This build of the app does not include image generation."])
        return
      }
      let run = engine.start(request) { [weak self] event in
        var payload = event
        payload["id"] = id
        if let type = event["type"] as? String, type == "done" || type == "cancelled" || type == "error" { self?.forget(id) }
        self?.sendEvent("onEvent", payload)
      }
      self.lock.lock()
      self.runs[id] = run
      self.lock.unlock()
    }

    Function("cancel") { (id: String) in
      self.lock.lock()
      let run = self.runs[id]
      self.lock.unlock()
      run?.cancel()
    }

    // Model files are large and can be downloaded again, so they stay out of iCloud and computer backups.
    AsyncFunction("excludeFromBackup") { (path: String) in
      var url = URL(fileURLWithPath: path)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try url.setResourceValues(values)
    }
  }
}
