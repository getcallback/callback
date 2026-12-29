// Callback in its own window. It shows the app that runs on this Mac at 127.0.0.1; everything
// else (job posts, company sites) opens in the default browser.
@preconcurrency import AVFoundation
import Cocoa
import Speech
import WebKit

/// What desktop/build.mjs wrote for this window. Read from the disk each time, because a repair can move Callback to another port while the window is open.
func written(_ key: String) -> String? { NSDictionary(contentsOf: Bundle.main.bundleURL.appendingPathComponent("Contents/Info.plist"))?[key] as? String }
func address() -> URL { URL(string: "http://127.0.0.1:\(written("CallbackPort") ?? "3100")/")! }
var home = address()

/// The app's own background, so the window and the page read as one surface.
let canvas = NSColor(name: nil) { look in
  look.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? NSColor(srgbRed: 11 / 255, green: 14 / 255, blue: 13 / 255, alpha: 1) : NSColor(srgbRed: 242 / 255, green: 244 / 255, blue: 242 / 255, alpha: 1)
}

let waiting = """
<!doctype html><meta charset=utf-8><style>:root{color-scheme:light dark}html{height:100%;background:light-dark(#f2f4f2,#0b0e0d);color:light-dark(#141a17,#ecf0ee);font:600 17px -apple-system}
body{height:100%;margin:0;display:grid;place-content:center;text-align:center}small{display:block;margin-top:8px;font-weight:400;color:light-dark(#5c6662,#9da7a2)}</style>
<body>Starting Callback<small>The first start after an update takes about a minute.</small>
"""

/// The line that repairs it. desktop/build.mjs puts it here.
let stopped = Bundle.main.url(forResource: "stopped", withExtension: "html").flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? waiting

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

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
  var window: NSWindow!
  var web: WKWebView!
  /// `Ears`, where this Mac has them.
  var ears: AnyObject?
  var saved: [ObjectIdentifier: URL] = [:]
  var asking = false
  var patience: Date?

  func applicationDidFinishLaunching(_ note: Notification) {
    let config = WKWebViewConfiguration()
    config.preferences.isElementFullscreenEnabled = true
    config.preferences.tabFocusesLinks = true // without it Tab passes by every link, so by the whole menu
    #if compiler(>=6.2)
    if #available(macOS 26, *) {
      ears = Ears { [weak self] said in
        self?.web.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('callback:speech', { detail: said }))", arguments: ["said": said], in: nil, in: .page) { _ in }
      }
      config.userContentController.add(self, name: "speech")
    }
    #endif
    web = WKWebView(frame: .zero, configuration: config)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsBackForwardNavigationGestures = true
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1320, height: 860), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "Callback"
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.backgroundColor = canvas
    window.minSize = NSSize(width: 400, height: 560)
    window.contentView = web
    window.delegate = self
    window.isReleasedWhenClosed = false
    window.center()
    window.setFrameAutosaveName("Callback")
    window.makeKeyAndOrderFront(nil)
    NSApp.mainMenu = menu()
    NSApp.activate(ignoringOtherApps: true)
    start()
  }

  func start() {
    web.loadHTMLString(waiting, baseURL: nil)
    patience = Date(timeIntervalSinceNow: 180)
    if !asking { asking = true; tryHome() }
  }

  // The service may still be starting (at login, or after an update), so keep asking until it answers.
  // Another program, or another copy of Callback, can have taken the port: only the mark of our own folder counts (web/src/lib/whose.mjs).
  // When somebody else answers, or nobody does for too long, say what repairs it. Once that is done, this goes on by itself.
  func tryHome() {
    home = address()
    var request = URLRequest(url: home, timeoutInterval: 60)
    request.httpMethod = "HEAD"
    URLSession.shared.dataTask(with: request) { _, response, _ in
      let answer = response as? HTTPURLResponse
      let ready = answer.map { $0.statusCode < 500 } ?? false
      let ours = ready && answer?.value(forHTTPHeaderField: "X-Callback-Folder") == written("CallbackFolder")
      DispatchQueue.main.async {
        if ours {
          self.asking = false
          self.web.load(URLRequest(url: home))
          return
        }
        if let until = self.patience, ready || Date() > until {
          self.patience = nil
          self.web.loadHTMLString(stopped, baseURL: nil)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.tryHome() }
      }
    }.resume()
  }

  func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool {
    window.makeKeyAndOrderFront(nil)
    return true
  }

  func isOurs(_ url: URL) -> Bool { url.host == home.host && url.port == home.port || url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" }

  func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let url = action.request.url else { return decisionHandler(.cancel) }
    if action.shouldPerformDownload { return decisionHandler(.download) }
    if isOurs(url) { return decisionHandler(.allow) }
    if ["http", "https", "mailto"].contains(url.scheme) { NSWorkspace.shared.open(url) }
    decisionHandler(.cancel)
  }

  func webView(_ view: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    let attached = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")?.hasPrefix("attachment") ?? false
    decisionHandler(attached || !response.canShowMIMEType ? .download : .allow)
  }

  func webView(_ view: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
  func webView(_ view: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
    let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
    let name = suggestedFilename as NSString
    var file = folder.appendingPathComponent(suggestedFilename)
    var copy = 2
    while FileManager.default.fileExists(atPath: file.path) {
      file = folder.appendingPathComponent("\(name.deletingPathExtension) \(copy).\(name.pathExtension)")
      copy += 1
    }
    saved[ObjectIdentifier(download)] = file
    completionHandler(file)
  }

  func downloadDidFinish(_ download: WKDownload) {
    if let file = saved.removeValue(forKey: ObjectIdentifier(download)) { NSWorkspace.shared.activateFileViewerSelecting([file]) }
  }

  // A link meant for a new tab: ours (a PDF) opens in the browser too, so this window keeps its place.
  func webView(_ view: WKWebView, createWebViewWith config: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = action.request.url, ["http", "https", "mailto"].contains(url.scheme) { NSWorkspace.shared.open(url) }
    return nil
  }

  /// The page asks to be listened to. Only our own page can.
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    #if compiler(>=6.2)
    let from = message.frameInfo.securityOrigin
    guard #available(macOS 26, *), let ears = ears as? Ears, from.host == home.host, from.port == home.port, let body = message.body as? [String: String] else { return }
    switch body["do"] {
    case "start": if let id = body["id"], let language = body["language"] { ears.start(id, language) }
    case "stop": ears.stop()
    default: ears.cancel()
    }
    #endif
  }

  /// Nobody listens for a page that is gone, or behind a closed window.
  func stopListening() {
    #if compiler(>=6.2)
    if #available(macOS 26, *) { (ears as? Ears)?.cancel() }
    #endif
  }
  func webView(_ view: WKWebView, didCommit navigation: WKNavigation!) { stopListening() }
  func windowWillClose(_ note: Notification) { stopListening() }

  func webView(_ view: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    decisionHandler(origin.host == home.host && type == .microphone ? .grant : .deny)
  }

  func webView(_ view: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
  }

  func webView(_ view: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    let alert = NSAlert()
    alert.messageText = message
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Cancel")
    alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
  }

  func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    let code = (error as NSError).code
    if code == NSURLErrorCannotConnectToHost || code == NSURLErrorNetworkConnectionLost || code == NSURLErrorTimedOut { start() }
  }

  func webViewWebContentProcessDidTerminate(_ view: WKWebView) { view.reload() }

  @objc func reload() { if web.url?.host == home.host { web.reload() } else { start() } }
  @objc func goHome() { if web.url?.host == home.host { web.load(URLRequest(url: home)) } else { start() } }
  @objc func back() { web.goBack() }
  @objc func forward() { web.goForward() }
  @objc func bigger() { web.pageZoom = min(web.pageZoom + 0.1, 2) }
  @objc func smaller() { web.pageZoom = max(web.pageZoom - 0.1, 0.6) }
  @objc func actualSize() { web.pageZoom = 1 }

  func menu() -> NSMenu {
    let bar = NSMenu()
    func add(_ title: String, _ items: [(String, Selector?, String)]) {
      let menu = NSMenu(title: title)
      for (name, action, key) in items { menu.addItem(name.isEmpty ? .separator() : NSMenuItem(title: name, action: action, keyEquivalent: key)) }
      let item = NSMenuItem()
      item.submenu = menu
      bar.addItem(item)
    }
    add("Callback", [("Hide Callback", #selector(NSApplication.hide(_:)), "h"), ("", nil, ""), ("Quit Callback", #selector(NSApplication.terminate(_:)), "q")])
    add("Edit", [("Undo", Selector(("undo:")), "z"), ("Redo", Selector(("redo:")), "Z"), ("", nil, ""), ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"), ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")])
    add("View", [("Today", #selector(goHome), "1"), ("Back", #selector(back), "["), ("Forward", #selector(forward), "]"), ("Reload", #selector(reload), "r"), ("", nil, ""), ("Bigger", #selector(bigger), "+"), ("Smaller", #selector(smaller), "-"), ("Actual Size", #selector(actualSize), "0")])
    add("Window", [("Minimise", #selector(NSWindow.performMiniaturize(_:)), "m"), ("Close", #selector(NSWindow.performClose(_:)), "w"), ("Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f")])
    bar.items.last?.submenu?.items.last?.keyEquivalentModifierMask = [.control, .command] // as in every Mac app: Command F alone is for finding
    return bar
  }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
