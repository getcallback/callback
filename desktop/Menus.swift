import Cocoa

/// "Not for me" of a button is "Not for Me" in the menu bar, as in every Mac app.
func titled(_ words: String) -> String {
  let small: Set = ["a", "an", "the", "and", "or", "but", "for", "to", "of", "in", "on", "at", "by", "as"]
  let all = words.split(separator: " ").map(String.init)
  return all.enumerated().map { at, word in at > 0 && at < all.count - 1 && small.contains(word) ? word : word.prefix(1).uppercased() + word.dropFirst() }.joined(separator: " ")
}

/// "shift+mod+r" of web/src/lib/commands.mjs, as the menu bar wants it.
private func keys(_ written: String) -> (String, NSEvent.ModifierFlags) {
  let named = ["enter": "\r", "backspace": "\u{8}", "arrowup": "\u{F700}", "arrowdown": "\u{F701}"]
  let parts = written.components(separatedBy: "+")
  let holds: [String: NSEvent.ModifierFlags] = ["mod": .command, "shift": .shift, "alt": .option]
  return (named[parts.last!] ?? parts.last!, parts.dropLast().reduce(into: []) { $0.formUnion(holds[$1] ?? []) })
}
private func press(_ item: NSMenuItem, _ written: String) { (item.keyEquivalent, item.keyEquivalentModifierMask) = keys(written) }

final class Menus: NSObject {
  /// What a page can do has its place here before the page says so, grey until then. The page's own words and keys count once it does.
  private var known: [(item: NSMenuItem, title: String, key: String)] = []
  private let job = NSMenu(title: "Job")
  private let interview = NSMenu(title: "Interview")
  private let stages = NSMenu(title: "Change Stage")
  /// Commands with no place of their own, at the end of Interview when the page is about one, and otherwise of Job.
  private var others: [NSMenuItem] = []

  /// The window in front changed, or what its page can do.
  func follow(_ window: PageWindow) {
    let list = window.commands
    let main = list.last { $0.main }
    func say(_ item: NSMenuItem, _ command: Command) {
      let more = item.title.hasSuffix("…") ? "…" : ""
      item.title = titled(command.title) + more
      press(item, command.id == main?.id ? "mod+enter" : command.key)
    }
    for (item, title, key) in known {
      item.title = title
      if let command = list.last(where: { $0.id == item.representedObject as? String }) { say(item, command) } else { press(item, key) }
    }
    // Print does what the page says for its PDF, and keeps its own name.
    let homeless = list.filter { command in command.id != "pdf" && !known.contains { $0.item.representedObject as? String == command.id } }
    func made(_ command: Command) -> NSMenuItem { let item = does(command.title, command.id); say(item, command); return item }
    stages.items = homeless.filter { $0.id.hasPrefix("stage:") }.map(made)
    others.forEach { $0.menu?.removeItem($0) }
    others = homeless.filter { !$0.id.hasPrefix("stage:") }.map(made)
    if !others.isEmpty { others.insert(.separator(), at: 0) }
    others.forEach((window.isAbout("/interviews") ? interview : job).addItem)
  }

  private func does(_ title: String, _ id: String) -> NSMenuItem {
    let item = NSMenuItem(title: title, action: #selector(PageWindow.command), keyEquivalent: "")
    item.representedObject = id
    return item
  }

  func bar() -> NSMenu {
    func item(_ title: String, _ action: Selector?, _ key: String = "", _ more: NSEvent.ModifierFlags = [], to target: AnyObject? = nil, _ with: Any? = nil) -> NSMenuItem {
      let made = NSMenuItem(title: title, action: action, keyEquivalent: key)
      if !key.isEmpty { made.keyEquivalentModifierMask = more.union(.command) }
      (made.target, made.representedObject) = (target, with)
      return made
    }
    func can(_ title: String, _ id: String, _ key: String = "", _ action: Selector = #selector(PageWindow.command)) -> NSMenuItem {
      let made = does(title, id)
      made.action = action
      press(made, key)
      known.append((made, title, key))
      return made
    }
    func sub(_ title: String, _ items: [NSMenuItem], in given: NSMenu? = nil) -> NSMenuItem {
      let (made, menu) = (NSMenuItem(title: title, action: nil, keyEquivalent: ""), given ?? NSMenu(title: title))
      menu.items = items
      made.submenu = menu
      return made
    }
    func find(_ title: String, _ action: NSTextFinder.Action, _ key: String, _ more: NSEvent.ModifierFlags = []) -> NSMenuItem {
      let made = item(title, #selector(PageWindow.performFind), key, more)
      made.tag = action.rawValue
      return made
    }
    let line = NSMenuItem.separator
    let services = sub("Services", [])
    // Command and + is Command and = on most keyboards, and both have to work.
    let larger = item("Zoom In", #selector(PageWindow.bigger), "=")
    (larger.isHidden, larger.allowsKeyEquivalentWhenHidden) = (true, true)
    let window = sub("Window", [item("Minimize", #selector(NSWindow.performMiniaturize), "m"), item("Zoom", #selector(NSWindow.performZoom)), line(), item("Bring All to Front", #selector(NSApplication.arrangeInFront))])
    let help = sub("Help", [can("All Keys", "keys", "mod+/"), item("Report a Problem", #selector(App.place), to: app, "/settings#report")])

    let bar = NSMenu()
    bar.items = [
      sub("Callback", [
        item("About Callback", #selector(App.about), to: app),
        item("Check for Updates…", #selector(App.place), to: app, "/settings#update"), line(),
        item("Settings…", #selector(App.place), ",", to: app, "/settings"), line(),
        services, line(),
        item("Hide Callback", #selector(NSApplication.hide), "h"), item("Hide Others", #selector(NSApplication.hideOtherApplications), "h", .option), item("Show All", #selector(NSApplication.unhideAllApplications)), line(),
        item("Quit Callback", #selector(NSApplication.terminate), "q"),
      ]),
      sub("File", [
        can("Add a Job…", "add", "mod+n"), line(),
        item("New Window", #selector(App.newWindow), "n", .option, to: app), item("New Tab", #selector(NSResponder.newWindowForTab), "t"), item("Open This in New Window", #selector(PageWindow.again), "o", .shift), line(),
        can("Save", "save", "mod+s"),
        item("Close", #selector(NSWindow.performClose), "w"), line(),
        item("Quick Look", #selector(PageWindow.showPaper), "y"), item("Print…", #selector(PageWindow.printPaper), "p"),
      ]),
      sub("Edit", [
        can("Undo", "undo", "mod+z", #selector(PageWindow.takeBack)), can("Redo", "redo", "shift+mod+z", #selector(PageWindow.takeBack)), line(),
        item("Cut", #selector(NSText.cut), "x"), item("Copy", #selector(NSText.copy), "c"), item("Paste", #selector(NSText.paste), "v"), item("Paste and Match Style", #selector(NSTextView.pasteAsPlainText), "v", [.option, .shift]), item("Delete", #selector(NSText.delete)), item("Select All", #selector(NSText.selectAll), "a"), line(),
        sub("Find", [find("Find…", .showFindInterface, "f"), find("Find Next", .nextMatch, "g"), find("Find Previous", .previousMatch, "g", .shift), find("Use Selection for Find", .setSearchString, "e"), line(), can("Search in This List", "search", "alt+mod+f")]),
        sub("Spelling and Grammar", [item("Show Spelling and Grammar", #selector(NSText.showGuessPanel), ":"), item("Check Document Now", #selector(NSText.checkSpelling), ";"), line(), item("Check Spelling While Typing", #selector(NSTextView.toggleContinuousSpellChecking)), item("Check Grammar With Spelling", #selector(NSTextView.toggleGrammarChecking)), item("Correct Spelling Automatically", #selector(NSTextView.toggleAutomaticSpellingCorrection))]),
        sub("Substitutions", [item("Show Substitutions", #selector(NSTextView.orderFrontSubstitutionsPanel)), line(), item("Smart Quotes", #selector(NSTextView.toggleAutomaticQuoteSubstitution)), item("Smart Dashes", #selector(NSTextView.toggleAutomaticDashSubstitution)), item("Text Replacement", #selector(NSTextView.toggleAutomaticTextReplacement))]),
        sub("Transformations", [item("Make Upper Case", #selector(NSResponder.uppercaseWord)), item("Make Lower Case", #selector(NSResponder.lowercaseWord)), item("Capitalize", #selector(NSResponder.capitalizeWord))]),
        sub("Speech", [item("Start Speaking", #selector(NSTextView.startSpeaking)), item("Stop Speaking", #selector(NSTextView.stopSpeaking))]),
      ]),
      sub("View", [
        item("Show Sidebar", #selector(NSSplitViewController.toggleSidebar), "s", .control), line(),
        item("Actual Size", #selector(PageWindow.actualSize), "0"), item("Zoom In", #selector(PageWindow.bigger), "+"), larger, item("Zoom Out", #selector(PageWindow.smaller), "-"), line(),
        item("Reload", #selector(PageWindow.reload), "r"), line(),
        item("Enter Full Screen", #selector(NSWindow.toggleFullScreen), "f", .control),
      ]),
      sub("Go", [item("Back", #selector(PageWindow.back), "["), item("Forward", #selector(PageWindow.forward), "]"), can("Go To…", "go", "mod+k"), line()]
        + places.enumerated().map { item($1.title, #selector(App.place), String($0 + 1), to: app, $1.href) }
        + [line(), item(calling.title, #selector(App.place), to: app, calling.href)]),
      sub("Job", [
        can("Ask Somebody You Know First", "ask"), can("Get My Application Ready", "prepare"), can("Open the Application", "open"), can("Open the Post", "post", "mod+o"), line(),
        can("I Applied", "applied"), can("Not for Me", "pass", "mod+backspace"), can("Keep for Later", "later"), can("Put It Back", "back"), sub("Change Stage", [], in: stages), line(),
        can("Compare the Best Jobs", "compare"), can("Look for New Jobs", "look"),
      ], in: job),
      sub("Interview", [
        can("Join the Interview", "join"), line(),
        can("Practise", "practise"), can("Continue", "go-on"), line(),
        can("Send Answer", "send"), can("Next Question", "next"), can("Say the Question Again", "again", "shift+mod+r"), can("Speak", "speak", "shift+mod+m"), can("Run the Examples", "run", "shift+mod+enter"), can("Finish", "finish"), line(),
        can("Go Over What They Asked", "tell"),
      ], in: interview),
      sub("Format", [
        can("Bold", "bold", "mod+b"), can("Italic", "italic", "mod+i"), can("Underline", "underline", "mod+u"), line(),
        can("Larger", "larger", "shift+mod+."), can("Smaller", "smaller", "shift+mod+,"), line(),
        can("Add a Link…", "link"), can("Plain Again", "plain", "mod+\\"), line(),
        can("Move Up", "up", "alt+arrowup"), can("Move Down", "down", "alt+arrowdown"),
      ]),
      window, help,
    ]
    NSApp.servicesMenu = services.submenu
    NSApp.windowsMenu = window.submenu
    NSApp.helpMenu = help.submenu
    return bar
  }
}
