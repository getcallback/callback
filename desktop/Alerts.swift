import Cocoa
import UserNotifications

/// A link from outside, such as callback://jobs?job=12. Any web page can send one, so it only opens a place on this list, and starts nothing there: a page that fills in a form lies one step deeper.
func placeIn(_ url: URL) -> String? {
  guard url.scheme == "callback", let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
  let steps = ([parts.host ?? ""] + parts.path.split(separator: "/").map(String.init)).filter { !$0.isEmpty }
  let known = places.map(\.href) + ["/settings"]
  guard steps.count < 3, steps.allSatisfy({ $0.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil }), known.contains("/" + (steps.first ?? "")) else { return nil }
  var to = URLComponents()
  to.path = "/" + steps.joined(separator: "/")
  let asks = parts.queryItems?.filter { ["job", "company", "application"].contains($0.name) } ?? []
  if !asks.isEmpty { to.queryItems = asks }
  return to.string
}

/// Alerts come from Callback itself, so that they have its name, its icon and its buttons.
enum Alerts {
  static let later = "later"
  static var center: UNUserNotificationCenter { .current() }

  /// Only called when I look every morning: that is when there is something to say.
  static func allow() { center.requestAuthorization(options: [.alert]) { _, _ in } }

  /// `Callback --notify <text> <place> <kind>`: this same program, run for a moment by agent/alerts.mjs, also with no window open. Ends with 0 when macOS has it, with 1 when they were never asked, and with 3 when they said no to alerts. Without words it only says which of them it is.
  static func send(_ words: ArraySlice<String>) -> Never {
    let words = Array(words)
    guard words.isEmpty || words.count == 3 else { exit(2) }
    let reminder = UNNotificationAction(identifier: later, title: "Remind Me in an Hour")
    let practise = UNNotificationAction(identifier: "practise", title: "Practise Now", options: .foreground)
    center.setNotificationCategories([
      UNNotificationCategory(identifier: "practise", actions: [practise, reminder], intentIdentifiers: []),
      UNNotificationCategory(identifier: "day", actions: [reminder], intentIdentifiers: []),
    ])
    center.getNotificationSettings { now in
      if now.authorizationStatus == .notDetermined { exit(1) }
      if now.authorizationStatus == .denied { exit(3) }
      if words.isEmpty { exit(0) }
      let content = UNMutableNotificationContent()
      (content.title, content.body, content.categoryIdentifier, content.userInfo) = ("Callback", words[0], words[2], ["place": words[1]])
      center.add(UNNotificationRequest(identifier: words[1], content: content, trigger: nil)) { exit($0 == nil ? 0 : 1) }
    }
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 20))
    exit(1)
  }
}

extension App: UNUserNotificationCenterDelegate {
  func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent note: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) { done([.banner, .list]) }

  func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive answer: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
    let request = answer.notification.request
    if answer.actionIdentifier == UNNotificationDismissActionIdentifier { return done() }
    if answer.actionIdentifier != Alerts.later {
      bring(request.content.userInfo["place"] as? String ?? "/")
      return done()
    }
    center.add(UNNotificationRequest(identifier: request.identifier, content: request.content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 3600, repeats: false))) { _ in
      DispatchQueue.main.async {
        done()
        if self.windows.isEmpty { NSApp.terminate(nil) } // it was started for this alone
      }
    }
  }
}
