import Cocoa
import UserNotifications

/// What desktop/build.mjs wrote for this program. Read from the disk each time, because a repair can move Callback to another port while it is open.
func written(_ key: String) -> String? { NSDictionary(contentsOf: Bundle.main.bundleURL.appendingPathComponent("Contents/Info.plist"))?[key] as? String }
func address() -> URL { URL(string: "http://127.0.0.1:\(written("CallbackPort") ?? "3100")/")! }
var home = address()
let defaults = UserDefaults.standard

func symbol(_ name: String, _ says: String = "") -> NSImage { NSImage(systemSymbolName: name, accessibilityDescription: says) ?? NSImage() }

/// One place in the sidebar. The names are those of web/src/lib/nav-destinations.mjs.
struct Place { let href, title, symbol: String }
let places = [
  Place(href: "/", title: "Today", symbol: "sun.max"),
  Place(href: "/jobs", title: "Jobs", symbol: "briefcase"),
  Place(href: "/companies", title: "Companies", symbol: "building.2"),
  Place(href: "/applications", title: "Applications", symbol: "doc.text"),
  Place(href: "/interviews", title: "Interviews", symbol: "bubble.left.and.bubble.right"),
  Place(href: "/you", title: "You", symbol: "person.crop.circle"),
]
/// The parts of Settings, named as in web/src/components/settings/settings-screen.tsx.
let parts = [
  Place(href: "general", title: "General", symbol: "gearshape"),
  Place(href: "morning", title: "Mornings", symbol: "sunrise"),
  Place(href: "where", title: "Where I Look", symbol: "binoculars"),
  Place(href: "email", title: "Email", symbol: "envelope"),
  Place(href: "claude", title: "Claude", symbol: "text.bubble"),
  Place(href: "privacy", title: "Privacy", symbol: "hand.raised"),
  Place(href: "files", title: "Your Files", symbol: "folder"),
  Place(href: "help", title: "Help", symbol: "questionmark.circle"),
]
let calling = Place(href: "/applications/call", title: "A Recruiter Is Calling", symbol: "phone.arrow.down.left")
func placeOf(_ path: String) -> Int? { path == calling.href ? nil : path == "/" ? 0 : places.firstIndex { $0.href != "/" && (path == $0.href || path.hasPrefix($0.href + "/")) } }

/// How many things wait for them in each place. The sidebar of every window and the icon in the Dock read this one, so the icon is right with every window closed.
final class Waits {
  static let changed = Notification.Name("waits")
  private(set) var counts: [String: Int] = [:]
  func words(_ href: String) -> String? { counts[href].flatMap { $0 == 0 ? nil : href == "/jobs" ? "\($0) new" : "\($0) waiting for you" } }
  /// Other people wait for an answer. New jobs do not, so the icon leaves them out.
  var people: Int { counts.filter { $0.key != "/jobs" }.values.reduce(0, +) }

  private struct Answer: Decodable { let waits: [String: Int]; let mornings: Bool }

  @objc func look() {
    URLSession.shared.dataTask(with: home.appendingPathComponent("api/waits")) { data, response, _ in
      guard (response as? HTTPURLResponse)?.statusCode == 200, let data, let now = try? JSONDecoder().decode(Answer.self, from: data) else { return }
      DispatchQueue.main.async {
        // Turned on a moment ago, or on since before this window could ask and they are looking at it now. macOS asks only once.
        if now.mornings, defaults.object(forKey: "mornings") as? Bool == false || app.windows.contains(where: \.isSettings) { app.allowAlerts() }
        defaults.set(now.mornings, forKey: "mornings")
        if now.waits == self.counts { return }
        self.counts = now.waits
        NSApp.dockTile.badgeLabel = self.people > 0 ? String(self.people) : nil
        NotificationCenter.default.post(name: Self.changed, object: nil)
      }
    }.resume()
  }
}

/// The service that answers with the pages may still be starting (at login, or after an update), so this asks until it does.
/// Another program, or another copy of Callback, can have taken the port: only the mark of our own folder counts (web/src/lib/whose.mjs).
/// When somebody else answers, or nobody does for too long, the windows say what repairs it. Once that is done, they go on by themselves.
final class Service {
  private var asking = false
  private var patience: Date?

  func ask() {
    patience = Date(timeIntervalSinceNow: 180)
    if !asking { asking = true; look() }
  }

  private func look() {
    home = address()
    var request = URLRequest(url: home.appendingPathComponent("icon.svg"), timeoutInterval: 60) // a file, because the answer to "/" is all the work of Today
    request.httpMethod = "HEAD"
    URLSession.shared.dataTask(with: request) { _, response, _ in
      let answer = response as? HTTPURLResponse
      let ready = answer.map { $0.statusCode < 500 } ?? false
      let ours = ready && answer?.value(forHTTPHeaderField: "X-Callback-Folder") == written("CallbackFolder")
      DispatchQueue.main.async {
        let waiting = app.windows.filter(\.waits)
        if ours || waiting.isEmpty {
          self.asking = false
          waiting.forEach { $0.arrive() }
          return app.waits.look()
        }
        if let until = self.patience, ready || Date() > until {
          self.patience = nil
          waiting.forEach { $0.show(stopped) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + (self.patience == nil ? 1 : 0.25)) { self.look() } // somebody waits for it, until I have said that it did not start
      }
    }.resume()
  }
}

class App: NSObject, NSApplicationDelegate {
  var windows: [PageWindow] = []
  let waits = Waits()
  let papers = Papers()
  let service = Service()
  let menus = Menus()
  private var clock: Timer?

  func applicationWillFinishLaunching(_ note: Notification) {
    // An update puts this program in the place of one that still runs, and starts it beside that one (setup.mjs).
    for old in NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "") where old != .current && old.bundleURL?.path == Bundle.main.bundlePath { old.terminate() }
    look()
    NSApp.mainMenu = menus.bar()
    Alerts.center.delegate = self // before the start is over, or the press that started Callback is lost
  }
  /// Light or dark, when they chose one in Settings. The page keeps the choice, and says it to `defaults` so that the next start has it before the page is there.
  func look() { NSApp.appearance = defaults.string(forKey: "look").flatMap { NSAppearance(named: $0 == "dark" ? .darkAqua : .aqua) } }

  func applicationDidFinishLaunching(_ note: Notification) {
    if windows.isEmpty {
      // "Remind Me in an Hour" with Callback closed starts it, and needs no window.
      let answer = note.userInfo?[NSApplication.launchUserNotificationUserInfoKey] as? UNNotificationResponse
      if answer?.actionIdentifier == Alerts.later { return }
      open("/")
    }
    clock = Timer.scheduledTimer(timeInterval: 60, target: waits, selector: #selector(Waits.look), userInfo: nil, repeats: true)
    clock?.tolerance = 10
    NSApp.activate(ignoringOtherApps: true)
  }

  // What reaches outside this program, so a test can stand in for it.
  var frame: NSWindow.Type { NSWindow.self }
  var keepsPlaces: Bool { true }
  /// To their browser, or to another program of this Mac.
  func leave(_ url: URL) { NSWorkspace.shared.open(url) }
  func allowAlerts() { Alerts.allow() }
  func reveal(_ file: URL) { NSWorkspace.shared.activateFileViewerSelecting([file]) }

  // MARK: Windows

  func make(_ path: String, history: Any? = nil) -> PageWindow {
    let made = PageWindow(path, history: history)
    windows.append(made)
    return made
  }
  @discardableResult func open(_ path: String, tabOf other: NSWindow? = nil) -> PageWindow {
    let last = front(inSettings(path))?.window
    let made = make(path)
    if let other { other.addTabbedWindow(made.window!, ordered: .above) } else if let last { made.window!.setFrameTopLeftPoint(NSPoint(x: last.frame.minX + 24, y: last.frame.maxY - 24)) }
    made.window!.makeKeyAndOrderFront(nil)
    return made
  }
  func closed(_ window: PageWindow) { DispatchQueue.main.async { self.windows.removeAll { $0 === window } } } // not now: it is still at work on its own end

  private func front(_ settings: Bool) -> PageWindow? {
    let those = windows.filter { $0.isSettings == settings }
    return NSApp.orderedWindows.lazy.compactMap { window in those.first { $0.window === window } }.first ?? those.first
  }
  /// In the window in front, or in a new one when there is none. `byKey`: the keyboard goes there too.
  func bring(_ path: String, byKey: Bool = false) {
    NSApp.activate(ignoringOtherApps: true)
    guard let front = front(inSettings(path)) else { open(path); return }
    front.window!.makeKeyAndOrderFront(nil)
    front.go(path, byKey: byKey)
  }
  @objc func newWindow(_ sender: Any?) { open("/") }

  @objc func about(_ sender: Any?) {
    let words = NSAttributedString(string: "Your talent agent for software and AI jobs. Your files stay on this Mac.", attributes: [.font: NSFont.systemFont(ofSize: NSFont.smallSystemFontSize), .foregroundColor: NSColor.secondaryLabelColor])
    NSApp.orderFrontStandardAboutPanel(options: [.credits: words])
  }
  /// From the menu bar or the Dock, also with every window closed.
  @objc func place(_ item: NSMenuItem) { bring(item.representedObject as? String ?? "/", byKey: NSApp.currentEvent?.type == .keyDown) }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
    if windows.isEmpty { open("/") }
    return true
  }

  /// A link to a place, or files dropped on the icon in the Dock.
  func application(_ sender: NSApplication, open urls: [URL]) {
    if let place = urls.lazy.compactMap(placeIn).first { bring(place) }
    let files = urls.filter(\.isFileURL)
    if !files.isEmpty { (front(false) ?? open("/")).take(files) }
  }
  func applicationWillTerminate(_ note: Notification) { papers.forget() }

  func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

  func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
    let menu = NSMenu()
    for place in [calling] + places {
      let count = waits.counts[place.href] ?? 0
      let item = menu.addItem(withTitle: count > 0 ? "\(place.title) (\(count))" : place.title, action: #selector(place(_:)), keyEquivalent: "")
      (item.target, item.representedObject) = (self, place.href)
    }
    return menu
  }

  // MARK: Hearing them

  /// `Ears`, where this Mac has them, and the window that listens. One microphone, so one for all windows.
  private var ears: AnyObject?
  private weak var listener: PageWindow?

  @MainActor func hear(_ body: [String: String], for window: PageWindow) {
    #if compiler(>=6.2)
    guard #available(macOS 26, *) else { return }
    let ears = self.ears as? Ears ?? Ears { [weak self] said in
      self?.listener?.web.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('callback:speech', { detail: said }))", arguments: ["said": said], in: nil, in: .page) { _ in }
    }
    self.ears = ears
    switch body["do"] {
    case "start": if let id = body["id"], let language = body["language"] { listener = window; ears.start(id, language) }
    case "stop": ears.stop()
    default: ears.cancel()
    }
    #endif
  }
  /// Nobody listens for a page that is gone, or behind a closed window.
  @MainActor func stopListening(for window: PageWindow) { if listener === window { hear([:], for: window) } }
}
