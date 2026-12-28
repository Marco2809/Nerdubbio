import SwiftUI
import WebKit
import Capacitor
import GoogleSignIn

struct CapacitorView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> OnlineController { OnlineController() }
    func updateUIViewController(_ controller: OnlineController, context: Context) {}
}

private let host = "nerdubbio.cocoon-ms.it"
private func isNerdubbio(_ url: URL) -> Bool {
    url.scheme == "https" && url.host == host && (url.port == nil || url.port == 443)
        && url.user == nil && url.password == nil
}

final class OnlineController: CAPBridgeViewController, WKNavigationDelegate, WKUIDelegate {
    override func capacitorDidLoad() {
        guard let web = webView else { return }
        statusBarStyle = .lightContent
        web.allowsBackForwardNavigationGestures = true
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.navigationDelegate = self
        web.uiDelegate = self
        let content = web.configuration.userContentController
        // Il sito remoto dispone solo del canale di accesso, senza plugin Capacitor generici.
        content.removeAllScriptMessageHandlers()
        content.removeAllUserScripts()
        content.addScriptMessageHandler(GoogleLogin(controller: self), contentWorld: .page, name: "nerdubbioGoogle")
        let script = """
        if (location.origin === 'https://nerdubbio.cocoon-ms.it') {
          window.NerdubbioGoogle = {
            onmessage: null,
            async postMessage(clientID) {
              const receive = this.onmessage;
              let data = 'error';
              try { data = await webkit.messageHandlers.nerdubbioGoogle.postMessage(clientID); } catch {}
              if (receive && receive === this.onmessage) receive({data});
            }
          };
        }
        """
        content.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    private func openOutside(_ url: URL) {
        guard url.scheme == "https" || url.scheme == "mailto" else { return }
        UIApplication.shared.open(url)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if action.targetFrame?.isMainFrame == false { decisionHandler(.allow); return }
        if isNerdubbio(url) || (url.scheme == "capacitor" && url.host == "localhost") {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        if action.navigationType == .linkActivated && action.sourceFrame.isMainFrame {
            openOutside(url)
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard action.targetFrame == nil, action.sourceFrame.isMainFrame, let url = action.request.url else { return nil }
        if isNerdubbio(url) { webView.load(action.request) }
        else if action.navigationType == .linkActivated { openOutside(url) }
        return nil
    }

    private func offline(_ web: WKWebView) {
        if let url = URL(string: "capacitor://localhost/index.html#offline"), web.url != url {
            web.load(URLRequest(url: url))
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let url = webView.url else { return }
        if url.scheme == "capacitor", url.host == "localhost", url.fragment != "offline" {
            guard let home = URL(string: "https://nerdubbio.cocoon-ms.it/app") else { return }
            webView.load(URLRequest(url: home, timeoutInterval: 30))
        }
        #if targetEnvironment(simulator)
        if isNerdubbio(url), ProcessInfo.processInfo.environment["VERIFY_LOGIN"] == "1" {
            verifyLogin(webView, attempts: 90)
        }
        #endif
    }

    #if targetEnvironment(simulator)
    private func verifyLogin(_ web: WKWebView, attempts: Int) {
        let check = """
        location.pathname === '/auth' && !!window.NerdubbioGoogle &&
        !!document.querySelector('input[type=email]') &&
        Array.from(document.querySelectorAll('button')).some(b =>
          b.offsetWidth > 0 && b.innerText.includes('Google') && !b.disabled)
        """
        web.evaluateJavaScript(check) { [weak self, weak web] value, _ in
            if value as? Bool == true {
                let path = NSHomeDirectory() + "/Documents/login-ready"
                FileManager.default.createFile(atPath: path, contents: nil)
            } else if attempts > 1 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                    if let web { self?.verifyLogin(web, attempts: attempts - 1) }
                }
            }
        }
    }
    #endif

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { offline(webView) }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { offline(webView) }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if response.isForMainFrame, let http = response.response as? HTTPURLResponse, http.statusCode >= 500 {
            decisionHandler(.cancel)
            offline(webView)
        } else {
            decisionHandler(.allow)
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
}

private final class GoogleLogin: NSObject, WKScriptMessageHandlerWithReply {
    private weak var controller: OnlineController?
    private var signingIn = false

    init(controller: OnlineController) {
        self.controller = controller
        super.init()
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard let controller, !signingIn, message.frameInfo.isMainFrame,
              let origin = message.frameInfo.request.url, isNerdubbio(origin),
              let page = controller.webView?.url, isNerdubbio(page), page.path == "/auth",
              let client = Bundle.main.object(forInfoDictionaryKey: "GIDServerClientID") as? String,
              message.body as? String == client else {
            replyHandler("configuration", nil)
            return
        }
        signingIn = true
        GIDSignIn.sharedInstance.signIn(withPresenting: controller) { [weak self] result, error in
            self?.signingIn = false
            guard let page = self?.controller?.webView?.url, isNerdubbio(page), page.path == "/auth" else {
                replyHandler("cancel", nil)
                return
            }
            if let token = result?.user.idToken?.tokenString {
                replyHandler(token, nil)
            } else {
                let cancelled = (error as NSError?)?.code == GIDSignInError.canceled.rawValue
                replyHandler(cancelled ? "cancel" : "error", nil)
            }
        }
    }
}
