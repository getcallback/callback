// What macOS reads about Callback.app before it runs. The program reads its version, port and folder here too (`written` in App.swift).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { markOf } from '../web/src/lib/whose.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');

/** @param {string} port */
export const plist = (port) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Callback</string>
  <key>CFBundleIdentifier</key><string>app.callback.desktop</string>
  <key>CFBundleExecutable</key><string>Callback</string>
  <key>CFBundleIconFile</key><string>Callback</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${JSON.parse(readFileSync(new URL('../web/package.json', import.meta.url), 'utf8')).version}</string>
  <key>CallbackPort</key><string>${port}</string>
  <key>CallbackFolder</key><string>${markOf(ROOT)}</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>CFBundleURLTypes</key><array><dict><key>CFBundleURLName</key><string>app.callback.desktop</string><key>CFBundleURLSchemes</key><array><string>callback</string></array></dict></array>
  <key>CFBundleDocumentTypes</key><array><dict><key>CFBundleTypeName</key><string>CV or email</string><key>CFBundleTypeRole</key><string>Viewer</string><key>LSHandlerRank</key><string>Alternate</string><key>LSItemContentTypes</key><array><string>com.adobe.pdf</string><string>com.apple.mail.email</string><string>org.openxmlformats.wordprocessingml.document</string></array></dict></array>
  <key>NSMicrophoneUsageDescription</key><string>So you can speak instead of typing.</string>
  <key>NSSpeechRecognitionUsageDescription</key><string>So your Mac can turn what you say into words.</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
`;
