import Cocoa
import WebKit

private func shade(_ light: Int, _ dark: Int) -> NSColor {
  NSColor(name: nil) { look in
    let hex = look.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light
    return NSColor(srgbRed: Double(hex >> 16) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255, alpha: 1)
  }
}
/// `--page` and `--accent` of web/src/app/globals.css.
let ground = shade(0xffffff, 0x1f1f1f)
let evergreen = shade(0x0f5f47, 0x8fd3b6)

/// The colour of a chosen row on this Mac, or nil when they have several and an app may use its own.
func accent(_ look: NSAppearance? = nil) -> NSColor? {
  if UserDefaults.standard.object(forKey: "AppleAccentColor") == nil { return nil }
  var color: NSColor?
  (look ?? NSApp.effectiveAppearance).performAsCurrentDrawingAppearance { color = NSColor.selectedContentBackgroundColor.usingColorSpace(.sRGB) }
  return color
}
func hex(_ color: NSColor) -> String { "#" + [color.redComponent, color.greenComponent, color.blueComponent].map { String(format: "%02x", Int(($0 * 255).rounded())) }.joined() }

/// The words come half a second late, because most of the time Callback has answered by then.
let waiting = """
<!doctype html><meta charset=utf-8><style>:root{color-scheme:light dark}html{height:100%;background:light-dark(#fff,#1f1f1f);color:light-dark(#1c1c1e,#f2f2f2);font:600 17px -apple-system}
body{height:100%;margin:0;display:grid;place-content:center;text-align:center;animation:late 0s .5s both}@keyframes late{from{visibility:hidden}}small{display:block;margin-top:8px;font-weight:400;font-size:13px;color:light-dark(#5e5e62,#a9a9ad)}</style>
<body>Starting Callback<small>The first start after an update takes about a minute.</small>
"""
/// The line that repairs it. desktop/build.mjs puts it here.
let stopped = Bundle.main.url(forResource: "stopped", withExtension: "html").flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? waiting

func isOurs(_ url: URL) -> Bool { url.host == home.host && url.port == home.port }
/// How far an update is, said by a program beside the app, which is away meanwhile (agent/update.mjs).
func isUpdate(_ url: URL) -> Bool { url.host == home.host && url.path.hasPrefix("/update/") }
func inSettings(_ path: String) -> Bool { path.hasPrefix("/settings") }
/// Such as "/jobs?job=12#pay".
func pathIn(_ url: URL) -> String { (url.path.isEmpty ? "/" : url.path) + (url.query.map { "?" + $0 } ?? "") + (url.fragment.map { "#" + $0 } ?? "") }

/// WebKit's view, without what only makes sense in a browser.
final class Web: WKWebView {
  /// What a browser adds to the menu under the right button. Copy, Look Up, Translate, Share, Speech and Services stay.
  private static let browserOnly: Set = ["Reload", "GoBack", "GoForward", "Stop", "OpenLink", "DownloadLinkedFile", "OpenImageInNewWindow", "DownloadImage", "OpenFrameInNewWindow", "CopyLinkWithHighlight"]

  /// They asked to print, so the PDF that the page opens next goes to the printer, unless they press something else first.
  var prints = false
  /// The last press, which a drag has to begin with.
  private(set) var press: NSEvent?
  override func mouseDown(with event: NSEvent) {
    (press, prints) = (event, false)
    super.mouseDown(with: event)
  }

  /// What the link under the right button leads to: a "page" or a "file" of ours, or "away". The page says it before each menu, and nil without a link.
  var under: String?
  /// They chose "Open in New Tab". WebKit knows one way out of a window, so this goes with it.
  var inTab = false

  override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
    super.willOpenMenu(menu, with: event)
    tidy(menu)
  }
  func tidy(_ menu: NSMenu) {
    // An address on this Mac is nothing to give to anybody.
    let without = ["page", "file"].contains(under) ? Self.browserOnly.union(["CopyLink", "ShareMenu"]) : Self.browserOnly
    for item in menu.items {
      let name = (item.identifier?.rawValue ?? "").replacingOccurrences(of: "WKMenuItemIdentifier", with: "")
      if without.contains(name) { menu.removeItem(item) }
      if name != "OpenLinkInNewWindow" { continue }
      if under == "file" { item.title = "Open" } else if under == "away" { item.title = "Open Link" } else {
        item.title = "Open in New Window"
        let tab = NSMenuItem(title: "Open in New Tab", action: #selector(openInTab), keyEquivalent: "")
        (tab.target, tab.representedObject) = (self, item)
        menu.insertItem(tab, at: menu.index(of: item))
      }
    }
    for (at, item) in menu.items.enumerated().reversed() where item.isSeparatorItem && (at == 0 || at == menu.items.count - 1 || menu.items[at - 1].isSeparatorItem) { menu.removeItem(at: at) }
  }
  @objc private func openInTab(_ tab: NSMenuItem) {
    guard let item = tab.representedObject as? NSMenuItem, let action = item.action else { return }
    inTab = true
    NSApp.sendAction(action, to: item.target, from: item)
  }
}

/// The page, with room above it for the bar of the system that finds words.
final class PageView: NSView, NSTextFinderBarContainer {
  let web: Web
  var findBarView: NSView? { didSet { oldValue?.removeFromSuperview(); place() } }
  var isFindBarVisible = false { didSet { place() } }

  init(_ web: Web) { self.web = web; super.init(frame: web.frame); addSubview(web) }
  required init?(coder: NSCoder) { nil }

  func findBarViewDidChangeHeight() { needsLayout = true }
  func contentView() -> NSView? { web }
  private func place() {
    if let findBarView { if isFindBarVisible { addSubview(findBarView) } else { findBarView.removeFromSuperview() } }
    needsLayout = true
  }

  override func layout() {
    super.layout()
    let (top, left, bar) = (safeAreaInsets.top, safeAreaInsets.left, isFindBarVisible ? findBarView?.frame.height ?? 0 : 0)
    findBarView?.frame = NSRect(x: left, y: bounds.height - top - bar, width: bounds.width - left, height: bar)
    #if compiler(>=6.2)
    if #available(macOS 26, *) {
      // The page goes on under the glass, and lays itself out in what is free.
      web.frame = bounds
      web.obscuredContentInsets = NSEdgeInsets(top: top + bar, left: left, bottom: 0, right: 0)
      return
    }
    #endif
    web.frame = NSRect(x: left, y: 0, width: bounds.width - left, height: bounds.height - top - bar)
  }
}
