// What they say, turned into words on this Mac.
@preconcurrency import AVFoundation
import Cocoa
import Speech

#if compiler(>=6.2)
/// Turns what they say into words on this Mac. No sound leaves it, and none is kept. The page starts it and stops it: `macSpeech` in
/// web/src/lib/dictation.mjs. An older macOS does not have these parts, and there the page uses the ones of WebKit.
@available(macOS 26, *)
@MainActor final class Ears {
  let tell: ([String: Any]) -> Void
  private var current: String?
  private var engine: AVAudioEngine?
  private var change: NSObjectProtocol?
  private var feed: AsyncStream<AnalyzerInput>.Continuation?
  private var analyzer: SpeechAnalyzer?

  init(tell: @escaping ([String: Any]) -> Void) { self.tell = tell }

  func start(_ id: String, _ language: String) {
    cancel()
    current = id
    Task {
      let problem: String?
      do { problem = try await listen(id, language) } catch { problem = current == id ? "service-not-allowed" : nil }
      if current == id { cancel() }
      tell(problem.map { ["id": id, "error": $0] } ?? ["id": id, "end": true])
    }
  }

  /// No more sound. The last words still come.
  func stop() {
    guard let analyzer else { return cancel() }
    quiet()
    Task { try? await analyzer.finalizeAndFinishThroughEndOfInput() }
  }

  /// No more sound and no more words.
  func cancel() {
    quiet()
    current = nil
    if let analyzer { Task { await analyzer.cancelAndFinishNow() } }
    analyzer = nil
  }

  private func quiet() {
    if let change { NotificationCenter.default.removeObserver(change) }
    engine?.inputNode.removeTap(onBus: 0)
    engine?.stop()
    feed?.finish()
    (change, engine, feed) = (nil, nil, nil)
  }

  /// Returns what went wrong, in the words the browsers have for it, once there is nothing more to hear.
  private func listen(_ id: String, _ language: String) async throws -> String? {
    guard await AVCaptureDevice.requestAccess(for: .audio) else { return "not-allowed" }
    let wanted = Locale(identifier: language)
    // The newer one hears much better, and the older one knows more languages.
    if SpeechTranscriber.isAvailable, let locale = await SpeechTranscriber.supportedLocale(equivalentTo: wanted) {
      let module = SpeechTranscriber(locale: locale, preset: .progressiveTranscription)
      return try await follow(id, module, await SpeechTranscriber.installedLocales.contains(locale), module.results) { (String($0.text.characters), $0.isFinal) }
    }
    if let locale = await DictationTranscriber.supportedLocale(equivalentTo: wanted) {
      let module = DictationTranscriber(locale: locale, preset: .progressiveLongDictation)
      return try await follow(id, module, await DictationTranscriber.installedLocales.contains(locale), module.results) { (String($0.text.characters), $0.isFinal) }
    }
    return "language-not-supported"
  }

  private func follow<Results: AsyncSequence>(_ id: String, _ module: any SpeechModule, _ installed: Bool, _ results: Results, _ read: (Results.Element) -> (String, Bool)) async throws -> String? {
    if !installed { tell(["id": id, "getting": true]) }
    if let parts = try await AssetInventory.assetInstallationRequest(supporting: [module]) {
      do { try await parts.downloadAndInstall() } catch { return "network" }
    }
    guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]) else { return "service-not-allowed" }
    guard current == id else { return nil }
    let (input, feed) = AsyncStream.makeStream(of: AnalyzerInput.self)
    let analyzer = SpeechAnalyzer(modules: [module])
    (self.feed, self.analyzer) = (feed, analyzer)
    try await analyzer.start(inputSequence: input)
    guard current == id else { return nil }
    guard hear(Self.pass(to: feed, as: format)) else { return "audio-capture" }
    tell(["id": id, "ready": true])
    var settled = ""
    for try await result in results {
      let (text, final) = read(result)
      guard current == id else { return nil }
      tell(["id": id, "words": settled + text])
      if final { settled += text }
    }
    return nil
  }

  /// Opens the microphone, and opens it again when they plug in another one.
  private func hear(_ pass: @escaping AVAudioNodeTapBlock) -> Bool {
    let engine = AVAudioEngine()
    self.engine = engine
    let open = {
      engine.inputNode.removeTap(onBus: 0)
      // Without a microphone both can be 0, and to go on then ends the whole window.
      let sound = engine.inputNode.inputFormat(forBus: 0)
      guard sound.sampleRate > 0, sound.channelCount > 0 else { return false }
      engine.inputNode.installTap(onBus: 0, bufferSize: 4096, format: nil, block: pass)
      return (try? engine.start()) != nil
    }
    change = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
      if !engine.isRunning && !open() { MainActor.assumeIsolated { self?.stop() } }
    }
    return open()
  }

  /// Runs on the thread of the sound, so it shares nothing with the rest.
  private nonisolated static func pass(to feed: AsyncStream<AnalyzerInput>.Continuation, as format: AVAudioFormat) -> AVAudioNodeTapBlock {
    var converter: AVAudioConverter?
    return { sound, _ in
      if converter?.inputFormat != sound.format { converter = AVAudioConverter(from: sound.format, to: format) }
      let room = AVAudioFrameCount(Double(sound.frameLength) * format.sampleRate / sound.format.sampleRate) + 32
      guard let converter, let piece = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: room) else { return }
      var given = false
      converter.convert(to: piece, error: nil) { _, state in
        defer { given = true }
        state.pointee = given ? .noDataNow : .haveData
        return given ? nil : sound
      }
      if piece.frameLength > 0 { feed.yield(AnalyzerInput(buffer: piece)) }
    }
  }
}
#endif
