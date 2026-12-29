import PikosSupport
import SwiftUI
import UIKit

/// The share sheet's way into Pikos. The system makes one for each share.
final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()

        let asked = ContinuousClock.now
        let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        let sheet = ShareSheetView(
            asked: asked,
            load: { try await SharedContent.read(items) },
            onSaved: { [weak self] in self?.extensionContext?.completeRequest(returningItems: nil) },
            onCancel: { [weak self] in
                self?.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
            })
        let host = UIHostingController(rootView: sheet)
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
    }
}
