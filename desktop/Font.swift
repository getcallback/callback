import AppKit

/// Barlow, as in the pages: also in the sidebar, the title, the buttons, the menus and the questions that macOS draws for us.
/// AppKit has no setting for that. So whoever asks it for its own font gets Barlow in the same size and weight. Where macOS asks in another way, or Barlow is missing, its own font stays.
enum Barlow {
  static func wear() {
    for file in Bundle.main.urls(forResourcesWithExtension: "woff2", subdirectory: nil) ?? [] { CTFontManagerRegisterFontsForURL(file as CFURL, .process, nil) }
    guard NSFont(name: "BarlowScreen-Regular", size: 13) != nil else { return }
    typealias Sized = @convention(c) (AnyObject, Selector, CGFloat) -> NSFont
    for name in ["systemFontOfSize:", "boldSystemFontOfSize:", "titleBarFontOfSize:", "menuFontOfSize:", "menuBarFontOfSize:", "messageFontOfSize:", "toolTipsFontOfSize:", "labelFontOfSize:", "controlContentFontOfSize:", "paletteFontOfSize:", "toolbarLabelFontOfSize:", "_toolbarLabelFontOfSize:"] {
      replace(name) { theirs, by in { one, size in inBarlow(unsafeBitCast(theirs, to: Sized.self)(one, by, size)) } as @convention(block) (AnyObject, CGFloat) -> NSFont }
    }
    typealias Weighed = @convention(c) (AnyObject, Selector, CGFloat, CGFloat) -> NSFont
    for name in ["systemFontOfSize:weight:", "monospacedDigitSystemFontOfSize:weight:"] {
      replace(name) { theirs, by in { one, size, weight in inBarlow(unsafeBitCast(theirs, to: Weighed.self)(one, by, size, weight)) } as @convention(block) (AnyObject, CGFloat, CGFloat) -> NSFont }
    }
    typealias Styled = @convention(c) (AnyObject, Selector, NSString, NSDictionary) -> NSFont
    replace("preferredFontForTextStyle:options:") { theirs, by in { one, style, options in inBarlow(unsafeBitCast(theirs, to: Styled.self)(one, by, style, options)) } as @convention(block) (AnyObject, NSString, NSDictionary) -> NSFont }
  }
  /// The name of a system font begins with a dot. Every other font was chosen, so it stays.
  private static func inBarlow(_ theirs: NSFont) -> NSFont {
    guard theirs.fontName.hasPrefix(".") else { return theirs }
    let weight = (theirs.fontDescriptor.object(forKey: .traits) as? [NSFontDescriptor.TraitKey: Any])?[.weight] as? CGFloat ?? 0
    let name = weight >= NSFont.Weight.semibold.rawValue - 0.01 ? "SemiBold" : weight >= NSFont.Weight.medium.rawValue - 0.01 ? "Medium" : "Regular"
    return NSFont(name: "BarlowScreen-" + name, size: theirs.pointSize) ?? theirs
  }
  private static func replace(_ name: String, _ with: (IMP, Selector) -> Any) {
    let selector = Selector((name))
    guard let method = class_getClassMethod(NSFont.self, selector) else { return }
    method_setImplementation(method, imp_implementationWithBlock(with(method_getImplementation(method), selector)))
  }
}
