// The structured-output JSON Schema subset (provider-spec §5; checked first in TypeScript by
// checkResponseSchema) as a FoundationModels DynamicGenerationSchema, for guided generation.

import Foundation
#if canImport(FoundationModels)
import FoundationModels

@available(iOS 26.0, macOS 26.0, *)
public enum FMSchema {
  public static func make(_ json: JSONValue) throws -> GenerationSchema {
    let root = try node(json, name: "Reply")
    do {
      return try GenerationSchema(root: root, dependencies: [])
    } catch {
      throw FMProblem(code: "unsupported", message: "Apple's model cannot use this schema: \(error.localizedDescription)")
    }
  }

  /// A tool's arguments: like a reply schema, except that an object with no properties (a tool
  /// that takes no arguments) is allowed.
  public static func arguments(_ json: JSONValue, tool: String) throws -> GenerationSchema {
    let name = "\(tool)_arguments"
    let o = json.object
    let root: DynamicGenerationSchema
    if o?["type"]?.string == "object", (o?["properties"]?.object ?? [:]).isEmpty {
      root = DynamicGenerationSchema(name: name, description: nil, properties: [])
    } else {
      root = try node(json, name: name)
    }
    do {
      return try GenerationSchema(root: root, dependencies: [])
    } catch {
      throw FMProblem(code: "unsupported", message: "Apple's model cannot use the arguments of \(tool): \(error.localizedDescription)")
    }
  }

  static func node(_ json: JSONValue, name: String) throws -> DynamicGenerationSchema {
    guard let o = json.object else { throw unsupported(name, "a schema must be an object") }
    let description = o["description"]?.string
    switch o["type"]?.string {
    case "object":
      guard let props = o["properties"]?.object, !props.isEmpty else { throw unsupported(name, "an object needs properties") }
      let required = Set(o["required"]?.array?.compactMap(\.string) ?? [])
      // The model writes properties in this order, so keep the caller's (sent as x-order).
      let order = o["x-order"]?.array?.compactMap(\.string) ?? props.keys.sorted()
      let properties = try order.compactMap { key -> DynamicGenerationSchema.Property? in
        guard let sub = props[key] else { return nil }
        return DynamicGenerationSchema.Property(
          name: key,
          description: sub.object?["description"]?.string,
          schema: try node(sub, name: "\(name)_\(key)"),
          isOptional: !required.contains(key)
        )
      }
      return DynamicGenerationSchema(name: name, description: description, properties: properties)
    case "string":
      if let choices = o["enum"]?.array {
        return DynamicGenerationSchema(name: name, description: description, anyOf: choices.compactMap(\.string))
      }
      return DynamicGenerationSchema(type: String.self, guides: [])
    case "integer":
      var guides: [GenerationGuide<Int>] = []
      if let min = o["minimum"]?.int { guides.append(.minimum(min)) }
      if let max = o["maximum"]?.int { guides.append(.maximum(max)) }
      return DynamicGenerationSchema(type: Int.self, guides: guides)
    case "number":
      var guides: [GenerationGuide<Double>] = []
      if let min = o["minimum"]?.number { guides.append(.minimum(min)) }
      if let max = o["maximum"]?.number { guides.append(.maximum(max)) }
      return DynamicGenerationSchema(type: Double.self, guides: guides)
    case "boolean":
      return DynamicGenerationSchema(type: Bool.self, guides: [])
    case "array":
      guard let items = o["items"] else { throw unsupported(name, "an array needs items") }
      return DynamicGenerationSchema(
        arrayOf: try node(items, name: "\(name)_item"),
        minimumElements: o["minItems"]?.int,
        maximumElements: o["maxItems"]?.int
      )
    default:
      throw unsupported(name, "type \(o["type"]?.string ?? "missing") is not supported")
    }
  }

  static func unsupported(_ name: String, _ why: String) -> FMProblem {
    FMProblem(code: "unsupported", message: "This structured-output schema is not supported (\(name): \(why)).")
  }
}
#endif
