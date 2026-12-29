import Cocoa
import PDFKit
import QuickLookUI

/// PDFs of the page as files on the disk, because Quick Look, a share, a drag and Preview all want a file. Only for them, and gone when Callback ends.
final class Papers {
  private let folder = FileManager.default.temporaryDirectory.appendingPathComponent("Callback-\(ProcessInfo.processInfo.processIdentifier)")
  private(set) var have: [String: URL] = [:]

  /// Gives nil when there is no PDF at this address.
  func get(_ address: String, _ then: @escaping (URL?) -> Void = { _ in }) {
    URLSession.shared.dataTask(with: URL(string: address, relativeTo: home)!) { data, response, _ in
      DispatchQueue.main.async { then(data.flatMap { self.keep($0, response, for: address) }) }
    }.resume()
  }
  private func keep(_ data: Data, _ response: URLResponse?, for address: String) -> URL? {
    guard (response as? HTTPURLResponse)?.statusCode == 200, response?.mimeType == "application/pdf", let name = response?.suggestedFilename else { have[address] = nil; return nil }
    // A folder for each, because the letter and the CV of two jobs can have one name.
    let place = folder.appendingPathComponent(address.map { $0.isLetter || $0.isNumber ? String($0) : "-" }.joined())
    let file = place.appendingPathComponent(name.replacingOccurrences(of: "/", with: "-"))
    do {
      try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      try data.write(to: file, options: .atomic)
    } catch { return nil }
    have[address] = file
    return file
  }
  /// They saved something, so a PDF can be another now.
  func renew() {
    let shown = Set(app.windows.compactMap(\.paper))
    have = have.filter { shown.contains($0.key) }
    app.windows.forEach { $0.getPaper() }
  }
  func forget() { try? FileManager.default.removeItem(at: folder) }
}

extension PageWindow: NSDraggingSource, QLPreviewPanelDataSource, NSSharingServicePickerToolbarItemDelegate {
  /// The PDF of this page, ready to go.
  var ready: URL? { paper.flatMap { app.papers.have[$0] } }

  func getPaper() {
    guard let asked = paper else { return offer() }
    app.papers.get(asked) { [weak self] _ in self?.offer() }
  }
  /// The share button is only there when there is something to share.
  private func offer() {
    guard let bar = window?.toolbar else { return }
    let at = bar.items.firstIndex { $0.itemIdentifier.rawValue == "share" }
    if ready != nil, at == nil { bar.insertItem(withItemIdentifier: .init("share"), at: bar.items.firstIndex { $0.itemIdentifier.rawValue == "calling" } ?? bar.items.count) }
    if ready == nil, let at { bar.removeItem(at: at) }
  }
  func items(for button: NSSharingServicePickerToolbarItem) -> [Any] { ready.map { [$0] } ?? [] }

  // MARK: Quick Look

  @objc func showPaper(_ sender: Any?) {
    guard ready != nil, let panel = QLPreviewPanel.shared() else { return }
    if panel.isVisible { panel.orderOut(nil) } else { panel.makeKeyAndOrderFront(nil) }
  }
  override func acceptsPreviewPanelControl(_ panel: QLPreviewPanel!) -> Bool { ready != nil }
  override func beginPreviewPanelControl(_ panel: QLPreviewPanel!) { panel.dataSource = self }
  override func endPreviewPanelControl(_ panel: QLPreviewPanel!) { panel.dataSource = nil }
  func numberOfPreviewItems(in panel: QLPreviewPanel!) -> Int { ready == nil ? 0 : 1 }
  func previewPanel(_ panel: QLPreviewPanel!, previewItemAt index: Int) -> QLPreviewItem! { ready as NSURL? }

  // MARK: Printing

  /// The page of the CV saves first and then opens its PDF, so what is printed is what they see. The others print the PDF that is there, or the page itself, such as a plan for an interview.
  @objc func printPaper(_ sender: Any?) {
    web.prints = can("pdf")
    if web.prints { return run("pdf", byKey: false) }
    if let ready { return put(onPaper: ready) }
    let job = web.printOperation(with: .shared)
    job.view?.frame = web.bounds // without a size WebKit draws empty sheets
    job.runModal(for: window!, delegate: nil, didRun: nil, contextInfo: nil)
  }
  private func put(onPaper file: URL) {
    PDFDocument(url: file)?.printOperation(for: .shared, scalingMode: .pageScaleToFit, autoRotate: true)?.runModal(for: window!, delegate: nil, didRun: nil, contextInfo: nil)
  }
  /// A PDF of ours opens where they read PDFs, and not at an address of this Mac in their browser.
  func openPaper(_ url: URL) {
    let toPrint = web.prints
    web.prints = false
    app.papers.get(pathIn(url)) { [weak self] file in
      if toPrint, let self, let file { self.put(onPaper: file) } else { app.leave(file ?? url) }
    }
  }

  // MARK: Dragging it out

  /// The page noticed a drag that began on a PDF. The button is still down, so the system goes on from here.
  func drag(_ address: String) {
    guard NSEvent.pressedMouseButtons & 1 == 1, let press = web.press, let item = dragged(address) else { return }
    web.beginDraggingSession(with: [item], event: press, source: self)
  }
  func dragged(_ address: String) -> NSDraggingItem? {
    guard let file = app.papers.have[address] else { return nil }
    let item = NSDraggingItem(pasteboardWriter: file as NSURL)
    let at = web.convert(window!.mouseLocationOutsideOfEventStream, from: nil)
    item.setDraggingFrame(NSRect(x: at.x - 32, y: at.y - 32, width: 64, height: 64), contents: NSWorkspace.shared.icon(forFile: file.path))
    return item
  }
  func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation { .copy }

  // MARK: Files that come in

  /// Dropped on the icon in the Dock, or opened with Callback in the Finder. The page may not be there yet.
  func take(_ files: [URL]) {
    given += files
    hand()
  }
  func hand() {
    if waits || given.isEmpty { return }
    let fits = given.filter { ((try? $0.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0) <= 10_000_000 }
    if fits.count < given.count { note("That file is too large.", "Use one under 10 MB.") }
    let files = fits.compactMap { file in (try? Data(contentsOf: file)).map { ["name": file.lastPathComponent, "data": $0.base64EncodedString()] } }
    given = []
    call("window.callback.take(files)", ["files": files])
  }
  func note(_ title: String, _ text: String) {
    let alert = NSAlert()
    (alert.messageText, alert.informativeText) = (title, text)
    alert.beginSheetModal(for: window!)
  }
}
