import Observation
import UIKit
import WebKit

enum PageFailure {
    case offline, connection, timeout, certificate, terminated, unsupported
    var description: String {
        switch self {
        case .offline: return "You’re offline"
        case .timeout: return "This site took too long"
        case .certificate: return "The connection isn’t secure"
        case .terminated: return "The page stopped responding"
        case .unsupported: return "This address can’t be opened"
        case .connection: return "Couldn’t load this page"
        }
    }
    var detail: String {
        switch self {
        case .offline: return "Check your internet connection, then try again."
        case .timeout: return "The server didn’t respond in time."
        case .certificate: return "Vesper couldn’t verify the site’s certificate. Check the address before continuing."
        case .terminated: return "Reload the page to continue browsing."
        case .unsupported: return "Try a different address or search term."
        case .connection: return "Check the spelling of the address and try again."
        }
    }
}

@MainActor @Observable
final class BrowserTab: NSObject, Identifiable {
    let id: UUID
    let isPrivate: Bool
    @ObservationIgnored weak var owner: Browser?
    private(set) var webView: WKWebView?
    private(set) var url: URL?
    private(set) var title: String
    private(set) var canGoBack = false
    private(set) var canGoForward = false
    private(set) var isLoading = false
    private(set) var secure = false
    private(set) var progress: Double = 0
    private(set) var loadNumber = 0
    private(set) var failure: PageFailure?
    var desktop: Bool
    var pinned: Bool
    var preview: UIImage?

    @ObservationIgnored private var watches = [NSKeyValueObservation]()
    @ObservationIgnored private var memoryState: Any?
    @ObservationIgnored private var attempted: URL?
    @ObservationIgnored private var lastCommit: URL?
    @ObservationIgnored private var snapshotPending = false
    @ObservationIgnored private var disposed = false
    @ObservationIgnored private var finishDialog: (() -> Void)?
    @ObservationIgnored private weak var activeAlert: UIAlertController?

    var isHome: Bool { url == nil && webView == nil }
    var label: String { isHome ? "New Tab" : (title.isEmpty ? Address.domain(url) : title) }
    var domain: String { isHome ? "New Tab" : (url == nil ? "Opening…" : Address.domain(url)) }
    var link: Link? { url.map { Link(title: title, url: $0) } }
    var record: TabRecord { TabRecord(id: id, url: url, title: title, pinned: pinned, desktop: desktop) }

    init(record: TabRecord, isPrivate: Bool) {
        id = record.id
        url = record.url
        title = record.title
        pinned = record.pinned
        desktop = record.desktop
        self.isPrivate = isPrivate
        super.init()
    }

    private func log(_ event: CrashAtlasLocalRecorder.Event, status: Int? = nil) {
        if !isPrivate { CrashAtlasLocalRecorder.shared.record(.navigation, event, status: status) }
    }

    func activate(configuration: WKWebViewConfiguration? = nil) {
        guard !disposed, webView == nil else { return }
        if let configuration {
            _ = create(configuration)
        } else if let url {
            if let state = memoryState {
                memoryState = nil
                let page = create()
                page.interactionState = state
                if page.backForwardList.currentItem != nil {
                    page.reload()
                    return
                }
            }
            navigate(url)
        }
    }

    private func create(_ supplied: WKWebViewConfiguration? = nil) -> WKWebView {
        let config = supplied ?? WKWebViewConfiguration()
        if supplied == nil {
            if let owner { config.websiteDataStore = owner.dataStore(privateMode: isPrivate) }
            else if isPrivate { config.websiteDataStore = .nonPersistent() }
            config.allowsInlineMediaPlayback = true
            config.allowsPictureInPictureMediaPlayback = true
            config.preferences.javaScriptCanOpenWindowsAutomatically = false
        }
        let page = WKWebView(frame: .zero, configuration: config)
        page.navigationDelegate = self
        page.uiDelegate = self
        page.allowsBackForwardNavigationGestures = true
        page.allowsLinkPreview = true
        page.scrollView.keyboardDismissMode = .interactive
        page.accessibilityIdentifier = "content"
        webView = page
        func watch<T>(_ path: KeyPath<WKWebView,T>) -> NSKeyValueObservation {
            page.observe(path, options: [.new]) { [weak self] page, _ in
                Task { @MainActor [weak self, weak page] in
                    guard let self, let page, self.webView === page else { return }
                    self.sync(page)
                }
            }
        }
        watches = [watch(\.title), watch(\.url), watch(\.canGoBack), watch(\.canGoForward),
                   watch(\.isLoading), watch(\.estimatedProgress), watch(\.hasOnlySecureContent)]
        return page
    }

    private func sync(_ page: WKWebView) {
        guard webView === page else { return }
        canGoBack = page.canGoBack
        canGoForward = page.canGoForward
        isLoading = page.isLoading
        if isLoading { progress = min(0.96, max(progress, page.estimatedProgress)) }
        if let actual = page.url, Address.isWeb(actual), failure == nil {
            // Keep the address of the visible document during provisional navigation.
            if !isLoading || lastCommit == actual || lastCommit == nil {
                if url != actual {
                    url = actual
                    if !isPrivate { owner?.changed() }
                }
                if let value = page.title, !value.isEmpty, title != value, !isLoading || lastCommit == actual {
                    title = String(value.prefix(250))
                    if !isPrivate { owner?.changed() }
                }
            }
        }
        secure = !isLoading && failure == nil && page.url == url && url?.scheme == "https"
            && page.hasOnlySecureContent && page.serverTrust != nil
    }

    func navigate(_ destination: URL) {
        guard !disposed, Address.isWeb(destination) else { return }
        if webView == nil || url == nil { url = destination }
        attempted = destination
        failure = nil
        secure = false
        memoryState = nil
        let page = webView ?? create()
        page.load(URLRequest(url: destination))
        if !isPrivate { owner?.changed() }
    }

    func reload() {
        if failure != nil, let destination = attempted ?? url { navigate(destination) }
        else if let page = webView { page.reload() }
        else { activate() }
    }

    func stop() {
        webView?.stopLoading()
        isLoading = false
        progress = 0
        if let page = webView, page.url == nil && lastCommit == nil { reset() }
    }

    func toggleDesktop() {
        desktop.toggle()
        owner?.changed()
        reload()
    }

    func goBack() {
        guard let page = webView else { return }
        if failure != nil, let actual = page.url, actual == lastCommit {
            failure = nil
            url = actual
            sync(page)
        } else if page.canGoBack {
            failure = nil
            page.goBack()
        } else if !isHome { owner?.home() }
    }

    func capturePreview() {
        guard !snapshotPending, !disposed, failure == nil, !isLoading, let page = webView,
              page.window != nil, page.bounds.width > 0 else { return }
        snapshotPending = true
        let request = WKSnapshotConfiguration()
        request.snapshotWidth = 250
        request.afterScreenUpdates = false
        let snapshotURL = page.url
        page.takeSnapshot(with: request) { [weak self, weak page] image, _ in
            guard let self else { return }
            self.snapshotPending = false
            guard let page, self.webView === page, page.url == snapshotURL else { return }
            self.preview = image
        }
    }

    func suspendIfQuiet() {
        guard let page = webView, let owner, owner.current !== self, !isLoading, !pinned,
              !owner.transfers.owns(self), page.cameraCaptureState == .none, page.microphoneCaptureState == .none
        else { return }
        page.requestMediaPlaybackState { [weak self, weak page] state in
            guard let self, let page, self.webView === page, self.owner?.current !== self,
                  page.window == nil, !self.isLoading, !self.pinned, state != .playing,
                  self.finishDialog == nil, page.cameraCaptureState == .none,
                  page.microphoneCaptureState == .none else { return }
            self.memoryState = page.interactionState
            self.releasePage()
            self.log(.tabSuspended)
        }
    }

    private func releasePage() {
        dismissDialog()
        watches.forEach { $0.invalidate() }
        watches = []
        webView?.navigationDelegate = nil
        webView?.uiDelegate = nil
        webView?.stopLoading()
        webView = nil
        preview = nil
        canGoBack = false
        canGoForward = false
        secure = false
        isLoading = false
        progress = 0
        lastCommit = nil
    }

    func reset() {
        releasePage()
        url = nil
        attempted = nil
        memoryState = nil
        title = ""
        failure = nil
        desktop = false
    }

    func dispose() {
        disposed = true
        reset()
        owner = nil
    }

    private func fail(_ page: WKWebView, _ error: Error) {
        guard page === webView else { return }
        let ns = error as NSError
        if (ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled)
            || (ns.domain == "WebKitErrorDomain" && ns.code == 102) {
            sync(page)
            return
        }
        progress = 0
        isLoading = false
        secure = false
        if let attempted { url = attempted }
        title = ""
        if ns.domain == NSURLErrorDomain {
            switch ns.code {
            case NSURLErrorNotConnectedToInternet: failure = .offline
            case NSURLErrorTimedOut: failure = .timeout
            case NSURLErrorSecureConnectionFailed, NSURLErrorServerCertificateUntrusted,
                NSURLErrorServerCertificateHasBadDate, NSURLErrorServerCertificateHasUnknownRoot,
                NSURLErrorServerCertificateNotYetValid: failure = .certificate
            case NSURLErrorUnsupportedURL, NSURLErrorBadURL: failure = .unsupported
            default: failure = .connection
            }
        } else { failure = .connection }
        if !isPrivate {
            CrashAtlasLocalRecorder.shared.error(error, operation: .loadFailed, category: .navigation)
        }
    }
}

extension BrowserTab: WKNavigationDelegate {
    func webView(_ page: WKWebView, decidePolicyFor action: WKNavigationAction,
                 preferences: WKWebpagePreferences,
                 decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void) {
        guard page === webView, let destination = action.request.url else {
            decisionHandler(.cancel, preferences)
            return
        }
        let main = action.targetFrame?.isMainFrame ?? true
        if main { preferences.preferredContentMode = desktop ? .desktop : .recommended }
        let scheme = destination.scheme?.lowercased()
        if Address.isWeb(destination) || scheme == "blob" || scheme == "data"
            || destination.absoluteString == "about:blank" || destination.absoluteString == "about:srcdoc" {
            if action.shouldPerformDownload {
                decisionHandler(.download, preferences)
                return
            }
            if main, !Address.isWeb(destination) {
                guard destination.absoluteString == "about:blank", lastCommit == nil else {
                    decisionHandler(.cancel, preferences)
                    return
                }
            }
            if action.targetFrame?.isMainFrame == true, Address.isWeb(destination) { attempted = destination }
            decisionHandler(.allow, preferences)
            return
        }
        decisionHandler(.cancel, preferences)
        if main, action.navigationType == .linkActivated, ["tel","mailto","sms","maps"].contains(scheme ?? "") {
            promptExternal(destination, source: action.sourceFrame.securityOrigin.host)
        }
    }

    func webView(_ page: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if response.isForMainFrame, let response = response.response as? HTTPURLResponse {
            log(.response, status: response.statusCode)
        }
        let header = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")
        let attachment = header?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().hasPrefix("attachment") == true
        decisionHandler(attachment || !response.canShowMIMEType ? .download : .allow)
    }

    private func startDownload(_ download: WKDownload) {
        guard let owner, owner.current === self, !disposed else {
            download.cancel { _ in }
            return
        }
        owner.transfers.accept(download, from: self)
        if lastCommit == nil && webView?.url == nil {
            reset()
            if !isPrivate { owner.changed() }
        }
    }

    func webView(_ page: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        startDownload(download)
    }

    func webView(_ page: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        startDownload(download)
    }

    func webView(_ page: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        guard webView === page else { return }
        loadNumber += 1
        failure = nil
        isLoading = true
        progress = 0.06
        secure = false
        log(.loadStarted)
    }

    func webView(_ page: WKWebView, didCommit navigation: WKNavigation!) {
        guard webView === page else { return }
        if let actual = page.url, Address.isWeb(actual) {
            lastCommit = actual
            attempted = actual
            url = actual
            title = ""
            preview = nil
        }
        sync(page)
    }

    func webView(_ page: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === page else { return }
        progress = 1
        failure = nil
        sync(page)
        if let url = page.url, Address.isWeb(url) {
            lastCommit = url
            attempted = url
            owner?.visitCompleted(self)
        }
        log(.loadFinished)
    }

    func webView(_ page: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        fail(page, error)
    }

    func webView(_ page: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        fail(page, error)
    }

    func webViewWebContentProcessDidTerminate(_ page: WKWebView) {
        guard webView === page else { return }
        isLoading = false
        secure = false
        failure = .terminated
        log(.webProcessStopped)
    }
}

extension BrowserTab: WKUIDelegate {
    func webView(_ page: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let owner, owner.current === self, page === webView, navigationAction.targetFrame == nil,
              configuration.websiteDataStore.isPersistent == !isPrivate else { return nil }
        return owner.newTab(privateMode: isPrivate, configuration: configuration).webView
    }

    func webViewDidClose(_ page: WKWebView) {
        if page === webView { owner?.close(self) }
    }

    private func dismissDialog() {
        let finish = finishDialog
        finishDialog = nil
        activeAlert?.dismiss(animated: false)
        activeAlert = nil
        finish?()
    }

    private func presentDialog(_ alert: UIAlertController, ok: String = "OK", cancel: Bool = true,
                               answer: @escaping (Bool) -> Void) {
        guard let owner, owner.current === self, owner.panel == nil, !owner.addressOpen,
              let root = webView?.window?.rootViewController, root.presentedViewController == nil,
              finishDialog == nil else { answer(false); return }
        finishDialog = { answer(false) }
        activeAlert = alert
        let respond: (Bool) -> Void = { [weak self] value in
            guard let self, self.finishDialog != nil else { return }
            self.finishDialog = nil
            self.activeAlert = nil
            answer(value)
        }
        if cancel { alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in respond(false) }) }
        alert.addAction(UIAlertAction(title: ok, style: .default) { _ in respond(true) })
        root.present(alert, animated: true)
    }

    private func promptExternal(_ destination: URL, source: String) {
        let text = source.isEmpty ? "This page" : source
        let alert = UIAlertController(title: "Open another app?", message: text + " wants to open this link.\n\n"
                                      + String(destination.absoluteString.prefix(180)), preferredStyle: .alert)
        presentDialog(alert, ok: "Open") { accepted in
            if accepted { UIApplication.shared.open(destination) }
        }
    }

    private func webAlert(_ message: String, frame: WKFrameInfo) -> UIAlertController {
        let host = frame.securityOrigin.host
        return UIAlertController(title: host.isEmpty ? "Website message" : host,
                                 message: String(message.prefix(1500)), preferredStyle: .alert)
    }

    func webView(_ page: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        presentDialog(webAlert(message, frame: frame), cancel: false) { _ in completionHandler() }
    }

    func webView(_ page: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        presentDialog(webAlert(message, frame: frame), answer: completionHandler)
    }

    func webView(_ page: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = webAlert(prompt, frame: frame)
        alert.addTextField { $0.text = defaultText }
        presentDialog(alert) { [weak alert] accepted in
            completionHandler(accepted ? alert?.textFields?.first?.text : nil)
        }
    }
}
