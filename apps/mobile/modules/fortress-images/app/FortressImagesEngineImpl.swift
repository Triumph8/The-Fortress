// On-device images for The Fortress (D23, contracts/images-spec.md): the engine the
// FortressImages Expo module finds by name. It is compiled into the app target, not the pod,
// because Apple's Stable Diffusion code (ml-stable-diffusion 1.1.1) is published only as a Swift
// package (added by plugins/with-mlx.js, pinned exactly).
//
// It reads a model folder the app downloaded and checked (Core ML: TextEncoder, Unet, VAEDecoder,
// merges.txt, vocab.json), runs on the CPU and Neural Engine with reduced memory (each part is
// loaded only while it runs), and writes one PNG where the app asks. No network. In the iOS
// Simulator it reports "simulator" and runs nothing.
import CoreML
import Foundation
import UIKit
import os
internal import FortressImages
import StableDiffusion

struct FortressImageRequest: Decodable {
  let directory: String
  let prompt: String
  let negativePrompt: String
  let steps: Int
  let seed: UInt32
  let guidance: Double
  let output: String
}

final class FortressImagesTaskRun: NSObject, FortressImagesRun {
  private let task: Task<Void, Never>
  init(_ task: Task<Void, Never>) { self.task = task }
  func cancel() { task.cancel() }
}

@objc(FortressImagesEngineImpl)
final class FortressImagesEngineImpl: NSObject, FortressImagesEngine {
  required override init() {
    super.init()
  }

  func status() -> [String: Any] {
    #if targetEnvironment(simulator)
    return ["availability": "unavailable", "reason": "simulator"]
    #else
    return ["availability": "available", "memoryBytes": Int(os_proc_available_memory())]
    #endif
  }

  func start(_ requestJSON: String, onEvent: @escaping ([String: Any]) -> Void) -> FortressImagesRun {
    let task = Task.detached(priority: .userInitiated) {
      FortressImagesEngineImpl.run(requestJSON, onEvent: onEvent)
    }
    return FortressImagesTaskRun(task)
  }

  static func fail(_ onEvent: ([String: Any]) -> Void, _ code: String, _ message: String) {
    onEvent(["type": "error", "code": code, "message": message])
  }

  static func run(_ json: String, onEvent: @escaping ([String: Any]) -> Void) {
    #if targetEnvironment(simulator)
    fail(onEvent, "unavailable", "Images cannot be made in the iOS Simulator.")
    #else
    let request: FortressImageRequest
    do {
      request = try JSONDecoder().decode(FortressImageRequest.self, from: Data(json.utf8))
    } catch {
      return fail(onEvent, "internal", "The image request was not valid: \(error.localizedDescription)")
    }
    do {
      onEvent(["type": "stage", "stage": "loading"])
      let config = MLModelConfiguration()
      config.computeUnits = .cpuAndNeuralEngine
      let pipeline = try StableDiffusionPipeline(
        resourcesAt: URL(fileURLWithPath: request.directory, isDirectory: true),
        controlNet: [],
        configuration: config,
        disableSafety: true, // this model has no safety checker (see images-spec §1)
        reduceMemory: true
      )
      try pipeline.loadResources()
      defer { pipeline.unloadResources() }
      if Task.isCancelled { return onEvent(["type": "cancelled"]) }

      var settings = StableDiffusionPipeline.Configuration(prompt: request.prompt)
      settings.negativePrompt = request.negativePrompt
      settings.stepCount = request.steps
      settings.seed = request.seed
      settings.guidanceScale = Float(request.guidance)
      settings.schedulerType = .dpmSolverMultistepScheduler
      settings.disableSafety = true
      onEvent(["type": "stage", "stage": "generating"])
      let images = try pipeline.generateImages(configuration: settings) { progress in
        onEvent(["type": "progress", "step": progress.step + 1, "of": progress.stepCount])
        return !Task.isCancelled
      }
      if Task.isCancelled { return onEvent(["type": "cancelled"]) }
      guard let first = images.first, let image = first, let png = UIImage(cgImage: image).pngData() else {
        return fail(onEvent, "internal", "The model finished without an image.")
      }
      onEvent(["type": "stage", "stage": "saving"])
      try png.write(to: URL(fileURLWithPath: request.output), options: .atomic)
      onEvent(["type": "done", "path": request.output, "width": image.width, "height": image.height])
    } catch {
      if Task.isCancelled { return onEvent(["type": "cancelled"]) }
      fail(onEvent, "internal", "The image model failed: \(error.localizedDescription)")
    }
    #endif
  }
}
