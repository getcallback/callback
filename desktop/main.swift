// Callback in a window of its own on a Mac. It shows the app that runs on this Mac at 127.0.0.1. Everything else (job posts, company sites) opens in their browser.
// App.swift is the program, PageWindow.swift a window, Page.swift the page in it, Sidebar.swift and Menus.swift what stands around the page, Alerts.swift speaks to them, and Ears.swift hears what they say.
import Cocoa

if CommandLine.arguments.dropFirst().first == "--notify" { Alerts.send(CommandLine.arguments.dropFirst(2)) }

Barlow.wear()
let app = App()
NSApplication.shared.delegate = app
NSApp.setActivationPolicy(.regular)
NSApp.run()
