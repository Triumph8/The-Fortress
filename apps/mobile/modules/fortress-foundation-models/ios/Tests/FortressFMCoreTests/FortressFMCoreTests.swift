// Tests of the module's core on a Mac (GitHub's macOS 26 runners, `swift test`). Everything except
// a real reply can be checked here: GitHub's Macs are virtual machines without Apple Intelligence,
// so the model reports itself unavailable, and that path is tested too. Replies need the iPhone.

import FoundationModels
import XCTest
@testable import FortressFMCore

final class RequestTests: XCTestCase {
  func testDecodesTheRequestJavaScriptSends() throws {
    let r = try FMRequest.decode(#"{"messages":[{"role":"system","content":"Be brief."},{"role":"user","content":"Hi"}],"temperature":0.3,"maxOutputTokens":200}"#)
    XCTAssertEqual(r.messages, [FMMessage(role: "system", content: "Be brief."), FMMessage(role: "user", content: "Hi")])
    XCTAssertEqual(r.temperature, 0.3)
    XCTAssertEqual(r.maxOutputTokens, 200)
    XCTAssertNil(r.schema)
  }

  func testAnUnreadableRequestIsAnInternalProblem() {
    XCTAssertThrowsError(try FMRequest.decode("{")) { XCTAssertEqual(($0 as? FMProblem)?.code, "internal") }
  }

  func testJSONValues() throws {
    let r = try FMRequest.decode(#"{"messages":[],"schema":{"a":[1,2.5,true,null,"x"]}}"#)
    XCTAssertEqual(r.schema, .object(["a": .array([.number(1), .number(2.5), .bool(true), .null, .string("x")])]))
    XCTAssertEqual(JSONValue.number(3).int, 3)
    XCTAssertNil(JSONValue.number(2.5).int)
  }

  func testTurnsSplitInstructionsHistoryAndPrompt() throws {
    let turns = try FMTurns.from([
      FMMessage(role: "system", content: "You are the Fortress."),
      FMMessage(role: "system", content: "Memories: none."),
      FMMessage(role: "user", content: "Hello"),
      FMMessage(role: "assistant", content: "Hi."),
      FMMessage(role: "user", content: "What now?"),
    ])
    XCTAssertEqual(turns, FMTurns(instructions: "You are the Fortress.\n\nMemories: none.", history: [.user("Hello"), .assistant("Hi.")], prompt: "What now?"))
  }

  func testTheLastMessageMustBeThePersons() {
    XCTAssertThrowsError(try FMTurns.from([FMMessage(role: "user", content: "a"), FMMessage(role: "assistant", content: "b")]))
    XCTAssertThrowsError(try FMTurns.from([]))
  }
}

final class DeltaTests: XCTestCase {
  func testCumulativeSnapshotsBecomeNewPieces() {
    var d = FMDelta()
    XCTAssertEqual(d.next("Hel"), "Hel")
    XCTAssertEqual(d.next("Hello"), "lo")
    XCTAssertEqual(d.next("Hello"), "")
    XCTAssertEqual(d.next("Hello, world"), ", world")
  }

  func testCharactersThatGrowAreNotLost() {
    var d = FMDelta()
    // "e" then a combining accent: one character on screen, two scalars.
    XCTAssertEqual(d.next("caf" + "e"), "cafe")
    XCTAssertEqual(d.next("caf" + "e\u{301}"), "\u{301}")
    // An emoji sequence arriving in parts (man, joiner, woman).
    var e = FMDelta()
    XCTAssertEqual(e.next("\u{1F468}"), "\u{1F468}")
    XCTAssertEqual(e.next("\u{1F468}\u{200D}\u{1F469}"), "\u{200D}\u{1F469}")
    XCTAssertEqual(e.next("\u{1F468}\u{200D}\u{1F469} ok"), " ok")
  }

  func testARevisionIsNotRepeated() {
    var d = FMDelta()
    XCTAssertEqual(d.next("abc"), "abc")
    XCTAssertEqual(d.next("abX"), "")
    XCTAssertEqual(d.next("abXY"), "Y")
  }
}

final class SchemaTests: XCTestCase {
  func testTheWholeSubsetBuildsAGenerationSchema() throws {
    guard #available(macOS 26.0, *) else { throw XCTSkip("needs macOS 26") }
    let json = #"""
    {"type":"object","description":"A room","x-order":["name","mood","rating","weight","open","tags","owner"],"required":["name","rating"],
     "properties":{
       "name":{"type":"string","description":"Short"},
       "mood":{"type":"string","enum":["calm","bright"]},
       "rating":{"type":"integer","minimum":1,"maximum":5},
       "weight":{"type":"number","minimum":0.5},
       "open":{"type":"boolean"},
       "tags":{"type":"array","items":{"type":"string"},"minItems":1,"maxItems":3},
       "owner":{"type":"object","x-order":["first"],"required":["first"],"properties":{"first":{"type":"string"}}}}}
    """#
    let value = try JSONDecoder().decode(JSONValue.self, from: Data(json.utf8))
    let schema = try FMSchema.make(value)
    let text = String(describing: schema)
    for name in ["name", "mood", "rating", "weight", "open", "tags", "owner", "first"] {
      XCTAssertTrue(text.contains(name), "\(name) missing from \(text)")
    }
    print("::notice title=FoundationModels schema (macOS runner)::\(text.prefix(800).replacingOccurrences(of: "\n", with: "%0A"))")
  }

  func testUnsupportedTypesAreRefused() throws {
    guard #available(macOS 26.0, *) else { throw XCTSkip("needs macOS 26") }
    let bad = JSONValue.object(["type": .string("object"), "properties": .object(["d": .object(["type": .string("date")])])])
    XCTAssertThrowsError(try FMSchema.make(bad)) { XCTAssertEqual(($0 as? FMProblem)?.code, "unsupported") }
  }
}

final class ModelTests: XCTestCase {
  func testErrorMapping() throws {
    guard #available(macOS 26.0, *) else { throw XCTSkip("needs macOS 26") }
    let ctx = LanguageModelSession.GenerationError.Context(debugDescription: "test")
    XCTAssertEqual(FMErrors.problem(LanguageModelSession.GenerationError.exceededContextWindowSize(ctx)).code, "context-overflow")
    XCTAssertEqual(FMErrors.problem(LanguageModelSession.GenerationError.guardrailViolation(ctx)).code, "guardrail")
    XCTAssertEqual(FMErrors.problem(LanguageModelSession.GenerationError.assetsUnavailable(ctx)), FMProblem(code: "unavailable", retryable: true, message: "Apple's on-device model is not ready on this iPhone right now. Apple Intelligence may be off, or the model may still be downloading."))
    XCTAssertEqual(FMErrors.problem(LanguageModelSession.GenerationError.unsupportedLanguageOrLocale(ctx)).code, "unsupported")
    XCTAssertEqual(FMErrors.problem(CancellationError()).code, "cancelled")
    XCTAssertEqual(FMErrors.problem(FMProblem(code: "unsupported", message: "x")).code, "unsupported")
  }

  func testStatusOnThisMac() throws {
    guard #available(macOS 26.0, *) else { throw XCTSkip("needs macOS 26") }
    let status = FMStatus.of(.default)
    let availability = status["availability"] as? String
    XCTAssertTrue(availability == "available" || availability == "unavailable")
    if availability == "unavailable" {
      XCTAssertTrue(["device-not-eligible", "apple-intelligence-off", "model-not-ready", "unknown"].contains(status["reason"] as? String ?? ""))
    } else {
      XCTAssertGreaterThan(status["contextSize"] as? Int ?? 0, 0)
    }
    print("::notice title=Apple model on the CI Mac::\(status)")
  }

  /// A full request: on a Mac without Apple Intelligence it must end with exactly one "unavailable"
  /// error; where the model is available it must stream text and end with one "done".
  func testARequestEndsWithExactlyOneTerminalEvent() async throws {
    guard #available(macOS 26.0, *) else { throw XCTSkip("needs macOS 26") }
    let box = EventBox()
    await FMRunner.run(json: #"{"messages":[{"role":"user","content":"Say hello in three words."}],"maxOutputTokens":20}"#, model: .default) { box.add($0) }
    let types = box.events.compactMap { $0["type"] as? String }
    let terminal = types.filter { $0 == "done" || $0 == "error" }
    XCTAssertEqual(terminal.count, 1, "\(types)")
    XCTAssertEqual(types.last, terminal.first)
    if case .available = SystemLanguageModel.default.availability {
      XCTAssertEqual(types.last, "done")
    } else {
      XCTAssertEqual(box.events.last?["code"] as? String, "unavailable")
    }
    print("::notice title=A request on the CI Mac::\(types) \(box.events.last.map { "\($0)" } ?? "")")
  }

  func testStopEndsWithCancelled() async throws {
    guard #available(macOS 26.0, *) else { throw XCTSkip("needs macOS 26") }
    let runner = FMRunner()
    let box = EventBox()
    let done = expectation(description: "terminal event")
    runner.start(id: "r1", json: #"{"messages":[{"role":"user","content":"Count slowly to one hundred."}]}"#) { e in
      box.add(e)
      if let t = e["type"] as? String, t == "done" || t == "error" { done.fulfill() }
    }
    runner.cancel(id: "r1")
    await fulfillment(of: [done], timeout: 30)
    let last = box.events.last
    XCTAssertEqual(last?["id"] as? String, "r1")
    // Cancelled before or during the reply; on a Mac without the model it may already have failed.
    XCTAssertTrue(last?["finishReason"] as? String == "cancelled" || last?["code"] as? String == "unavailable", "\(String(describing: last))")
    try await Task.sleep(nanoseconds: 200_000_000)
    XCTAssertEqual(runner.running, 0)
  }
}

final class EventBox: @unchecked Sendable {
  private let lock = NSLock()
  private var list: [[String: Any]] = []
  func add(_ e: [String: Any]) { lock.withLock { list.append(e) } }
  var events: [[String: Any]] { lock.withLock { list } }
}

/// Tool calls wait in FMToolCalls until JavaScript answers (FMTools.swift).
final class ToolTests: XCTestCase {
  func testDecodesTheToolsJavaScriptSends() throws {
    let r = try FMRequest.decode(#"{"messages":[{"role":"user","content":"Hi"}],"tools":[{"name":"current_time","description":"The time.","parameters":{"type":"object","properties":{}}}]}"#)
    XCTAssertEqual(r.tools, [FMToolSpec(name: "current_time", description: "The time.", parameters: .object(["type": .string("object"), "properties": .object([:])]))])
    XCTAssertNil(try FMRequest.decode(#"{"messages":[]}"#).tools)
  }

  func testACallWaitsForItsAnswer() async {
    let calls = FMToolCalls()
    let sent = expectation(description: "sent")
    async let output = calls.wait("c1") { sent.fulfill() }
    await fulfillment(of: [sent], timeout: 5)
    XCTAssertEqual(calls.count, 1)
    calls.answer("unknown", "ignored")
    calls.answer("c1", "12:00")
    let result = await output
    XCTAssertEqual(result, "12:00")
    XCTAssertEqual(calls.count, 0)
  }

  func testStoppingAnswersTheWaitingCall() async {
    let calls = FMToolCalls()
    let sent = expectation(description: "sent")
    let task = Task { await calls.wait("c2") { sent.fulfill() } }
    await fulfillment(of: [sent], timeout: 5)
    task.cancel()
    let result = await task.value
    XCTAssertEqual(result, FMToolCalls.stopped)
    XCTAssertEqual(calls.count, 0)
  }

  func testStoppedBeforeWaitingNeverSends() async {
    let calls = FMToolCalls()
    let task = Task { () -> (String, Bool) in
      withUnsafeCurrentTask { $0?.cancel() }
      var sent = false
      let r = await calls.wait("c3") { sent = true }
      return (r, sent)
    }
    let (result, sent) = await task.value
    XCTAssertEqual(result, FMToolCalls.stopped)
    XCTAssertFalse(sent)
  }

  func testToolArgumentsBuildSchemasAndOddOnesAreLeftOut() throws {
    guard #available(macOS 26.0, *) else { throw XCTSkip("needs macOS 26") }
    let none = FMToolSpec(name: "current_time", description: "The time.", parameters: .object(["type": .string("object"), "properties": .object([:])]))
    let query = FMToolSpec(name: "memory_search", description: "Search.", parameters: .object([
      "type": .string("object"), "required": .array([.string("query")]),
      "properties": .object(["query": .object(["type": .string("string")])]),
    ]))
    let odd = FMToolSpec(name: "odd", description: "Odd.", parameters: .object(["type": .string("null")]))
    let made = FMBridgeTool.make([none, query, odd]) { _, _ in "" }
    XCTAssertEqual(made.tools.map(\.name), ["current_time", "memory_search"])
    XCTAssertEqual(made.skipped, ["odd"])
    // The model is told of the tools in the session's instructions.
    let session = FMSession.make(try FMTurns.from([FMMessage(role: "user", content: "Hi")]), model: .default, tools: made.tools)
    guard case .instructions(let instructions)? = session.transcript.first else { return XCTFail("no instructions entry") }
    XCTAssertEqual(instructions.toolDefinitions.map(\.name), ["current_time", "memory_search"])
  }
}
