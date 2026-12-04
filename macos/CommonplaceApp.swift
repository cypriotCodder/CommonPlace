import AppKit
import Darwin
import Foundation
import QuartzCore
import WebKit

private enum StartupError: LocalizedError {
  case missingConfig(String)
  case missingBuild(String)
  case migrationFailed(Int32, String)
  case serverExited(Int32, String)
  case serverTimeout(String)

  var errorDescription: String? {
    switch self {
    case .missingConfig(let key):
      return "Missing \(key) in Info.plist. Re-run `npm run mac:install` from the CommonPlace repository."
    case .missingBuild(let dir):
      return "No production build found in \(dir)/.next. Run `npm run build` (or `npm run mac:install`) first."
    case .migrationFailed(let code, let logPath):
      return "Database migration exited with status \(code). Inspect \(logPath) for details."
    case .serverExited(let code, let logPath):
      return "Local Commonplace server exited unexpectedly (status \(code)). Inspect \(logPath) for details."
    case .serverTimeout(let logPath):
      return "Timed out waiting for the local Commonplace server to start. Inspect \(logPath) for details."
    }
  }
}

private func findFreeLoopbackPort(preferred: UInt16 = 3000) -> UInt16 {
  func tryBind(_ port: UInt16) -> UInt16? {
    let sock = Darwin.socket(AF_INET, SOCK_STREAM, 0)
    guard sock >= 0 else { return nil }
    defer { Darwin.close(sock) }

    var reuse: Int32 = 1
    setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))

    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))

    let bindResult = withUnsafePointer(to: &addr) { ptr in
      ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
        Darwin.bind(sock, sockPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    guard bindResult == 0 else { return nil }

    var boundAddr = sockaddr_in()
    var len = socklen_t(MemoryLayout<sockaddr_in>.size)
    let nameResult = withUnsafeMutablePointer(to: &boundAddr) { ptr in
      ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
        Darwin.getsockname(sock, sockPtr, &len)
      }
    }
    guard nameResult == 0 else { return nil }
    return UInt16(bigEndian: boundAddr.sin_port)
  }

  if let p = tryBind(preferred) { return p }
  if let p = tryBind(0) { return p }
  return 3137
}

private func isCommonplaceResponding(on port: UInt16, timeout: TimeInterval = 0.6) -> Bool {
  guard let url = URL(string: "http://127.0.0.1:\(port)/api/study") else { return false }
  let semaphore = DispatchSemaphore(value: 0)
  var ready = false

  let config = URLSessionConfiguration.ephemeral
  config.timeoutIntervalForRequest = timeout
  config.timeoutIntervalForResource = timeout
  let session = URLSession(configuration: config)

  let task = session.dataTask(with: url) { data, response, _ in
    defer { semaphore.signal() }
    guard let http = response as? HTTPURLResponse, http.statusCode == 200, let data else { return }
    if let text = String(data: data, encoding: .utf8), text.contains("\"cards\"") {
      ready = true
    }
  }
  task.resume()
  _ = semaphore.wait(timeout: .now() + timeout + 0.15)
  session.invalidateAndCancel()
  return ready
}

private final class ServerManager: @unchecked Sendable {
  let projectDir: String
  let nodePath: String
  let logPath: String
  private let lock = NSLock()
  private var process: Process?
  private var logHandle: FileHandle?
  private var _ownsServer = false
  private var _baseURL: URL?

  var baseURL: URL? {
    lock.lock()
    defer { lock.unlock() }
    return _baseURL
  }

  init(projectDir: String, nodePath: String) {
    self.projectDir = projectDir
    self.nodePath = nodePath
    self.logPath = URL(fileURLWithPath: projectDir)
      .appendingPathComponent("data/desktop-server.log").path
  }

  private func buildEnvironment() -> [String: String] {
    var env = ProcessInfo.processInfo.environment
    let nodeDir = URL(fileURLWithPath: nodePath).deletingLastPathComponent().path
    let existingPath = env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"
    env["PATH"] = "\(nodeDir):/opt/homebrew/bin:/usr/local/bin:\(existingPath)"
    env["NEXT_TELEMETRY_DISABLED"] = "1"
    env["NODE_ENV"] = "production"
    return env
  }

  private func openFreshLogFile() -> FileHandle? {
    let logURL = URL(fileURLWithPath: logPath)
    let dirURL = logURL.deletingLastPathComponent()
    try? FileManager.default.createDirectory(at: dirURL, withIntermediateDirectories: true)
    FileManager.default.createFile(atPath: logPath, contents: nil, attributes: [.posixPermissions: 0o600])
    return FileHandle(forWritingAtPath: logPath)
  }

  func start() throws -> URL {
    // Reuse an already-running local Commonplace instance on port 3000 (e.g. `npm run dev`).
    if isCommonplaceResponding(on: 3000, timeout: 0.5) {
      let url = URL(string: "http://127.0.0.1:3000")!
      lock.lock()
      self._baseURL = url
      self._ownsServer = false
      lock.unlock()
      return url
    }

    let buildIdPath = URL(fileURLWithPath: projectDir).appendingPathComponent(".next/BUILD_ID").path
    guard FileManager.default.fileExists(atPath: buildIdPath) else {
      throw StartupError.missingBuild(projectDir)
    }

    let handle = openFreshLogFile()
    lock.lock()
    self.logHandle = handle
    lock.unlock()
    let env = buildEnvironment()

    // 1. Ensure SQLite database exists and pending migrations are applied.
    let migrate = Process()
    migrate.executableURL = URL(fileURLWithPath: nodePath)
    migrate.arguments = [URL(fileURLWithPath: projectDir).appendingPathComponent("scripts/prepare-db.cjs").path]
    migrate.currentDirectoryURL = URL(fileURLWithPath: projectDir)
    migrate.environment = env
    migrate.standardOutput = handle
    migrate.standardError = handle
    try migrate.run()
    migrate.waitUntilExit()
    if migrate.terminationStatus != 0 {
      throw StartupError.migrationFailed(migrate.terminationStatus, logPath)
    }

    // 2. Start Next.js production server bound strictly to 127.0.0.1.
    let port = findFreeLoopbackPort(preferred: 3000)
    let nextBin = URL(fileURLWithPath: projectDir)
      .appendingPathComponent("node_modules/next/dist/bin/next").path

    let server = Process()
    server.executableURL = URL(fileURLWithPath: nodePath)
    server.arguments = [nextBin, "start", "--hostname", "127.0.0.1", "--port", String(port)]
    server.currentDirectoryURL = URL(fileURLWithPath: projectDir)
    server.environment = env
    server.standardOutput = handle
    server.standardError = handle
    try server.run()

    lock.lock()
    self.process = server
    self._ownsServer = true
    lock.unlock()

    // 3. Poll until Commonplace responds on loopback.
    let deadline = Date().addingTimeInterval(25)
    while Date() < deadline {
      if !server.isRunning {
        throw StartupError.serverExited(server.terminationStatus, logPath)
      }
      if isCommonplaceResponding(on: port, timeout: 0.4) {
        let url = URL(string: "http://127.0.0.1:\(port)")!
        lock.lock()
        self._baseURL = url
        lock.unlock()
        return url
      }
      Thread.sleep(forTimeInterval: 0.15)
    }

    stop()
    throw StartupError.serverTimeout(logPath)
  }

  func stop() {
    lock.lock()
    let owns = _ownsServer
    let proc = process
    let handle = logHandle
    process = nil
    _ownsServer = false
    logHandle = nil
    lock.unlock()

    guard owns, let proc else { return }
    if proc.isRunning {
      proc.terminate()
      let deadline = Date().addingTimeInterval(2.0)
      while proc.isRunning && Date() < deadline {
        Thread.sleep(forTimeInterval: 0.05)
      }
      if proc.isRunning {
        kill(proc.processIdentifier, SIGKILL)
      }
    }
    try? handle?.close()
  }
}

@MainActor
final class CommonplaceDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
  private var window: NSWindow!
  private var webView: WKWebView!
  private var splashWebView: WKWebView?
  private var splashStartedAt = Date()
  private var splashDismissed = false
  private var mainPageLoaded = false
  private var serverManager: ServerManager?
  private var currentZoom: CGFloat = 1.0

  func applicationDidFinishLaunching(_ notification: Notification) {
    setupMenus()
    setupWindow()
    showAnimatedSplash()

    let info = Bundle.main.infoDictionary ?? [:]
    guard let projectDir = info["CommonplaceProjectDir"] as? String, !projectDir.isEmpty else {
      showError(StartupError.missingConfig("CommonplaceProjectDir"))
      return
    }
    guard let nodePath = info["CommonplaceNodePath"] as? String, !nodePath.isEmpty else {
      showError(StartupError.missingConfig("CommonplaceNodePath"))
      return
    }

    let manager = ServerManager(projectDir: projectDir, nodePath: nodePath)
    self.serverManager = manager

    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      do {
        let url = try manager.start()
        DispatchQueue.main.async {
          self?.webView.load(URLRequest(url: url))
        }
      } catch {
        DispatchQueue.main.async {
          self?.showError(error)
        }
      }
    }
  }

  func applicationWillTerminate(_ notification: Notification) {
    serverManager?.stop()
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    return true
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    if !flag {
      window.makeKeyAndOrderFront(nil)
    }
    return true
  }

  private func setupWindow() {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default()
    config.preferences.isElementFullscreenEnabled = true

    let rect = NSRect(x: 0, y: 0, width: 1320, height: 860)
    let container = NSView(frame: rect)
    container.wantsLayer = true

    let canvasColor = NSColor(name: nil) { appearance in
      appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        ? NSColor(srgbRed: 0.082, green: 0.082, blue: 0.086, alpha: 1.0)
        : NSColor(srgbRed: 0.965, green: 0.961, blue: 0.945, alpha: 1.0)
    }

    webView = WKWebView(frame: container.bounds, configuration: config)
    webView.autoresizingMask = [.width, .height]
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.allowsBackForwardNavigationGestures = true
    webView.underPageBackgroundColor = canvasColor
    container.addSubview(webView)

    let splashConfig = WKWebViewConfiguration()
    let splash = WKWebView(frame: container.bounds, configuration: splashConfig)
    splash.autoresizingMask = [.width, .height]
    splash.wantsLayer = true
    splash.underPageBackgroundColor = canvasColor
    container.addSubview(splash, positioned: .above, relativeTo: webView)
    self.splashWebView = splash

    window = NSWindow(
      contentRect: rect,
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    window.title = "Commonplace"
    window.minSize = NSSize(width: 420, height: 560)
    window.center()
    window.setFrameAutosaveName("CommonplaceMainWindow")
    window.delegate = self
    window.contentView = container
    window.backgroundColor = canvasColor
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  private func setupMenus() {
    let mainMenu = NSMenu()

    // App Menu
    let appMenuItem = NSMenuItem()
    let appMenu = NSMenu(title: "Commonplace")
    appMenu.addItem(withTitle: "About Commonplace", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())
    let openBrowser = NSMenuItem(title: "Open in Default Browser", action: #selector(openInBrowser), keyEquivalent: "O")
    openBrowser.keyEquivalentModifierMask = [.command, .shift]
    openBrowser.target = self
    appMenu.addItem(openBrowser)
    let openLog = NSMenuItem(title: "Open Server Log", action: #selector(openServerLog), keyEquivalent: "")
    openLog.target = self
    appMenu.addItem(openLog)
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "Hide Commonplace", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
    hideOthers.keyEquivalentModifierMask = [.command, .option]
    appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "Quit Commonplace", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    appMenuItem.submenu = appMenu
    mainMenu.addItem(appMenuItem)

    // Edit Menu (enables standard Cmd+C/V/X/A/Z inside WKWebView inputs and notes)
    let editMenuItem = NSMenuItem()
    let editMenu = NSMenu(title: "Edit")
    editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
    let redo = editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
    redo.keyEquivalentModifierMask = [.command, .shift]
    editMenu.addItem(.separator())
    editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    editMenuItem.submenu = editMenu
    mainMenu.addItem(editMenuItem)

    // View Menu
    let viewMenuItem = NSMenuItem()
    let viewMenu = NSMenu(title: "View")
    let reload = NSMenuItem(title: "Reload", action: #selector(reloadPage), keyEquivalent: "r")
    reload.target = self
    viewMenu.addItem(reload)
    let back = NSMenuItem(title: "Back", action: #selector(goBack), keyEquivalent: "[")
    back.target = self
    viewMenu.addItem(back)
    let forward = NSMenuItem(title: "Forward", action: #selector(goForward), keyEquivalent: "]")
    forward.target = self
    viewMenu.addItem(forward)
    viewMenu.addItem(.separator())
    let zoomActual = NSMenuItem(title: "Actual Size", action: #selector(resetZoom), keyEquivalent: "0")
    zoomActual.target = self
    viewMenu.addItem(zoomActual)
    let zoomIn = NSMenuItem(title: "Zoom In", action: #selector(zoomInPage), keyEquivalent: "+")
    zoomIn.target = self
    viewMenu.addItem(zoomIn)
    let zoomOut = NSMenuItem(title: "Zoom Out", action: #selector(zoomOutPage), keyEquivalent: "-")
    zoomOut.target = self
    viewMenu.addItem(zoomOut)
    viewMenu.addItem(.separator())
    let fullScreen = NSMenuItem(title: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
    fullScreen.keyEquivalentModifierMask = [.command, .control]
    viewMenu.addItem(fullScreen)
    viewMenuItem.submenu = viewMenu
    mainMenu.addItem(viewMenuItem)

    // Window Menu
    let windowMenuItem = NSMenuItem()
    let windowMenu = NSMenu(title: "Window")
    windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
    windowMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    windowMenuItem.submenu = windowMenu
    mainMenu.addItem(windowMenuItem)

    NSApp.mainMenu = mainMenu
    NSApp.windowsMenu = windowMenu
  }

  private func showAnimatedSplash() {
    splashStartedAt = Date()
    splashDismissed = false
    mainPageLoaded = false
    let html = """
    <!doctype html>
    <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="color-scheme" content="light dark" />
      <style>
        :root {
          color-scheme: light dark;
          --bg: #f6f5f1;
          --bg-glow: rgba(186, 114, 24, 0.08);
          --ink: #1c1917;
          --muted: #5c554c;
          --accent: #9a5209;
          --cover-top: #eee2ce;
          --cover-bot: #dfd0b6;
          --cover-border: #c9b597;
          --spine: #cfb999;
          --pages: #fcf9f2;
          --pages-edge: #d8c9b0;
          --sprig: #7c5425;
          --ribbon-top: #f2a11d;
          --ribbon-bot: #d47b08;
          --track: rgba(28, 25, 23, 0.10);
          --shadow: rgba(34, 26, 18, 0.18);
        }
        @media (prefers-color-scheme: dark) {
          :root {
            --bg: #151516;
            --bg-glow: rgba(232, 163, 58, 0.08);
            --ink: #efede8;
            --muted: #a39f96;
            --accent: #e8a33a;
            --cover-top: #322d26;
            --cover-bot: #25211c;
            --cover-border: #484036;
            --spine: #3d362d;
            --pages: #201e1b;
            --pages-edge: #4e463c;
            --sprig: #cfa76e;
            --ribbon-top: #f0a42a;
            --ribbon-bot: #c97810;
            --track: rgba(232, 230, 224, 0.12);
            --shadow: rgba(0, 0, 0, 0.52);
          }
        }
        * { box-sizing: border-box; }
        html, body {
          margin: 0;
          width: 100%;
          height: 100%;
          overflow: hidden;
          background: radial-gradient(circle at 50% 42%, var(--bg-glow), transparent 58%), var(--bg);
          color: var(--ink);
          font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
          -webkit-font-smoothing: antialiased;
          user-select: none;
        }
        .stage {
          width: 100%;
          height: 100%;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 24px;
          padding: 32px;
          transition: opacity 320ms cubic-bezier(0.22, 1, 0.36, 1), transform 320ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        html.exiting .stage {
          opacity: 0;
        }
        @media (prefers-reduced-motion: no-preference) {
          html.exiting .stage {
            transform: scale(1.03);
          }
        }

        /* 3D Linen Commonplace Book Emblem */
        .book-wrap {
          position: relative;
          width: 120px;
          height: 120px;
          display: grid;
          place-items: center;
          perspective: 720px;
        }
        .book-shadow {
          position: absolute;
          bottom: 4px;
          width: 86px;
          height: 16px;
          border-radius: 50%;
          background: var(--shadow);
          filter: blur(11px);
          transform: scale(1);
        }
        .book {
          position: relative;
          width: 96px;
          height: 98px;
          transform-style: preserve-3d;
        }
        .book-base {
          position: absolute;
          inset: 0;
          border-radius: 18px 20px 20px 18px;
          background: linear-gradient(180deg, var(--spine), var(--cover-border));
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.25);
        }
        .book-pages {
          position: absolute;
          left: 10px;
          right: 4px;
          bottom: 4px;
          height: 22px;
          border-radius: 10px 4px 14px 12px;
          background: repeating-linear-gradient(
            180deg,
            var(--pages) 0px,
            var(--pages) 2.5px,
            var(--pages-edge) 2.5px,
            var(--pages-edge) 3.5px
          );
          box-shadow: inset 3px 0 6px rgba(0, 0, 0, 0.14);
        }
        .page-leaf {
          position: absolute;
          left: 14px;
          top: 6px;
          width: 76px;
          height: 76px;
          border-radius: 4px 15px 15px 4px;
          background: linear-gradient(90deg, var(--pages-edge) 0%, var(--pages) 18%, var(--pages) 100%);
          transform-origin: left center;
          opacity: 0;
          pointer-events: none;
        }
        .book-cover {
          position: absolute;
          left: 0;
          right: 0;
          top: 0;
          bottom: 18px;
          border-radius: 18px 20px 18px 14px;
          background:
            repeating-linear-gradient(0deg, rgba(120, 96, 68, 0.045) 0 1px, transparent 1px 3px),
            repeating-linear-gradient(90deg, rgba(120, 96, 68, 0.045) 0 1px, transparent 1px 3px),
            linear-gradient(155deg, var(--cover-top), var(--cover-bot));
          border: 1px solid var(--cover-border);
          box-shadow:
            inset 0 1px 1px rgba(255, 255, 255, 0.35),
            0 6px 14px rgba(0, 0, 0, 0.14);
          transform-origin: left center;
          overflow: visible;
        }
        .book-crease {
          position: absolute;
          left: 15px;
          top: 1px;
          bottom: 1px;
          width: 2px;
          background: linear-gradient(90deg, rgba(0, 0, 0, 0.12), rgba(255, 255, 255, 0.28));
          opacity: 0.7;
        }
        .sprig {
          position: absolute;
          left: 26px;
          top: 16px;
          width: 44px;
          height: 44px;
          color: var(--sprig);
        }
        .sprig-stem {
          fill: none;
          stroke: currentColor;
          stroke-width: 2.4;
          stroke-linecap: round;
        }
        .sprig-leaf {
          fill: currentColor;
          transform-origin: center;
        }
        .ribbon {
          position: absolute;
          right: 14px;
          top: -2px;
          width: 14px;
          height: 100px;
          filter: drop-shadow(0 3px 4px rgba(0, 0, 0, 0.22));
        }

        /* Editorial Wordmark & Hairline Progress */
        .wordmark-block {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 8px;
          text-align: center;
        }
        .wordmark {
          margin: 0;
          font-family: "New York", "Iowan Old Style", Charter, Georgia, serif;
          font-size: 30px;
          font-weight: 600;
          letter-spacing: -0.025em;
          line-height: 1.15;
          color: var(--ink);
        }
        .tagline {
          margin: 0;
          font-size: 13px;
          letter-spacing: 0.04em;
          color: var(--muted);
        }
        .progress-track {
          margin-top: 8px;
          width: 148px;
          height: 2px;
          border-radius: 999px;
          background: var(--track);
          overflow: hidden;
          position: relative;
        }
        .progress-bar {
          position: absolute;
          inset: 0;
          width: 46%;
          border-radius: 999px;
          background: var(--accent);
          transform: translateX(60%);
        }

        /* Motion Choreography (strictly opt-in via prefers-reduced-motion: no-preference) */
        @media (prefers-reduced-motion: no-preference) {
          .book {
            animation: bookRise 680ms cubic-bezier(0.22, 1, 0.36, 1) both;
          }
          .book-shadow {
            animation: shadowSettle 680ms cubic-bezier(0.22, 1, 0.36, 1) both;
          }
          .book-cover {
            animation: coverBreathe 900ms cubic-bezier(0.22, 1, 0.36, 1) 180ms both;
          }
          .page-leaf {
            animation: pageFlutter 820ms cubic-bezier(0.32, 0.08, 0.24, 1) 240ms both;
          }
          .sprig-stem {
            stroke-dasharray: 48;
            stroke-dashoffset: 48;
            animation: stemDraw 520ms cubic-bezier(0.22, 1, 0.36, 1) 300ms forwards;
          }
          .sprig-leaf.l1 {
            opacity: 0;
            transform: scale(0.5);
            animation: leafBloom 380ms cubic-bezier(0.22, 1, 0.36, 1) 430ms forwards;
          }
          .sprig-leaf.l2 {
            opacity: 0;
            transform: scale(0.5);
            animation: leafBloom 380ms cubic-bezier(0.22, 1, 0.36, 1) 510ms forwards;
          }
          .sprig-leaf.l3 {
            opacity: 0;
            transform: scale(0.5);
            animation: leafBloom 380ms cubic-bezier(0.22, 1, 0.36, 1) 590ms forwards;
          }
          .ribbon {
            animation: ribbonDrop 620ms cubic-bezier(0.22, 1, 0.36, 1) 260ms both;
          }
          .wordmark {
            animation: wordmarkReveal 620ms cubic-bezier(0.22, 1, 0.36, 1) 360ms both;
          }
          .tagline {
            animation: taglineFade 540ms ease-out 520ms both;
          }
          .progress-track {
            animation: taglineFade 420ms ease-out 620ms both;
          }
          .progress-bar {
            animation: progressGlide 1.45s cubic-bezier(0.4, 0, 0.2, 1) 660ms infinite;
          }
        }

        @keyframes bookRise {
          0% { opacity: 0; transform: translateY(18px) scale(0.92) rotateX(10deg); }
          100% { opacity: 1; transform: translateY(0) scale(1) rotateX(0deg); }
        }
        @keyframes shadowSettle {
          0% { opacity: 0; transform: scale(0.65); }
          100% { opacity: 1; transform: scale(1); }
        }
        @keyframes coverBreathe {
          0% { transform: rotateY(0deg); }
          42% { transform: rotateY(-18deg); }
          100% { transform: rotateY(0deg); }
        }
        @keyframes pageFlutter {
          0% { opacity: 0; transform: rotateY(0deg); }
          20% { opacity: 0.95; transform: rotateY(-8deg); }
          65% { opacity: 0.9; transform: rotateY(-28deg); }
          100% { opacity: 0; transform: rotateY(0deg); }
        }
        @keyframes stemDraw {
          to { stroke-dashoffset: 0; }
        }
        @keyframes leafBloom {
          0% { opacity: 0; transform: scale(0.5); }
          100% { opacity: 1; transform: scale(1); }
        }
        @keyframes ribbonDrop {
          0% { opacity: 0; transform: translateY(-20px) scaleY(0.72); }
          100% { opacity: 1; transform: translateY(0) scaleY(1); }
        }
        @keyframes wordmarkReveal {
          0% { opacity: 0; transform: translateY(10px); clip-path: inset(0 0 100% 0); }
          100% { opacity: 1; transform: translateY(0); clip-path: inset(0 0 0 0); }
        }
        @keyframes taglineFade {
          0% { opacity: 0; transform: translateY(4px); }
          100% { opacity: 1; transform: translateY(0); }
        }
        @keyframes progressGlide {
          0% { transform: translateX(-110%); }
          100% { transform: translateX(230%); }
        }
      </style>
    </head>
    <body>
      <main class="stage" role="status" aria-live="polite" aria-label="Opening Commonplace">
        <div class="book-wrap" aria-hidden="true">
          <div class="book-shadow"></div>
          <div class="book">
            <div class="book-base"></div>
            <div class="book-pages"></div>
            <div class="page-leaf"></div>
            <div class="book-cover">
              <div class="book-crease"></div>
              <svg class="sprig" viewBox="0 0 48 48">
                <path class="sprig-stem" d="M15 38 C18 30, 23 22, 32 12" />
                <path class="sprig-leaf l1" d="M17 28 C10 24, 9 15, 13 11 C18 14, 20 21, 17 28 Z" />
                <path class="sprig-leaf l2" d="M23 21 C23 13, 28 7, 36 6 C35 14, 30 20, 23 21 Z" />
                <path class="sprig-leaf l3" d="M21 29 C26 24, 33 23, 38 25 C34 31, 27 33, 21 29 Z" />
              </svg>
              <svg class="ribbon" viewBox="0 0 16 108" preserveAspectRatio="none">
                <defs>
                  <linearGradient id="rib" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stop-color="#d47b08" />
                    <stop offset="45%" stop-color="#f6ae2d" />
                    <stop offset="100%" stop-color="#d47b08" />
                  </linearGradient>
                </defs>
                <path d="M1 2 C1 0.8 2 0 3.2 0 H12.8 C14 0 15 0.8 15 2 V106 L8 97.5 L1 106 Z" fill="url(#rib)" />
              </svg>
            </div>
          </div>
        </div>

        <div class="wordmark-block">
          <h1 class="wordmark">Commonplace</h1>
          <p class="tagline">Reading &middot; Practice &middot; Recall</p>
          <div class="progress-track" aria-hidden="true">
            <div class="progress-bar"></div>
          </div>
        </div>
      </main>
    </body>
    </html>
    """
    splashWebView?.loadHTMLString(html, baseURL: nil)
  }

  private func dismissSplashIfReady() {
    guard mainPageLoaded, !splashDismissed, splashWebView != nil else { return }
    let reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let minDuration: TimeInterval = reduceMotion ? 0.15 : 1.15
    let elapsed = Date().timeIntervalSince(splashStartedAt)
    let delay = max(0, minDuration - elapsed)

    splashDismissed = true
    DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
      guard let self, let activeSplash = self.splashWebView else { return }
      activeSplash.evaluateJavaScript("document.documentElement.classList.add('exiting')", completionHandler: nil)
      let fadeDuration: TimeInterval = reduceMotion ? 0.14 : 0.34
      NSAnimationContext.runAnimationGroup({ context in
        context.duration = fadeDuration
        context.timingFunction = CAMediaTimingFunction(name: .easeOut)
        activeSplash.animator().alphaValue = 0
      }, completionHandler: {
        DispatchQueue.main.async {
          activeSplash.removeFromSuperview()
          if self.splashWebView === activeSplash {
            self.splashWebView = nil
          }
        }
      })
    }
  }

  private func showError(_ error: Error) {
    let escapedDetail = error.localizedDescription
      .replacingOccurrences(of: "&", with: "&amp;")
      .replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;")
    let html = """
    <!doctype html>
    <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="color-scheme" content="light dark" />
      <style>
        :root { color-scheme: light dark; }
        body {
          margin: 0; min-height: 100vh; display: grid; place-items: center;
          font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
          background: #f5f5f2; color: #1d211f; padding: 24px;
        }
        @media (prefers-color-scheme: dark) {
          body { background: #161718; color: #e8e6e0; }
          .card { background: #202224; border-color: #33373b; }
          p { color: #9e9d96; }
        }
        .card {
          max-width: 440px; width: 100%; background: #fcfcfa;
          border: 1px solid #dcdcd4; border-radius: 16px; padding: 28px 30px;
          box-shadow: 0 6px 20px rgba(24, 28, 26, 0.08);
        }
        .badge {
          display: inline-block; width: 10px; height: 10px; border-radius: 50%;
          background: #9e6526; margin-right: 10px; vertical-align: middle;
        }
        h1 {
          font-family: "New York", "Iowan Old Style", Georgia, serif;
          font-size: 22px; font-weight: 600; margin: 0 0 8px;
        }
        p { margin: 0; font-size: 14px; line-height: 1.6; color: #58605b; overflow-wrap: anywhere; }
      </style>
    </head>
    <body>
      <main class="card" role="alert">
        <h1><span class="badge"></span>Could not start Commonplace</h1>
        <p>\(escapedDetail)</p>
      </main>
    </body>
    </html>
    """
    if let splash = splashWebView {
      splash.loadHTMLString(html, baseURL: nil)
    } else {
      webView.loadHTMLString(html, baseURL: nil)
    }
  }

  @objc private func reloadPage() {
    if let url = webView.url, url.scheme == "http" {
      webView.reload()
    } else if let baseURL = serverManager?.baseURL {
      webView.load(URLRequest(url: baseURL))
    }
  }

  @objc private func goBack() {
    if webView.canGoBack { webView.goBack() }
  }

  @objc private func goForward() {
    if webView.canGoForward { webView.goForward() }
  }

  @objc private func resetZoom() {
    currentZoom = 1.0
    webView.pageZoom = currentZoom
  }

  @objc private func zoomInPage() {
    currentZoom = min(1.8, currentZoom + 0.1)
    webView.pageZoom = currentZoom
  }

  @objc private func zoomOutPage() {
    currentZoom = max(0.75, currentZoom - 0.1)
    webView.pageZoom = currentZoom
  }

  @objc private func openInBrowser() {
    let target = (webView.url?.scheme == "http" ? webView.url : nil) ?? serverManager?.baseURL
    if let target {
      NSWorkspace.shared.open(target)
    }
  }

  @objc private func openServerLog() {
    guard let logPath = serverManager?.logPath else { return }
    let url = URL(fileURLWithPath: logPath)
    if FileManager.default.fileExists(atPath: logPath) {
      NSWorkspace.shared.open(url)
    } else {
      NSWorkspace.shared.open(url.deletingLastPathComponent())
    }
  }

  // MARK: - WKNavigationDelegate

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard webView === self.webView else { return }
    if let title = webView.title, !title.isEmpty {
      window.title = title
    }
    mainPageLoaded = true
    dismissSplashIfReady()
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url else {
      decisionHandler(.allow)
      return
    }
    if url.scheme == "http" || url.scheme == "https" {
      let host = url.host ?? ""
      if host != "127.0.0.1" && host != "localhost" && host != "::1" {
        NSWorkspace.shared.open(url)
        decisionHandler(.cancel)
        return
      }
    }
    decisionHandler(.allow)
  }

  // MARK: - WKUIDelegate (Native PDF/EPUB File Picker + Alerts)

  func webView(
    _ webView: WKWebView,
    runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping @MainActor ([URL]?) -> Void
  ) {
    let panel = NSOpenPanel()
    panel.canChooseFiles = true
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.beginSheetModal(for: window) { response in
      completionHandler(response == .OK ? panel.urls : nil)
    }
  }

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = navigationAction.request.url {
      if url.host == "127.0.0.1" || url.host == "localhost" {
        webView.load(navigationAction.request)
      } else {
        NSWorkspace.shared.open(url)
      }
    }
    return nil
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping @MainActor () -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = "Commonplace"
    alert.informativeText = message
    alert.addButton(withTitle: "OK")
    alert.beginSheetModal(for: window) { _ in completionHandler() }
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping @MainActor (Bool) -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = "Commonplace"
    alert.informativeText = message
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Cancel")
    alert.beginSheetModal(for: window) { response in
      completionHandler(response == .alertFirstButtonReturn)
    }
  }
}

MainActor.assumeIsolated {
  let app = NSApplication.shared
  let delegate = CommonplaceDelegate()
  app.setActivationPolicy(.regular)
  app.delegate = delegate
  app.run()
}
