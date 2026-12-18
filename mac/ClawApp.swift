// Claw for Mac — a menu bar app.
// Lives in the menu bar (no Dock icon). ⌃⌥Space or the menu opens Claw full-screen over your desktop.
// It starts the local Claw server, shows the UI in a WKWebView, and does speech natively
// (Apple Speech for listening, AVSpeechSynthesizer for replies), so voice works without Chrome.
import Cocoa
import WebKit
import Speech
import AVFoundation
import Carbon.HIToolbox

let info = Bundle.main.infoDictionary ?? [:]
let ROOT = info["ClawRoot"] as? String ?? ""
let NODE = info["ClawNode"] as? String ?? "/opt/homebrew/bin/node"
let PORT = 4747
let LOG = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Claw.log")

// MARK: - Local server
final class Server {
    var proc: Process?
    func isUp(_ done: @escaping (Bool) -> Void) {
        var r = URLRequest(url: URL(string: "http://127.0.0.1:\(PORT)/")!); r.timeoutInterval = 1
        URLSession.shared.dataTask(with: r) { _, resp, _ in done(resp is HTTPURLResponse) }.resume()
    }
    var waiting: [() -> Void] = []
    func start(_ ready: @escaping () -> Void) {
        // One start at a time: later callers just wait for the same server.
        if !waiting.isEmpty { waiting.append(ready); return }
        waiting = [ready]
        let done = { DispatchQueue.main.async { let w = self.waiting; self.waiting = []; w.forEach { $0() } } }
        isUp { up in
            if up { done(); return }
            DispatchQueue.main.async {
                let p = Process()
                p.executableURL = URL(fileURLWithPath: NODE)
                p.arguments = ["\(ROOT)/server.js"]
                p.currentDirectoryURL = URL(fileURLWithPath: ROOT)
                var env = ProcessInfo.processInfo.environment
                let home = FileManager.default.homeDirectoryForCurrentUser.path
                env["PATH"] = "\(home)/.local/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
                p.environment = env
                FileManager.default.createFile(atPath: LOG.path, contents: nil)
                if let h = try? FileHandle(forWritingTo: LOG) { p.standardOutput = h; p.standardError = h }
                do { try p.run(); self.proc = p } catch { NSLog("Claw: server failed: \(error)") }
                self.waitUp(tries: 60, done)
            }
        }
    }
    private func waitUp(tries: Int, _ ready: @escaping () -> Void) {
        isUp { up in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                if up || tries <= 0 { ready() } else { self.waitUp(tries: tries - 1, ready) }
            }
        }
    }
    func stop() { proc?.terminate(); proc = nil }
}

// MARK: - Native speech (listen + speak)
final class Voice: NSObject, AVSpeechSynthesizerDelegate {
    let recognizer = SFSpeechRecognizer(locale: Locale(identifier: Locale.preferredLanguages.first ?? "en-US")) ?? SFSpeechRecognizer(locale: Locale(identifier: "en-US"))!
    let engine = AVAudioEngine()
    let synth = AVSpeechSynthesizer()
    var request: SFSpeechAudioBufferRecognitionRequest?
    var task: SFSpeechRecognitionTask?
    var taskID = 0, last = "", on = false
    var silence: Timer?
    var emit: (String, Bool) -> Void = { _, _ in }
    var state: (String) -> Void = { _ in }
    var speaking: (Bool) -> Void = { _ in }

    override init() { super.init(); synth.delegate = self }

    func start() {
        guard !on else { return }
        SFSpeechRecognizer.requestAuthorization { st in
            DispatchQueue.main.async {
                guard st == .authorized else { self.state("denied"); return }
                AVCaptureDevice.requestAccess(for: .audio) { ok in
                    DispatchQueue.main.async { ok ? self.begin() : self.state("denied") }
                }
            }
        }
    }
    private func begin() {
        let input = engine.inputNode
        input.removeTap(onBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0)) { [weak self] buf, _ in self?.request?.append(buf) }
        engine.prepare()
        do { try engine.start() } catch { state("off"); return }
        on = true; newTask(); state("on")
    }
    func stop() {
        on = false; silence?.invalidate(); task?.cancel(); task = nil; request = nil
        engine.stop(); engine.inputNode.removeTap(onBus: 0); state("off")
    }
    private func newTask() {
        task?.cancel()
        taskID += 1; let my = taskID; last = ""
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        if recognizer.supportsOnDeviceRecognition { req.requiresOnDeviceRecognition = true }
        request = req
        task = recognizer.recognitionTask(with: req) { [weak self] res, err in
            DispatchQueue.main.async {
                guard let self, my == self.taskID else { return } // ignore stale tasks
                if let res {
                    let t = res.bestTranscription.formattedString
                    if t != self.last { self.last = t; self.emit(t, false); self.armSilence() }
                    if res.isFinal { self.finish() }
                } else if err != nil, self.on {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { if self.on && my == self.taskID { self.newTask() } }
                }
            }
        }
    }
    // A pause of ~1.1 s ends the sentence; then listening starts fresh.
    private func armSilence() {
        silence?.invalidate()
        silence = Timer.scheduledTimer(withTimeInterval: 1.1, repeats: false) { [weak self] _ in self?.finish() }
    }
    private func finish() {
        silence?.invalidate()
        let t = last; last = ""
        if !t.isEmpty { emit(t, true) }
        request?.endAudio()
        if on { newTask() }
    }

    func speak(_ text: String) {
        synth.stopSpeaking(at: .immediate)
        let u = AVSpeechUtterance(string: text)
        u.rate = 0.52
        if let v = AVSpeechSynthesisVoice.speechVoices().first(where: { $0.language.hasPrefix("en") && $0.quality == .enhanced }) { u.voice = v }
        synth.speak(u)
    }
    func hush() { synth.stopSpeaking(at: .immediate) }
    func speechSynthesizer(_ s: AVSpeechSynthesizer, didStart u: AVSpeechUtterance) { speaking(true) }
    func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) { speaking(false) }
    func speechSynthesizer(_ s: AVSpeechSynthesizer, didCancel u: AVSpeechUtterance) { speaking(false) }
}

// MARK: - Window
final class ClawWindow: NSWindow {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
}

// MARK: - App
final class App: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate {
    let server = Server()
    let voice = Voice()
    var status: NSStatusItem!
    var window: ClawWindow?
    var web: WKWebView?
    var hotKey: EventHotKeyRef?
    var openItem: NSMenuItem!

    func applicationDidFinishLaunching(_ n: Notification) {
        NSApp.setActivationPolicy(.accessory)
        buildMainMenu()
        status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let b = status.button {
            b.image = NSImage(systemSymbolName: "hand.raised.fingers.spread", accessibilityDescription: "Claw")
            b.image?.isTemplate = true
        }
        let m = NSMenu()
        openItem = m.addItem(withTitle: "Open Claw", action: #selector(toggle), keyEquivalent: " ")
        openItem.keyEquivalentModifierMask = [.control, .option]
        m.addItem(withTitle: "Ask Claw…", action: #selector(ask), keyEquivalent: "")
        m.addItem(withTitle: "Look (ask about the camera view)…", action: #selector(look), keyEquivalent: "")
        m.addItem(.separator())
        m.addItem(withTitle: "Open Workspace Folder", action: #selector(openWorkspace), keyEquivalent: "")
        m.addItem(withTitle: "Restart Server", action: #selector(restartServer), keyEquivalent: "")
        m.addItem(withTitle: "Show Log", action: #selector(showLog), keyEquivalent: "")
        m.addItem(.separator())
        m.addItem(withTitle: "Quit Claw", action: #selector(quit), keyEquivalent: "q")
        m.items.forEach { $0.target = self }
        status.menu = m

        voice.emit = { [weak self] t, f in self?.js("window.clawNative?.onSpeech(\(Self.json(["text": t, "final": f])))") }
        voice.state = { [weak self] s in self?.js("window.clawNative?.onState(\(Self.json(s)))") }
        voice.speaking = { [weak self] on in self?.js("window.clawNative?.onSpeaking(\(on))") }

        registerHotKey()
        server.start {}
        if !UserDefaults.standard.bool(forKey: "launchedBefore") || CommandLine.arguments.contains("--show") {
            UserDefaults.standard.set(true, forKey: "launchedBefore"); show()
        }
    }
    func applicationWillTerminate(_ n: Notification) { voice.stop(); server.stop() }
    // Opening Claw.app again (Finder, Spotlight, `open`) shows the window.
    func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows: Bool) -> Bool { show(); return false }

    // Edit menu so ⌘C/⌘V/⌘A work in text fields; ⌘W hides Claw.
    func buildMainMenu() {
        let main = NSMenu(), appItem = NSMenuItem(), editItem = NSMenuItem()
        main.addItem(appItem); main.addItem(editItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Hide Claw", action: #selector(hide), keyEquivalent: "w").target = self
        appMenu.addItem(withTitle: "Quit Claw", action: #selector(quit), keyEquivalent: "q").target = self
        appItem.submenu = appMenu
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit
        NSApp.mainMenu = main
    }

    func registerHotKey() {
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, _, _ in
            NotificationCenter.default.post(name: Notification.Name("clawHotKey"), object: nil); return noErr
        }, 1, &spec, nil, nil)
        let id = EventHotKeyID(signature: OSType(0x434C4157), id: 1) // 'CLAW'
        RegisterEventHotKey(UInt32(kVK_Space), UInt32(controlKey | optionKey), id, GetApplicationEventTarget(), 0, &hotKey)
        NotificationCenter.default.addObserver(self, selector: #selector(toggle), name: Notification.Name("clawHotKey"), object: nil)
    }

    // MARK: window
    func makeWindow() {
        let screen = NSScreen.main ?? NSScreen.screens[0]
        let w = ClawWindow(contentRect: screen.visibleFrame, styleMask: [.borderless], backing: .buffered, defer: false)
        w.backgroundColor = .black; w.isReleasedWhenClosed = false
        w.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
        let cfg = WKWebViewConfiguration()
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.userContentController.add(self, name: "claw")
        cfg.preferences.setValue(true, forKey: "developerExtrasEnabled")
        let wv = WKWebView(frame: w.contentView!.bounds, configuration: cfg)
        wv.autoresizingMask = [.width, .height]
        wv.uiDelegate = self; wv.navigationDelegate = self
        if #available(macOS 13.3, *) { wv.isInspectable = true }
        w.contentView!.addSubview(wv)
        window = w; web = wv
        let cache: Set<String> = [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache, WKWebsiteDataTypeFetchCache]
        WKWebsiteDataStore.default().removeData(ofTypes: cache, modifiedSince: .distantPast) {
            self.server.start { wv.load(URLRequest(url: URL(string: "http://localhost:\(PORT)/?app=mac")!, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData)) }
        }
    }
    @objc func toggle() {
        if let w = window, w.isVisible { hide() } else { show() }
    }
    func show() {
        if window == nil { makeWindow() } else { js("window.clawNative?.wake?.()"); voice.start() }
        let screen = NSScreen.main ?? NSScreen.screens[0]
        window!.setFrame(screen.visibleFrame, display: true)
        NSApp.activate(ignoringOtherApps: true)
        window!.makeKeyAndOrderFront(nil)
        openItem.title = "Hide Claw"
    }
    @objc func hide() {
        // Turn the camera and mic off while Claw is out of sight.
        js("window.clawNative?.sleep?.()"); voice.stop(); voice.hush()
        window?.orderOut(nil); openItem.title = "Open Claw"
    }

    // MARK: menu actions
    @objc func ask() { prompt("Ask Claw", "Anything you'd say after “Claw, …”") { t in self.show(); self.js("window.clawNative?.command(\(Self.json(t)))") } }
    @objc func look() { prompt("Look", "What should Claw look at? e.g. “what am I holding?”") { t in self.show(); self.js("window.claw?.openLook(\(Self.json(t)))") } }
    func prompt(_ title: String, _ msg: String, _ done: @escaping (String) -> Void) {
        NSApp.activate(ignoringOtherApps: true)
        let a = NSAlert(); a.messageText = title; a.informativeText = msg
        let f = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24)); a.accessoryView = f
        a.addButton(withTitle: "Go"); a.addButton(withTitle: "Cancel")
        a.window.initialFirstResponder = f
        if a.runModal() == .alertFirstButtonReturn, !f.stringValue.trimmingCharacters(in: .whitespaces).isEmpty {
            // Give the page a moment if it is starting up.
            let t = f.stringValue
            DispatchQueue.main.asyncAfter(deadline: .now() + (window == nil ? 4 : 0.2)) { done(t) }
            if window == nil { show() }
        }
    }
    @objc func openWorkspace() { NSWorkspace.shared.open(URL(fileURLWithPath: "\(ROOT)/workspace")) }
    @objc func showLog() { NSWorkspace.shared.open(LOG) }
    @objc func restartServer() { server.stop(); DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { self.server.start { self.web?.reload() } } }
    @objc func quit() { NSApp.terminate(nil) }

    // MARK: web bridge
    func js(_ s: String) { DispatchQueue.main.async { self.web?.evaluateJavaScript(s, completionHandler: nil) } }
    static func json(_ v: Any) -> String {
        if let s = v as? String, let d = try? JSONSerialization.data(withJSONObject: [s]), let str = String(data: d, encoding: .utf8) { return String(str.dropFirst().dropLast()) }
        guard let d = try? JSONSerialization.data(withJSONObject: v) else { return "null" }
        return String(data: d, encoding: .utf8) ?? "null"
    }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard let b = m.body as? [String: Any], let type = b["type"] as? String else { return }
        switch type {
        case "listen": (b["on"] as? Bool ?? true) ? voice.start() : voice.stop()
        case "speak": if let t = b["text"] as? String { voice.speak(t) }
        case "hush": voice.hush()
        case "hide": hide()
        default: break
        }
    }
    // Camera + mic for Claw's own page only.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler((origin.host == "localhost" || origin.host == "127.0.0.1") && origin.port == PORT ? .grant : .deny) // not the web-page proxy (PORT + 1)
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert(); a.messageText = "Claw"; a.informativeText = message; a.runModal(); completionHandler()
    }
    // Links that try to leave Claw open in your browser instead of replacing the UI.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let u = action.request.url, action.targetFrame?.isMainFrame == true, u.host != "localhost", u.host != "127.0.0.1", u.scheme?.hasPrefix("http") == true {
            NSWorkspace.shared.open(u); decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.run()
