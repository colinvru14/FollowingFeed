import ObjectiveC
import WebKit

/// WKWebView shows a form-assistant bar (↑ ↓ ✓) above the keyboard whenever a
/// text field is focused. There's no public switch for it, so swap the web
/// view's internal content view to a runtime subclass whose
/// `inputAccessoryView` is nil.
extension WKWebView {
    func removeKeyboardAccessoryBar() {
        guard let contentView = scrollView.subviews.first(where: {
            String(describing: type(of: $0)).hasPrefix("WKContent")
        }), let baseClass = object_getClass(contentView) else { return }

        let subclassName = "\(NSStringFromClass(baseClass))_NoAccessoryBar"
        var subclass: AnyClass? = NSClassFromString(subclassName)

        if subclass == nil, let newClass = objc_allocateClassPair(baseClass, subclassName, 0) {
            let selector = #selector(getter: UIResponder.inputAccessoryView)
            let block: @convention(block) (AnyObject) -> UIView? = { _ in nil }
            let imp = imp_implementationWithBlock(block)
            class_addMethod(newClass, selector, imp, "@@:")
            objc_registerClassPair(newClass)
            subclass = newClass
        }

        if let subclass { object_setClass(contentView, subclass) }
    }
}
