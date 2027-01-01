import Cocoa
import WebKit

/// What can be done on the page now. web/AGENTS.md says how a page names it.
struct Command { let id, title, key: String; let main: Bool }

/// As wide as a line of text in it can be read.
private let settingsWide = 640.0

final class PageWindow: NSWindowController, NSWindowDelegate, NSToolbarDelegate, NSToolbarItemValidation, NSMenuItemValidation, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandlerWithReply, WKScriptMessageHandler {
  let web: Web
  private let page: PageView
  private let finder = NSTextFinder()
  private(set) var commands: [Command] = []
  private(set) lazy var sidebar = Sidebar { [weak self] path, byKey in self?.go(path, byKey: byKey) }
  private var watching: [NSKeyValueObservation] = []
  private var saved: [ObjectIdentifier: URL] = [:]
  /// Where they want to be once Callback answers.
  private var wanted: String
  /// The way back that this window had before the Mac or Callback was started again.
  private var history: Any?
  /// The PDF on this page, as its address, see Papers.swift.
  private(set) var paper: String? { didSet { getPaper() } }
  /// Files they gave to Callback before the page was there.
  var given: [URL] = []
  /// "Starting" or "Stopped" is on the screen.
  private(set) var waits = false
  /// Settings has a window of its own, without a sidebar.
  let isSettings: Bool

  init(_ path: String, history: Any? = nil) {
    (wanted, self.history, isSettings) = (path, history, inSettings(path))
    let config = WKWebViewConfiguration()
    config.applicationNameForUserAgent = "CallbackWindow/\(written("CFBundleShortVersionString") ?? "1")" // so the server leaves its own menu out of the first answer
    config.preferences.isElementFullscreenEnabled = true
    config.preferences.tabFocusesLinks = true // without it Tab passes by every link
    web = Web(frame: NSRect(x: 0, y: 0, width: 1100, height: 860), configuration: config)
    page = PageView(web)
    super.init(window: app.frame.init(contentRect: web.frame, styleMask: isSettings ? [.titled, .closable, .resizable] : [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false))
    config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "callback")
    #if compiler(>=6.2)
    if #available(macOS 26, *) { config.userContentController.add(self, name: "speech") }
    #endif
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsBackForwardNavigationGestures = !isSettings
    web.allowsLinkPreview = false // a firm press on a row would show it as a web page in a bubble
    web.pageZoom = defaults.object(forKey: "zoom") as? Double ?? 1
    web.underPageBackgroundColor = ground
    // The colour of the window shows until the page has drawn, never white. The name is WebKit's own, and one day it can be gone.
    if web.responds(to: Selector(("_setDrawsBackground:"))) { web.setValue(false, forKey: "drawsBackground") }
    finder.client = web
    finder.findBarContainer = page
    finder.isIncrementalSearchingEnabled = true
    wait() // first, so that WebKit starts while the window is made
    dress(window!)
    watching = [
      web.observe(\.url) { [weak self] _, _ in self?.moved() },
      web.observe(\.title) { [weak self] _, _ in self?.renamed() },
      web.observe(\.canGoBack) { [weak self] _, _ in self?.window?.toolbar?.validateVisibleItems() },
      web.observe(\.canGoForward) { [weak self] _, _ in self?.window?.toolbar?.validateVisibleItems() },
      web.observe(\.effectiveAppearance) { [weak self] _, _ in self?.colour() },
    ]
    NotificationCenter.default.addObserver(self, selector: #selector(colour), name: NSColor.systemColorsDidChangeNotification, object: nil)
    NotificationCenter.default.addObserver(self, selector: #selector(named), name: Waits.changed, object: nil)
  }
  required init?(coder: NSCoder) { nil }

  private func dress(_ window: NSWindow) {
    window.delegate = self
    window.isReleasedWhenClosed = false
    window.backgroundColor = isSettings ? ground : canvas
    page.isSheet = !isSettings
    let content = NSViewController()
    content.view = page
    if isSettings {
      window.title = "Settings"
      window.contentViewController = content
      window.tabbingMode = .disallowed
      window.isRestorable = false
      window.contentMinSize = NSSize(width: settingsWide, height: 240)
      window.contentMaxSize = NSSize(width: settingsWide, height: 4000)
      window.setContentSize(NSSize(width: settingsWide, height: 480))
      window.toolbarStyle = .preference
      let bar = NSToolbar(identifier: "settings")
      bar.delegate = self
      bar.displayMode = .iconAndLabel
      window.toolbar = bar
      window.center()
      if app.keepsPlaces { window.setFrameAutosaveName("Settings") }
      return
    }
    let side = NSSplitViewItem(sidebarWithViewController: sidebar)
    side.minimumThickness = 200
    side.maximumThickness = 300
    let rest = NSSplitViewItem(viewController: content)
    rest.minimumThickness = 400
    #if compiler(>=6.2)
    if #available(macOS 26, *) { rest.automaticallyAdjustsSafeAreaInsets = true }
    #endif
    let split = NSSplitViewController()
    split.addSplitViewItem(side)
    split.addSplitViewItem(rest)
    sidebar.view.frame.size.width = 232 // until they choose another width
    window.contentViewController = split
    window.title = "Callback"
    window.toolbarStyle = .unified
    window.titlebarAppearsTransparent = true // one ground around the sidebar and the page
    let bar = NSToolbar(identifier: "page")
    bar.delegate = self
    bar.displayMode = .iconOnly
    window.toolbar = bar
    window.minSize = NSSize(width: 400, height: 480)
    window.setContentSize(NSSize(width: 1320, height: 860))
    window.center()
    window.tabbingIdentifier = "page"
    window.identifier = .init("page")
    window.restorationClass = Restorer.self
    if app.keepsPlaces {
      split.splitView.autosaveName = "Sidebar"
      window.setFrameAutosaveName("Callback")
    }
  }

  // MARK: Until Callback answers

  private func wait() {
    waits = true
    show(waiting)
    app.service.ask()
  }
  func show(_ words: String) { web.loadHTMLString(words, baseURL: nil) }
  func arrive() {
    waits = false
    web.stopLoading() // or "Starting", when it comes in now, takes the place of what is given back here
    if let history { (self.history, web.interactionState) = (nil, history) } else { web.load(URLRequest(url: URL(string: wanted, relativeTo: home)!)) }
  }

  // MARK: Between the window and the page

  func call(_ code: String, _ with: [String: Any], _ then: @escaping (Any?) -> Void = { _ in }) {
    web.callAsyncJavaScript(code, arguments: with, in: nil, in: .page) { then(try? $0.get()) }
  }

  /// The router of the page itself, so nothing loads anew. A page that is not there yet, or that broke, gets the address the plain way.
  func go(_ path: String, byKey: Bool = false) {
    if inSettings(path) != isSettings { return app.bring(path, byKey: byKey) }
    if byKey { window?.makeFirstResponder(web) }
    if waits { (wanted, history) = (path, nil); return }
    call("window.callback.go(path, byKey); return true", ["path": path, "byKey": byKey]) { [weak self] done in
      if done == nil { self?.web.load(URLRequest(url: URL(string: path, relativeTo: home)!)) }
    }
  }
  /// `then` gets false when the page left it to the text they write in.
  func run(_ id: String, byKey: Bool = NSApp.currentEvent?.type == .keyDown, _ then: @escaping (Bool) -> Void = { _ in }) {
    call("return window.callback.run(id, byKey)", ["id": id, "byKey": byKey]) { then($0 as? Bool ?? false) }
  }

  /// The page takes the colours of this Mac from here, because WebKit does not tell it them.
  @objc private func colour() {
    let dark = web.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
    call("window.callback?.accent(color, dark)", ["color": accent(web.effectiveAppearance).map(hex) ?? NSNull(), "dark": dark])
  }
  private func depth() { call("window.callback?.behind(is)", ["is": window?.isMainWindow == false]) }
  func windowDidBecomeMain(_ note: Notification) { depth(); app.menus.follow(self) }
  func windowDidResignMain(_ note: Notification) { depth() }

  func isAbout(_ place: String) -> Bool { path == place || path.hasPrefix(place + "/") }
  private var path: String { web.url.map { $0.path.isEmpty ? "/" : $0.path } ?? "/" }
  private func moved() {
    // The page went to the other kind of window by itself, as after a copy of their files was put back.
    if !waits, let url = web.url, isOurs(url), inSettings(url.path) != isSettings {
      app.bring(pathIn(url))
      if isSettings { close() } else { web.goBack() }
      return
    }
    sidebar.pick(waits ? nil : placeOf(path))
    window?.invalidateRestorableState()
    renamed()
    app.waits.look()
  }
  /// Between two pages React takes one title away before the next is there, and for a frame there is none or the one of the first page.
  private func renamed() {
    NSObject.cancelPreviousPerformRequests(withTarget: self, selector: #selector(named), object: nil)
    perform(#selector(named), with: nil, afterDelay: 0.08)
  }
  /// "Platform Engineer, Acme, Jobs" of the page is "Platform Engineer" with "Acme" under it, because the sidebar says Jobs. On the page of a place, what waits there stands under it.
  @objc private func named() {
    guard let window, !isSettings, waits || web.title?.isEmpty == false else { return }
    let place = placeOf(path).map { places[$0] }
    var parts = (web.title ?? "").replacingOccurrences(of: " | Callback", with: "").components(separatedBy: ", ")
    if parts.count > 1, parts.last == place?.title { parts.removeLast() }
    window.title = waits || parts[0].isEmpty ? "Callback" : parts[0]
    window.subtitle = waits ? "" : parts.count > 1 ? parts.dropFirst().joined(separator: ", ") : place.flatMap { $0.title == parts[0] ? app.waits.words($0.href) : nil } ?? ""
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
    guard fromUs(message), let body = message.body as? [String: Any] else { return replyHandler(nil, "This is not our page") }
    switch body["do"] as? String {
    case "commands":
      commands = (body["commands"] as? [[String: Any]] ?? []).compactMap { one in
        guard let id = one["id"] as? String, let title = one["title"] as? String else { return nil }
        return Command(id: id, title: title, key: one["key"] as? String ?? "", main: one["main"] as? Bool ?? false)
      }
      hand() // the page is there now
      if window?.isMainWindow == true { app.menus.follow(self) }
      window?.toolbar?.validateVisibleItems()
    case "says": sidebar.show((body["says"] as? [[String: Any]] ?? []).map { Said(href: $0["href"] as? String, title: $0["title"] as? String, line: $0["line"] as? String ?? "") })
    case "saved":
      app.waits.look()
      app.papers.renew()
    case "paper": paper = body["paper"] as? String
    case "fetch": if let paper = body["paper"] as? String, app.papers.have[paper] == nil { app.papers.get(paper) }
    case "show": showPaper(nil)
    case "drag": if let paper = body["paper"] as? String { drag(paper) }
    case "part": if let id = body["part"] as? String { turned(to: id, high: body["height"] as? Double) }
    case "untaken": note("I cannot take a file here.", "Drop it where a page asks for it.")
    case "open": if let path = body["path"] as? String { app.bring(path) }
    case "menu": web.under = body["link"] as? String
    case "ask": return ask(body["title"] as? String ?? "", body["text"] as? String ?? "", yes: body["yes"] as? String ?? "OK", danger: body["danger"] as? Bool ?? false) { replyHandler($0, nil) }
    case "look":
      defaults.set(body["theme"] as? String, forKey: "look")
      app.look()
      colour()
      depth()
    default: return replyHandler(nil, "I do not know that")
    }
    replyHandler(nil, nil)
  }
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    if fromUs(message), let body = message.body as? [String: String] { app.hear(body, for: self) }
  }
  private func fromUs(_ message: WKScriptMessage) -> Bool { message.frameInfo.isMainFrame && message.frameInfo.securityOrigin.host == home.host && message.frameInfo.securityOrigin.port == home.port }

  /// A sheet of this window. Escape is always no.
  private func ask(_ title: String, _ text: String, yes: String, danger: Bool, _ then: @escaping (Bool) -> Void) {
    let alert = NSAlert()
    alert.messageText = title
    alert.informativeText = text
    alert.addButton(withTitle: yes).hasDestructiveAction = danger
    alert.addButton(withTitle: "Cancel")
    alert.beginSheetModal(for: window!) { then($0 == .alertFirstButtonReturn) }
  }

  // MARK: The toolbar

  func toolbarDefaultItemIdentifiers(_ bar: NSToolbar) -> [NSToolbarItem.Identifier] { isSettings ? parts.map { .init($0.href) } : [.toggleSidebar, .sidebarTrackingSeparator, .init("way"), .flexibleSpace, .init("calling"), .init("go")] }
  func toolbarAllowedItemIdentifiers(_ bar: NSToolbar) -> [NSToolbarItem.Identifier] { toolbarDefaultItemIdentifiers(bar) + (isSettings ? [] : [.init("share")]) }
  func toolbarSelectableItemIdentifiers(_ bar: NSToolbar) -> [NSToolbarItem.Identifier] { isSettings ? toolbarDefaultItemIdentifiers(bar) : [] }

  func toolbar(_ bar: NSToolbar, itemForItemIdentifier id: NSToolbarItem.Identifier, willBeInsertedIntoToolbar: Bool) -> NSToolbarItem? {
    if id.rawValue == "way" {
      let group = NSToolbarItemGroup(itemIdentifier: id, images: [symbol("chevron.left", "Back"), symbol("chevron.right", "Forward")], selectionMode: .momentary, labels: ["Back", "Forward"], target: self, action: #selector(way))
      group.label = "Back and Forward"
      group.isNavigational = true
      group.visibilityPriority = .user // the last to go in a narrow window
      return group
    }
    if id.rawValue == "share" {
      let share = NSSharingServicePickerToolbarItem(itemIdentifier: id)
      (share.delegate, share.label, share.toolTip) = (self, "Share", "Send this PDF to somebody")
      return share
    }
    let item = NSToolbarItem(itemIdentifier: id)
    item.target = self
    if let part = parts.first(where: { isSettings && $0.href == id.rawValue }) {
      (item.label, item.image, item.action) = (part.title, symbol(part.symbol), #selector(turn))
      return item
    }
    item.isBordered = true
    if id.rawValue == "calling" {
      (item.title, item.label, item.toolTip, item.image) = (calling.title, calling.title, "What to say when the phone rings", symbol(calling.symbol))
      item.action = #selector(call(_:))
      item.visibilityPriority = .high // the phone does not wait
    } else {
      (item.title, item.label, item.toolTip, item.image) = ("Go to, or Paste Anything", "Go To", "Find a page, a job or a company, or paste what you got", symbol("magnifyingglass"))
      item.action = #selector(goTo)
    }
    return item
  }
  @objc private func turn(_ item: NSToolbarItem) { go("/settings#" + item.itemIdentifier.rawValue) }
  /// The page shows this part of Settings now, also when a link led there. The window says its name and is as high as it needs.
  private func turned(to id: String, high: Double?) {
    guard isSettings, let window, let part = parts.first(where: { $0.href == id }) else { return }
    window.toolbar?.selectedItemIdentifier = .init(id)
    window.title = part.title
    guard let high else { return }
    let screen = window.screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
    var frame = window.frameRect(forContentRect: NSRect(x: 0, y: 0, width: settingsWide, height: max(high * web.pageZoom, 240)))
    frame.size.height = min(frame.height, screen.height - 24)
    // The title stays where it is. Only when the foot would leave the screen does the window move up.
    frame.origin = NSPoint(x: window.frame.minX, y: max(window.frame.maxY - frame.height, screen.minY + 12))
    if abs(frame.height - window.frame.height) < 1 { return }
    window.setFrame(frame, display: true, animate: window.isVisible && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
  }
  @objc private func way(_ group: NSToolbarItemGroup) { if group.selectedIndex == 0 { web.goBack() } else { web.goForward() } }
  @objc private func call(_ item: NSToolbarItem) { go(calling.href) }
  @objc private func goTo(_ item: NSToolbarItem) { window?.makeFirstResponder(web); run("go") }

  func validateToolbarItem(_ item: NSToolbarItem) -> Bool {
    if let way = (item as? NSToolbarItemGroup)?.subitems, way.count == 2 { (way[0].isEnabled, way[1].isEnabled) = (web.canGoBack, web.canGoForward) }
    return item.itemIdentifier.rawValue != "go" || can("go")
  }

  // MARK: The menu bar

  func can(_ id: String) -> Bool { commands.contains { $0.id == id } }
  @objc func command(_ item: NSMenuItem) { if let id = item.representedObject as? String { run(id) } }
  /// Undo and Redo. While they write, it is about the text. Otherwise it is about what they did on the page.
  @objc func takeBack(_ item: NSMenuItem) {
    guard let id = item.representedObject as? String else { return }
    let text = { _ = NSApp.sendAction(Selector(id + ":"), to: nil, from: item) }
    if can(id) { run(id, byKey: true) { if !$0 { text() } } } else { text() }
  }
  @objc func back(_ sender: Any?) { web.goBack() }
  @objc func forward(_ sender: Any?) { web.goForward() }
  @objc func reload(_ sender: Any?) { if waits { wait() } else { web.reload() } }
  @objc func bigger(_ sender: Any?) { zoom(web.pageZoom + 0.1) }
  @objc func smaller(_ sender: Any?) { zoom(web.pageZoom - 0.1) }
  @objc func actualSize(_ sender: Any?) { zoom(1) }
  private func zoom(_ to: Double) { web.pageZoom = min(max(to, 0.6), 2); defaults.set(web.pageZoom, forKey: "zoom") }
  @objc override func newWindowForTab(_ sender: Any?) { app.open("/", tabOf: window) }
  @objc func again(_ sender: Any?) { if let url = web.url { app.open(pathIn(url)) } }
  @objc func performFind(_ item: NSMenuItem) {
    guard let action = NSTextFinder.Action(rawValue: item.tag) else { return }
    // Next and Previous go to WebKit: the finder of AppKit counts the places in a page, and does not always choose the next one.
    guard [.nextMatch, .previousMatch].contains(action), let words = NSPasteboard(name: .find).string(forType: .string), !words.isEmpty else { return finder.performAction(action) }
    let how = WKFindConfiguration()
    how.backwards = action == .previousMatch
    web.find(words, configuration: how) { found in if !found.matchFound { NSSound.beep() } }
  }

  func validateMenuItem(_ item: NSMenuItem) -> Bool {
    switch item.action {
    case #selector(command): return can(item.representedObject as? String ?? "")
    case #selector(takeBack): return can(item.representedObject as? String ?? "") || (item.representedObject as? String == "redo" ? web.undoManager?.canRedo : web.undoManager?.canUndo) == true
    case #selector(showPaper): return ready != nil
    case #selector(printPaper): return !waits
    case #selector(back): return web.canGoBack
    case #selector(forward): return web.canGoForward
    case #selector(newWindowForTab), #selector(again): return !isSettings && !waits
    case #selector(actualSize): return web.pageZoom != 1
    case #selector(bigger): return web.pageZoom < 1.99
    case #selector(smaller): return web.pageZoom > 0.61
    case #selector(performFind): return NSTextFinder.Action(rawValue: item.tag).map(finder.validateAction) ?? false
    default: return true
    }
  }

  func window(_ window: NSWindow, willEncodeRestorableState state: NSCoder) {
    state.encode((waits ? wanted : web.url.map(pathIn) ?? "/") as NSString, forKey: "path")
    if let history = (waits ? history : web.interactionState) as? NSData { state.encode(history, forKey: "history") }
  }
  func windowWillClose(_ note: Notification) {
    app.stopListening(for: self)
    web.configuration.userContentController.removeAllScriptMessageHandlers() // they hold this window, and it holds them
    watching = []
    window?.setFrameAutosaveName("") // the next window can have this place, even while this one is still in memory
    app.closed(self)
  }

  // MARK: What WebKit asks

  /// A link that is not for this window: a page of ours gets a window or a tab, a PDF of ours the program that reads PDFs, and everything else their browser.
  private func leave(_ url: URL, tab: Bool = false) {
    if isOurs(url) {
      if url.path.hasPrefix("/api/") { openPaper(url) } else if inSettings(url.path) { app.bring(pathIn(url)) } else { app.open(pathIn(url), tabOf: tab ? window : nil) }
    } else if ["http", "https", "mailto"].contains(url.scheme) { app.leave(url) }
  }

  func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let url = action.request.url else { return decisionHandler(.cancel) }
    if action.shouldPerformDownload { return decisionHandler(.download) }
    // Command and a press opens a tab, as does the wheel of a mouse, and Shift with it a window, as in Safari.
    let aside = action.navigationType == .linkActivated && (action.modifierFlags.contains(.command) || action.buttonNumber > 1)
    if !aside, isOurs(url) || isUpdate(url) || ["about", "blob", "data"].contains(url.scheme) { return decisionHandler(.allow) }
    leave(url, tab: !action.modifierFlags.contains(.shift))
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
    var (file, copy) = (folder.appendingPathComponent(suggestedFilename), 2)
    while FileManager.default.fileExists(atPath: file.path) {
      file = folder.appendingPathComponent("\(name.deletingPathExtension) \(copy).\(name.pathExtension)")
      copy += 1
    }
    saved[ObjectIdentifier(download)] = file
    completionHandler(file)
  }
  func downloadDidFinish(_ download: WKDownload) { if let file = saved.removeValue(forKey: ObjectIdentifier(download)) { app.reveal(file) } }

  func webView(_ view: WKWebView, createWebViewWith config: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = action.request.url { leave(url, tab: web.inTab) }
    web.inTab = false
    return nil
  }

  func webView(_ view: WKWebView, didCommit navigation: WKNavigation!) { app.stopListening(for: self) }
  func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    let failure = error as NSError
    guard [NSURLErrorCannotConnectToHost, NSURLErrorNetworkConnectionLost, NSURLErrorTimedOut].contains(failure.code) else { return }
    if let url = failure.userInfo[NSURLErrorFailingURLErrorKey] as? URL, isOurs(url) { wanted = pathIn(url) }
    wait()
  }
  func webViewWebContentProcessDidTerminate(_ view: WKWebView) { view.reload() }

  func webView(_ view: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    decisionHandler(origin.host == home.host && origin.port == home.port && type == .microphone ? .grant : .deny)
  }
  func webView(_ view: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.beginSheetModal(for: window!) { completionHandler($0 == .OK ? panel.urls : nil) }
  }
  func webView(_ view: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    ask(message, "", yes: "OK", danger: false, completionHandler)
  }
}

/// After a restart of the Mac, or of Callback when they keep windows: the same windows at the same pages, each with its way back.
final class Restorer: NSObject, NSWindowRestoration {
  static func restoreWindow(withIdentifier id: NSUserInterfaceItemIdentifier, state: NSCoder, completionHandler: @escaping (NSWindow?, Error?) -> Void) {
    let made = app.make(state.decodeObject(of: NSString.self, forKey: "path") as String? ?? "/", history: state.decodeObject(of: NSData.self, forKey: "history"))
    completionHandler(made.window, nil)
  }
}
