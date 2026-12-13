// Native macOS window for Claude Code Appearance Manager.
// Starts the bundled Node.js server on 127.0.0.1, shows it in a WKWebView restricted to that origin,
// restarts it when asked (exit code 75) and stops it when the window closes. No network access of its own.
import Cocoa
import WebKit
import UniformTypeIdentifiers

let appName = "Claude Code Appearance Manager"
let selfTest = CommandLine.arguments.contains("--self-test")
let urlPattern = try! NSRegularExpression(pattern: "^http://127\\.0\\.0\\.1:[0-9]{1,5}/#[0-9a-f]{48}$")

final class Host: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var server: Process?
    var input: Pipe?
    var origin = ""
    var closing = false

    var resources: URL { Bundle.main.resourceURL!.appendingPathComponent("app") }

    func applicationDidFinishLaunching(_ note: Notification) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1440, height: 900)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: min(1560, screen.width), height: min(980, screen.height)),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = appName
        window.minSize = NSSize(width: 640, height: 480)
        window.backgroundColor = NSColor(red: 13/255, green: 14/255, blue: 17/255, alpha: 1)
        window.contentView = web
        window.delegate = self
        window.center()
        window.makeKeyAndOrderFront(nil)
        buildMenu()
        NSApp.activate(ignoringOtherApps: true)
        start()
    }

    func buildMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem(); main.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Quit \(appName)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        // Standard editing shortcuts for text fields in the page.
        let editItem = NSMenuItem(); main.addItem(editItem)
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit
        NSApp.mainMenu = main
    }

    func start() {
        let node = resources.appendingPathComponent("runtime/bin/node")
        let p = Process()
        p.executableURL = node
        p.arguments = [resources.appendingPathComponent("server.js").path, "--no-open", "--native", "--restartable"]
        p.currentDirectoryURL = resources
        let out = Pipe(), inp = Pipe()
        p.standardOutput = out
        p.standardInput = inp
        p.standardError = FileHandle.nullDevice
        p.terminationHandler = { [weak self] proc in
            DispatchQueue.main.async {
                guard let self = self, !self.closing else { return }
                if proc.terminationStatus == 75 { self.start() } else { NSApp.terminate(nil) }
            }
        }
        do { try p.run() } catch { return fail("Cannot start the bundled runtime: \(error.localizedDescription)") }
        server = p; input = inp
        DispatchQueue.global().async { [weak self] in
            var line = Data()
            let handle = out.fileHandleForReading
            let deadline = Date().addingTimeInterval(15)
            while Date() < deadline {
                let byte = handle.readData(ofLength: 1)
                if byte.isEmpty || byte == Data([10]) { break }
                line.append(byte)
            }
            let url = String(data: line, encoding: .utf8)?.trimmingCharacters(in: .whitespaces) ?? ""
            DispatchQueue.main.async {
                guard let self = self else { return }
                let range = NSRange(url.startIndex..., in: url)
                guard urlPattern.firstMatch(in: url, range: range) != nil, let target = URL(string: url) else {
                    return self.fail("Cannot start the local server. Close any other copy of the manager and try again.")
                }
                self.origin = "http://127.0.0.1:\(target.port!)"
                self.web.load(URLRequest(url: target))
            }
        }
    }

    func fail(_ message: String) {
        if selfTest { FileHandle.standardError.write((message + "\n").data(using: .utf8)!); exit(2) }
        let alert = NSAlert()
        alert.messageText = appName
        alert.informativeText = message
        alert.runModal()
        closing = true
        NSApp.terminate(nil)
    }

    // Only the local editor may load; everything else is refused (links open through the server's allowlist).
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url?.absoluteString ?? ""
        decisionHandler(url.hasPrefix(origin + "/") || url == "about:blank" ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }
    func webViewDidClose(_ webView: WKWebView) { window.close() }
    // --self-test (CI): exit 0 once the editor has rendered, 2 otherwise. Never logs the local URL or data.
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard selfTest else { return }
        var attempts = 0
        func poll() {
            web.evaluateJavaScript("!!document.querySelector('#termBody .line') && !!document.querySelector('#tabs button') && location.hash===''") { result, _ in
                if (result as? Bool) == true { self.finishSelfTest(0) }
                else if attempts > 80 { self.finishSelfTest(2) }
                else { attempts += 1; DispatchQueue.main.asyncAfter(deadline: .now() + 0.125, execute: poll) }
            }
        }
        poll()
    }
    func finishSelfTest(_ code: Int32) {
        closing = true
        try? input?.fileHandleForWriting.close()
        server?.terminate()
        exit(code)
    }
    // File picker for Import.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = false
        panel.allowedContentTypes = [.json]
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if closing { return true }
        web.evaluateJavaScript("typeof cfg!=='undefined' && !!cfg && JSON.stringify(cfg)!==appliedJSON && undoStack.length>0") { [weak self] result, _ in
            guard let self = self else { return }
            if (result as? Bool) == true {
                let alert = NSAlert()
                alert.messageText = "Close and discard unapplied edits?"
                alert.addButton(withTitle: "Discard")
                alert.addButton(withTitle: "Cancel")
                if alert.runModal() != .alertFirstButtonReturn { return }
            }
            self.closing = true
            self.window.close()
        }
        return false
    }
    func windowWillClose(_ note: Notification) {
        closing = true
        // The server exits when its stdin closes.
        try? input?.fileHandleForWriting.close()
        NSApp.terminate(nil)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ note: Notification) {
        closing = true
        try? input?.fileHandleForWriting.close()
        if let s = server, s.isRunning { s.terminate() }
    }
}

let app = NSApplication.shared
let host = Host()
app.delegate = host
app.setActivationPolicy(.regular)
app.run()
