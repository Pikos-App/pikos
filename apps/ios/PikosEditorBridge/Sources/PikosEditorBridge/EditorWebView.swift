// UIKit-only, and gated so it says so: `UIViewRepresentable`, `UIScrollView` and `UIColor` exist only
// where UIKit does, and without the guard `swift test` could not build this package for the host.
#if canImport(UIKit)

import Accessibility
import SwiftUI
import WebKit
import os

private let log = Logger(subsystem: "app.pikos", category: "editor")

/// The editor, as a SwiftUI view: a WKWebView hosting the shared Tiptap editor, the one
/// non-native surface in an otherwise native app.
public struct EditorWebView: UIViewRepresentable {
    /// Document to show. Changing the page id loads it; changing the JSON alone
    /// does not, since the editor is the authority on its own content once
    /// loaded and re-pushing it would fight the user's cursor. A newer body goes
    /// in through `EditorController.reload`, which the editor can refuse.
    public let pageId: String
    public let documentJSON: String

    public let assetRoot: URL

    /// Handle for sending commands in. Optional because a read-only editor needs none.
    public var controller: EditorController?
    public var colorScheme: ColorScheme = .light
    public var accentColor: String = "#d1603d"

    /// The body text's size in points. Headings, lists and checkboxes follow it.
    public var bodyTextSize: CGFloat = 16

    /// Whether the surface takes input. False for a page written by a newer schema than this build
    /// can save: a surface that accepts keystrokes and drops them reads as the app losing work.
    public var isEditable: Bool = true

    /// Fired when the document changes, already debounced in the webview.
    public var onDocumentChanged: (_ pageId: String, _ json: String, _ plainText: String) -> Void

    /// Fired when the selection moves; drives a native formatting toolbar.
    public var onSelectionChanged: (EditorBridge.IncomingSelectionChangedPayload) -> Void

    /// Fired when the document takes or loses the caret.
    public var onFocusChanged: (_ focused: Bool) -> Void

    /// Fired with the open page's word count when it loads and as it is typed in.
    public var onWordCount: (_ words: Int) -> Void

    /// Fired when a link is tapped. The webview does not navigate; the host decides.
    public var onLinkTapped: (URL) -> Void

    public var onImageRequested: () -> Void

    /// Fired when a photo is pasted or dropped into the page, for the host to store and answer with
    /// `EditorController.photoStored`. Until then it lives only in the webview.
    public var onPhotoAdded: (_ url: String, _ data: Data) -> Void

    /// Fired once the page's words are in the editor, and again after a restart.
    public var onReady: () -> Void

    /// How long the keystrokes since the last report took to reach the screen, in milliseconds.
    public var onInputTiming: (_ count: Int, _ medianMs: Double, _ worstMs: Double) -> Void

    /// Fired once for every `EditorController.reload` delivered, in order: whether the editor
    /// showed that body.
    public var onReloadAnswered: (_ pageId: String, _ applied: Bool) -> Void

    /// Fired with what `EditorController.find` marked, and as stepping or an edit changes it.
    public var onFindResult: (EditorBridge.IncomingFindResultPayload) -> Void

    /// Fired as a link to another page is typed, and with nil once it ends.
    public var onPageLinkTyped: (EditorBridge.IncomingPageLinkTypedPayload?) -> Void

    /// Called when a new editor is ready in place of one iOS ended, for the body it should load.
    /// `documentJSON` can be older than what was on screen.
    public var onRestarted: () -> String

    public init(
        pageId: String,
        documentJSON: String,
        assetRoot: URL,
        controller: EditorController? = nil,
        colorScheme: ColorScheme = .light,
        accentColor: String = "#d1603d",
        bodyTextSize: CGFloat = 16,
        isEditable: Bool = true,
        onRestarted: @escaping () -> String,
        onDocumentChanged: @escaping (String, String, String) -> Void,
        onSelectionChanged: @escaping (EditorBridge.IncomingSelectionChangedPayload) -> Void = { _ in },
        onFocusChanged: @escaping (Bool) -> Void = { _ in },
        onWordCount: @escaping (Int) -> Void = { _ in },
        onLinkTapped: @escaping (URL) -> Void = { _ in },
        onImageRequested: @escaping () -> Void = {},
        onPhotoAdded: @escaping (String, Data) -> Void,
        onReady: @escaping () -> Void = {},
        onInputTiming: @escaping (Int, Double, Double) -> Void = { _, _, _ in },
        onReloadAnswered: @escaping (String, Bool) -> Void = { _, _ in },
        onFindResult: @escaping (EditorBridge.IncomingFindResultPayload) -> Void = { _ in },
        onPageLinkTyped: @escaping (EditorBridge.IncomingPageLinkTypedPayload?) -> Void
    ) {
        self.pageId = pageId
        self.documentJSON = documentJSON
        self.assetRoot = assetRoot
        self.controller = controller
        self.colorScheme = colorScheme
        self.accentColor = accentColor
        self.bodyTextSize = bodyTextSize
        self.isEditable = isEditable
        self.onDocumentChanged = onDocumentChanged
        self.onSelectionChanged = onSelectionChanged
        self.onFocusChanged = onFocusChanged
        self.onWordCount = onWordCount
        self.onLinkTapped = onLinkTapped
        self.onImageRequested = onImageRequested
        self.onPhotoAdded = onPhotoAdded
        self.onReady = onReady
        self.onInputTiming = onInputTiming
        self.onReloadAnswered = onReloadAnswered
        self.onFindResult = onFindResult
        self.onPageLinkTyped = onPageLinkTyped
        self.onRestarted = onRestarted
    }

    public func makeCoordinator() -> Coordinator {
        let coordinator = ReadyEditor.shared.take(assetRoot: assetRoot) ?? Coordinator(assetRoot: assetRoot)
        coordinator.parent = self
        coordinator.controller = controller
        return coordinator
    }

    public func makeUIView(context: Context) -> WKWebView {
        context.coordinator.open()
    }

    static func makeSurface(for coordinator: Coordinator) -> EditorSurface {
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(
            EditorAssetSchemeHandler(
                assetRoot: coordinator.assetRoot, editorBundle: bundleURL(),
                maxPhotoWidth: UIDevice.current.userInterfaceIdiom == .pad
                    ? PagePhoto.padWidth : PagePhoto.phoneWidth),
            forURLScheme: EditorAssetSchemeHandler.scheme
        )
        configuration.userContentController.add(coordinator, name: messageHandlerName)

        configuration.allowsInlineMediaPlayback = true

        // Near the size it will have, or a page loaded before the first layout is laid out in no width.
        let webView = EditorSurface(frame: UIScreen.main.bounds, configuration: configuration)
        webView.navigationDelegate = coordinator
        webView.isOpaque = false
        webView.backgroundColor = .clear

        // The editor is a text surface, not a web page. Bounce and zoom read as bugs, and a nested
        // scroll view inside a SwiftUI ScrollView fights itself, so the webview scrolls itself and
        // the host must not wrap it.
        webView.scrollView.bounces = false
        webView.scrollView.alwaysBounceVertical = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.keyboardDismissMode = .interactive

        #if DEBUG
        // Safari's Web Inspector can attach on a debug build, the only practical way to diagnose
        // layout inside the webview on a device. No availability check: the floor is iOS 17.
        webView.isInspectable = true
        #endif

        webView.hidesFormAccessory()
        webView.leavesTheKeyboardToTheHost()

        return webView
    }

    /// Unregister the message handler when the view goes away. `WKUserContentController` holds its
    /// handlers strongly, so without this each pushed editor screen would leak a webview.
    public static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) {
        end(webView)
        coordinator.controller?.detach()
    }

    static func end(_ webView: WKWebView) {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: messageHandlerName)
        webView.navigationDelegate = nil
        webView.stopLoading()
    }

    public func updateUIView(_ webView: WKWebView, context: Context) {
        context.coordinator.parent = self
        guard context.coordinator.isReady else { return }

        if context.coordinator.loadedPageId != pageId {
            context.coordinator.loadedPageId = pageId
            context.coordinator.send(
                .load(.init(doc: documentJSON, pageId: pageId)), on: webView)
        }

        let scheme = colorScheme == .dark ? "dark" : "light"
        if context.coordinator.appliedTheme != scheme {
            context.coordinator.appliedTheme = scheme
            context.coordinator.send(
                .setTheme(.init(accent: accentColor, scheme: scheme)), on: webView)
        }

        if context.coordinator.appliedTextSize != bodyTextSize {
            context.coordinator.appliedTextSize = bodyTextSize
            context.coordinator.send(.setTextSize(.init(bodyPx: bodyTextSize)), on: webView)
        }

        if context.coordinator.appliedEditable != isEditable {
            context.coordinator.appliedEditable = isEditable
            context.coordinator.send(.setEditable(.init(editable: isEditable)), on: webView)
        }
    }

    /// Name the webview posts messages under. Declared once so registration
    /// and teardown cannot drift — a mismatch there would silently leak.
    static let messageHandlerName = "pikos"

    static func bundleURL() -> URL {
        guard let url = Bundle.module.url(forResource: "editor", withExtension: "html") else {
            // A clear failure beats a blank screen: a fresh checkout lacks the bundle until the script runs.
            fatalError(
                "editor.html is missing from the bundle. Run scripts/build-editor-bundle.sh."
            )
        }
        return url
    }

    // MARK: - Coordinator

    public final class Coordinator: NSObject, EditorMessageSink, WKScriptMessageHandler,
        WKNavigationDelegate
    {
        /// Nil while the editor waits in `ReadyEditor` for a page.
        var parent: EditorWebView?
        let assetRoot: URL
        /// The webview this coordinator drives. Weak because the webview owns
        /// its configuration, which owns this through the message handler.
        weak var webView: EditorSurface?
        /// Holds the webview until a page's screen does.
        private var waitingWebView: EditorSurface?
        var isReady = false
        var loadedPageId: String?
        var appliedTheme: String?
        var appliedTextSize: CGFloat?
        /// The editor starts editable, so `nil` here and `true` in the view
        /// agree without a message; only a locked page costs one.
        var appliedEditable: Bool?
        private var caret = 0
        private var hasFocus = false {
            didSet {
                #if DEBUG
                if hasFocus, let delay = Self.caretReportDelay {
                    DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                        self?.webView?.documentHasCaret = self?.hasFocus ?? false
                    }
                    return
                }
                #endif

                webView?.documentHasCaret = hasFocus
            }
        }

        #if DEBUG
        /// How long a UI test holds back word that the document has the caret, so that WebKit asks for
        /// the keyboard first.
        private static let caretReportDelay = ProcessInfo.processInfo
            .environment["PIKOS_CARET_REPORT_DELAY_MS"]
            .flatMap(Double.init)
            .map { $0 / 1000 }
        #endif

        /// Where the reader was when iOS ended the editor, until the one started in its place is there.
        private var interruptedPlace: EditorBridge.OutgoingRestorePlacePayload?
        private var photoViewer: PhotoViewer?
        /// Held so `dismantleUIView` can detach it — the view itself is a value
        /// type and will not be the same instance by then.
        var controller: EditorController?

        init(assetRoot: URL) {
            self.assetRoot = assetRoot
            super.init()

            if #available(iOS 18.0, *) {
                NotificationCenter.default.addObserver(
                    self, selector: #selector(cursorBlinkSettingChanged),
                    name: AccessibilitySettings.prefersNonBlinkingTextInsertionIndicatorDidChangeNotification,
                    object: nil)
            }
        }

        @objc private func cursorBlinkSettingChanged() {
            Task { @MainActor in
                guard isReady, let webView else { return }
                sendCursorBlinks(on: webView)
            }
        }

        private func sendCursorBlinks(on webView: WKWebView) {
            guard #available(iOS 18.0, *) else { return }
            let blinks = !AccessibilitySettings.prefersNonBlinkingTextInsertionIndicator
            send(.setCursorBlinks(.init(blinks: blinks)), on: webView)
        }

        /// Loads the editor with no page in it.
        func prepare() {
            let webView = EditorWebView.makeSurface(for: self)
            self.webView = webView
            waitingWebView = webView
            loadEditor(in: webView)
        }

        /// The webview for a page's screen, loaded already when this editor was waiting for one.
        func open() -> EditorSurface {
            if waitingWebView == nil { prepare() }
            guard let webView = waitingWebView else { preconditionFailure("prepare makes the webview") }

            waitingWebView = nil
            controller?.attach(self)
            if isReady { showPage(in: webView) }
            return webView
        }

        /// Ends an editor no page took. The webview's configuration holds this object, and this the webview.
        func discard() {
            if let waitingWebView { EditorWebView.end(waitingWebView) }
            waitingWebView = nil
        }

        /// Everything the page is drawn with goes first, so its words never show in the wrong colours, and a
        /// locked page is never editable.
        private func showPage(in webView: WKWebView) {
            guard let parent else { return }

            #if DEBUG
            Self.recordProcess(of: webView)
            #endif
            let scheme = parent.colorScheme == .dark ? "dark" : "light"
            appliedTheme = scheme
            send(.setTheme(.init(accent: parent.accentColor, scheme: scheme)), on: webView)
            appliedTextSize = parent.bodyTextSize
            send(.setTextSize(.init(bodyPx: parent.bodyTextSize)), on: webView)
            sendCursorBlinks(on: webView)
            appliedEditable = parent.isEditable
            if !parent.isEditable {
                send(.setEditable(.init(editable: false)), on: webView)
            }

            let place = interruptedPlace
            interruptedPlace = nil
            let document = place == nil ? parent.documentJSON : parent.onRestarted()
            loadedPageId = parent.pageId
            send(.load(.init(doc: document, pageId: parent.pageId)), on: webView) { [weak self] in
                self?.wordsAreIn()
            }
            if let place { send(.restorePlace(place), on: webView) }
        }

        private func wordsAreIn() {
            parent?.onReady()
            ReadyEditor.shared.prepareSoon(assetRoot: assetRoot)
        }

        private func loadEditor(in webView: WKWebView) {
            // Loaded through the scheme handler rather than loadFileURL so the
            // document and its images share one origin.
            webView.load(URLRequest(url: EditorAssetSchemeHandler.editorURL))
        }

        /// iOS ends a web view's process when memory runs short, on screen or not. Without this method
        /// WebKit reloads the page itself, and the body the page was opened with replaces what was typed.
        public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            guard parent != nil else {
                log.notice("iOS ended the editor kept ready, so the next page loads its own")
                ReadyEditor.shared.drop()
                return
            }

            log.error("iOS ended the editor's process, so the editor is loading again")

            // An editor that ended before it was ready again has no place of its own to report.
            if isReady {
                interruptedPlace = .init(
                    caret: caret, focused: hasFocus, scrollY: webView.scrollView.contentOffset.y)
            }
            isReady = false
            if hasFocus {
                hasFocus = false
                parent?.onFocusChanged(false)
            }
            loadEditor(in: webView)
        }

        /// `EditorMessageSink`. The controller has no webview of its own, so
        /// the one attached in `makeUIView` is the one commands go to.
        func deliver(_ message: EditorBridge.Outgoing) {
            guard let webView else { return }
            send(message, on: webView)
        }

        func deliverAndWait(_ message: EditorBridge.Outgoing) async {
            guard let webView, let script = Self.script(for: message) else { return }
            do {
                // `true` after the call: the async form throws on the undefined `receive` returns.
                _ = try await webView.evaluateJavaScript("\(script); true")
            } catch {
                log.error("the editor failed to run a \(message.messageType, privacy: .public) message: \(String(describing: type(of: error)), privacy: .public)")
            }
        }

        func send(
            _ message: EditorBridge.Outgoing, on webView: WKWebView, whenDone: (@MainActor () -> Void)? = nil
        ) {
            guard let script = Self.script(for: message) else { return }
            webView.evaluateJavaScript(script) { _, _ in whenDone?() }
        }

        private static func script(for message: EditorBridge.Outgoing) -> String? {
            do {
                let json = try message.encoded()
                // Passed as a literal argument rather than interpolated into a
                // statement, so document content containing quotes or newlines
                // cannot break out of the expression.
                return "window.pikosEditor.receive(\(json))"
            } catch {
                log.fault("a bridge message didn't encode, so the editor never got it: \(String(describing: type(of: error)), privacy: .public)")
                assertionFailure("could not encode a bridge message: \(error)")
                return nil
            }
        }

        #if DEBUG
        /// Writes the web process's id where a UI test asked for it, so the test can end that process
        /// as iOS does.
        private static func recordProcess(of webView: WKWebView) {
            let identifier = "_webProcessIdentifier"
            guard let path = ProcessInfo.processInfo.environment["PIKOS_EDITOR_PROCESS_FILE"],
                webView.responds(to: NSSelectorFromString(identifier)),
                let process = webView.value(forKey: identifier) as? Int
            else { return }

            do {
                try String(process).write(toFile: path, atomically: true, encoding: .utf8)
            } catch {
                log.error("the editor's process id wasn't written for the test: \(String(describing: error), privacy: .public)")
            }
        }
        #endif

        public func userContentController(
            _ controller: WKUserContentController,
            didReceive message: WKScriptMessage
        ) {
            guard let body = message.body as? [String: Any],
                let data = try? JSONSerialization.data(withJSONObject: body)
            else {
                log.fault("the editor sent a message that isn't a JSON object, so it was dropped")
                return
            }

            let incoming: EditorBridge.Incoming
            do {
                incoming = try JSONDecoder().decode(EditorBridge.Incoming.self, from: data)
            } catch let failure as EditorBridge.Incoming.DecodingFailure {
                // A version or type mismatch is a build problem. Loud in debug, logged in release:
                // dropping a message the host cannot understand beats acting on a guess.
                log.fault("the editor sent a message this build rejects: \(String(describing: failure), privacy: .public)")
                assertionFailure("editor bridge rejected a message: \(failure)")
                return
            } catch {
                // Private: a decoding error can quote the value it choked on, which may be text.
                log.fault("an editor message didn't decode: \(String(describing: error), privacy: .private)")
                assertionFailure("editor bridge could not decode a message: \(error)")
                return
            }

            switch incoming {
            case .ready(let payload):
                guard payload.protocolVersion == EditorBridge.protocolVersion else {
                    log.fault(
                        "the editor speaks protocol \(payload.protocolVersion), this build \(EditorBridge.protocolVersion), so it never becomes ready"
                    )
                    assertionFailure(
                        "editor speaks protocol \(payload.protocolVersion), host speaks "
                            + "\(EditorBridge.protocolVersion)")
                    return
                }
                isReady = true
                if let webView { showPage(in: webView) }

            case .docChanged(let payload):
                parent?.onDocumentChanged(payload.pageId, payload.doc, payload.plainText)

            case .selectionChanged(let payload):
                caret = payload.caret
                parent?.onSelectionChanged(payload)

            case .focusChanged(let payload):
                hasFocus = payload.focused
                parent?.onFocusChanged(payload.focused)

            case .wordCount(let payload):
                parent?.onWordCount(payload.words)

            case .linkTapped(let payload):
                if let url = URL(string: payload.url) {
                    parent?.onLinkTapped(url)
                }

            case .imageTapped(let payload):
                openPhoto(payload)

            case .photoAdded(let payload):
                parent?.onPhotoAdded(payload.url, Data(base64Encoded: payload.data) ?? Data())

            case .requestImagePicker:
                parent?.onImageRequested()

            case .inputTiming(let payload):
                parent?.onInputTiming(payload.count, payload.medianMs, payload.worstMs)

            case .reloadResult(let payload):
                parent?.onReloadAnswered(payload.pageId, payload.applied)

            case .findResult(let payload):
                parent?.onFindResult(payload)

            case .pageLinkTyped(let payload):
                parent?.onPageLinkTyped(payload.isTyping ? payload : nil)

            case .heightChanged:
                // Ignored: this host lets the webview scroll itself rather than sizing it inline.
                break
            }
        }

        private func openPhoto(_ photo: EditorBridge.IncomingImageTappedPayload) {
            guard photoViewer == nil, let webView, let url = URL(string: photo.url) else { return }
            let assets = EditorAssetSchemeHandler(assetRoot: assetRoot, editorBundle: EditorWebView.bundleURL())
            guard let file = assets.resolve(url) else {
                // A photo linked from the web has no file here, so it opens where it lives.
                parent?.onLinkTapped(url)
                return
            }

            let title = photo.label.isEmpty ? String(localized: "Photo") : photo.label
            let place = CGRect(x: photo.x, y: photo.y, width: photo.width, height: photo.height)
            let viewer = PhotoViewer(file: file, title: title, place: place) { [weak self] in
                self?.photoViewer = nil
            }
            webView.fieldWithKeyboard?.resignFirstResponder()
            if viewer.open(over: webView) { photoViewer = viewer }
        }

        public func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            // The editor is a local document and must never navigate away. Exactly one URL is
            // permitted, the editor's own; anything else is refused, and a tapped link is reported to
            // the host to decide. An allowlist, because enumerating the ways user content could try
            // to navigate is a losing game.
            guard let url = navigationAction.request.url else {
                decisionHandler(.cancel)
                return
            }

            if url == EditorAssetSchemeHandler.editorURL {
                decisionHandler(.allow)
                return
            }

            if navigationAction.navigationType == .linkActivated {
                parent?.onLinkTapped(url)
            }
            decisionHandler(.cancel)
        }
    }
}

extension WKWebView {
    /// Replace WebKit's form bar, the previous, next and done row over the keyboard, with an empty
    /// one: a document has no form fields, and it was a second bar under the host's formatting row.
    /// WebKit offers no switch, so the private content view that owns the keyboard gets a subclass
    /// whose `inputAccessoryView` is an empty view. Empty rather than nil: with a hardware keyboard
    /// the accessory is all iOS shows, and with none the keyboard notifications the host's
    /// formatting row waits for never arrive. If WebKit renames the view, nothing matches and the
    /// bar comes back.
    func hidesFormAccessory() {
        guard
            let content = scrollView.subviews.first(where: {
                String(describing: type(of: $0)).hasPrefix("WKContent")
            }),
            let base = object_getClass(content)
        else { return }
        let name = "\(NSStringFromClass(base))_PikosNoFormAccessory"
        if let existing = NSClassFromString(name) {
            object_setClass(content, existing)
            return
        }
        guard let subclass = objc_allocateClassPair(base, name, 0) else { return }
        let getter = #selector(getter: UIResponder.inputAccessoryView)
        let empty = UIView(frame: CGRect(x: 0, y: 0, width: 0, height: 1))
        empty.backgroundColor = .clear
        let noAccessory: @convention(block) (AnyObject) -> UIView? = { _ in empty }
        guard let method = class_getInstanceMethod(UIResponder.self, getter) else { return }
        class_addMethod(
            subclass, getter, imp_implementationWithBlock(noAccessory), method_getTypeEncoding(method))
        objc_registerClassPair(subclass)
        object_setClass(content, subclass)
    }
}

#endif
