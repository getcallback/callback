// Callback in its own window. It shows the app that runs on this Mac at 127.0.0.1; everything
// else (job posts, company sites) opens in the default browser.
import Cocoa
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

final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
  var window: NSWindow!
  var web: WKWebView!
  var saved: [ObjectIdentifier: URL] = [:]
  var asking = false
  var patience: Date?

  func applicationDidFinishLaunching(_ note: Notification) {
    let config = WKWebViewConfiguration()
    config.preferences.isElementFullscreenEnabled = true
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
    return bar
  }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
