import Cocoa

/// What I am doing, or what is ready: a line for it, and where it leads. The page says it (web/src/components/window/window.tsx).
struct Said: Equatable { let href: String?; let title: String?; let line: String }

/// The sidebar at its large size, because the page beside it is read at 15: the height of a row, its words, and the room of a sign before them.
private enum Large { static let row: CGFloat = 34, words: CGFloat = 15, sign: CGFloat = 22, gap: CGFloat = 8 }
private func large(_ name: String) -> NSImage { let one = symbol(name); return one.withSymbolConfiguration(.init(pointSize: 16, weight: .regular)) ?? one }

/// Arrows only move in it, and Return or the right arrow opens. Otherwise one walk through it would leave six steps in Back.
private final class Table: NSTableView {
  var enter: () -> Void = {}
  var left: () -> Void = {}
  override func keyDown(with event: NSEvent) { if ["\r", "\u{3}", "\u{F703}"].contains(event.charactersIgnoringModifiers) { enter() } else { super.keyDown(with: event) } }
  override func resignFirstResponder() -> Bool { left(); return super.resignFirstResponder() }
}

/// A button that takes a second line when its words do not fit in one. By itself it only gets wider.
private final class Words: NSButton {
  private var wide: CGFloat = 0
  override func layout() { super.layout(); if wide != bounds.width { wide = bounds.width; invalidateIntrinsicContentSize() } }
  override var intrinsicContentSize: NSSize {
    let one = super.intrinsicContentSize.height
    return NSSize(width: NSView.noIntrinsicMetric, height: wide > 0 ? min(cell!.cellSize(forBounds: NSRect(x: 0, y: 0, width: wide, height: 1000)).height, 2 * one) : one)
  }
}

final class Sidebar: NSViewController, NSTableViewDataSource, NSTableViewDelegate {
  let table: NSTableView = Table()
  let foot = NSStackView()
  /// Where they are, whatever row the arrows are on.
  private var here: Int?
  private var says: [Said] = []
  private let go: (_ path: String, _ byKey: Bool) -> Void

  init(go: @escaping (String, Bool) -> Void) { self.go = go; super.init(nibName: nil, bundle: nil) }
  required init?(coder: NSCoder) { nil }

  override func loadView() {
    table.addTableColumn(NSTableColumn(identifier: .init("place")))
    table.headerView = nil
    table.style = .sourceList
    table.rowHeight = Large.row
    table.dataSource = self
    table.delegate = self
    table.target = self
    table.action = #selector(pressed)
    table.setAccessibilityLabel("Places")
    (table as? Table)?.enter = { [weak self] in self?.open(byKey: true) }
    (table as? Table)?.left = { [weak self] in DispatchQueue.main.async { self?.pick(self?.here) } }
    let scroll = NSScrollView()
    scroll.documentView = table
    scroll.drawsBackground = false
    scroll.hasVerticalScroller = true
    scroll.autohidesScrollers = true // with a mouse, macOS shows it all the time otherwise
    foot.orientation = .vertical
    foot.alignment = .leading
    foot.spacing = 10
    foot.edgeInsets = NSEdgeInsets(top: 8, left: 18, bottom: 16, right: 12)
    let whole = NSStackView(views: [scroll, foot])
    whole.orientation = .vertical
    whole.alignment = .leading
    whole.spacing = 0
    for part in [scroll, foot] { part.widthAnchor.constraint(equalTo: whole.widthAnchor).isActive = true }
    view = whole
    show([])
    NotificationCenter.default.addObserver(self, selector: #selector(counted), name: Waits.changed, object: nil)
    NotificationCenter.default.addObserver(self, selector: #selector(counted), name: NSColor.systemColorsDidChangeNotification, object: nil)
  }

  /// What I am doing stands above Settings, where nothing under it moves when it comes and goes.
  func show(_ next: [Said]) {
    if next == says, !foot.views.isEmpty { return }
    says = next
    let lines = next.enumerated().map { at, said -> NSView in
      if said.href == nil { // that Callback has stopped: it leads nowhere, and has to be read
        let words = NSTextField(wrappingLabelWithString: said.line)
        words.font = .systemFont(ofSize: 12, weight: .medium)
        words.isSelectable = false
        return words
      }
      let title = button(said.title ?? said.line, at, Words.self)
      title.cell?.wraps = true
      title.cell?.truncatesLastVisibleLine = true
      title.toolTip = [said.title, said.line].compactMap { $0 }.joined(separator: ". ")
      title.setAccessibilityLabel(title.toolTip)
      title.font = .systemFont(ofSize: said.title == nil ? 12 : 13, weight: said.title == nil ? .regular : .medium)
      title.contentTintColor = said.title == nil ? .secondaryLabelColor : .labelColor
      let line = NSTextField(labelWithString: said.title == nil ? "" : said.line)
      line.font = .systemFont(ofSize: 12)
      line.textColor = .secondaryLabelColor
      line.lineBreakMode = .byTruncatingTail
      line.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
      line.setAccessibilityElement(false) // the button says both
      line.isHidden = said.title == nil
      let both = NSStackView(views: [title, line])
      both.orientation = .vertical
      both.alignment = .leading
      both.spacing = 2
      title.widthAnchor.constraint(equalTo: both.widthAnchor).isActive = true
      return both
    }
    let settings = button("Settings", -1)
    settings.font = .systemFont(ofSize: Large.words)
    // As wide as the signs above it, so that the words stand under each other. The button itself leaves 2 between the two.
    let gear = large("gearshape")
    settings.image = NSImage(size: NSSize(width: Large.sign + Large.gap - 2, height: gear.size.height), flipped: false) { _ in gear.draw(at: NSPoint(x: (Large.sign - gear.size.width) / 2, y: 0), from: .zero, operation: .sourceOver, fraction: 1); return true }
    settings.image?.isTemplate = true
    settings.imagePosition = .imageLeading
    settings.imageHugsTitle = true
    settings.contentTintColor = .labelColor
    foot.setViews(lines + [settings], in: .top)
    for line in lines { line.widthAnchor.constraint(equalTo: foot.widthAnchor, constant: -30).isActive = true }
  }
  private func button(_ title: String, _ tag: Int, _ kind: NSButton.Type = NSButton.self) -> NSButton {
    let made = kind.init(title: title, target: self, action: #selector(said))
    made.isBordered = false
    made.alignment = .left
    made.tag = tag
    made.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    return made
  }
  @objc private func said(_ button: NSButton) { go(button.tag < 0 ? "/settings" : says[button.tag].href ?? "/activity", false) }

  @objc private func counted() { table.reloadData(); pick(here) }
  @objc private func pressed() { open(byKey: false) }
  private func open(byKey: Bool) {
    guard table.selectedRow >= 0 else { return pick(here) }
    let was = here
    go(places[table.selectedRow].href, byKey)
    // Nothing came of it, because Callback does not answer: the row is again where they are.
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in if let self, self.here == was { self.pick(was) } }
  }

  /// The page is there now, however it came there.
  func pick(_ row: Int?) {
    here = row
    if let row { table.selectRowIndexes([row], byExtendingSelection: false) } else { table.deselectAll(nil) }
  }

  func numberOfRows(in table: NSTableView) -> Int { places.count }
  func tableView(_ table: NSTableView, typeSelectStringFor column: NSTableColumn?, row: Int) -> String? { places[row].title }
  func tableView(_ table: NSTableView, viewFor column: NSTableColumn?, row: Int) -> NSView? {
    let (place, cell) = (places[row], NSTableCellView())
    let (icon, name) = (NSImageView(image: large(place.symbol)), NSTextField(labelWithString: place.title))
    name.font = .systemFont(ofSize: Large.words)
    let waits = app.waits.counts[place.href] ?? 0
    let count = NSTextField(labelWithString: waits > 0 ? String(waits) : "")
    count.textColor = .secondaryLabelColor
    count.font = .monospacedDigitSystemFont(ofSize: 13, weight: .regular)
    count.setAccessibilityLabel(app.waits.words(place.href) ?? "")
    if accent() == nil { icon.contentTintColor = evergreen }
    (cell.imageView, cell.textField) = (icon, name)
    for part in [icon, name, count] { part.translatesAutoresizingMaskIntoConstraints = false; cell.addSubview(part) }
    NSLayoutConstraint.activate([
      icon.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 2), icon.widthAnchor.constraint(equalToConstant: Large.sign), icon.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
      name.leadingAnchor.constraint(equalTo: icon.trailingAnchor, constant: Large.gap), name.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
      count.leadingAnchor.constraint(greaterThanOrEqualTo: name.trailingAnchor, constant: 6), count.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -4), count.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
    ])
    return cell
  }
}
