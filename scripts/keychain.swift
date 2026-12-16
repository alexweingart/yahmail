import Foundation
import Security
import LocalAuthentication
import AppKit

func fail(_ reason: String) -> Never {
    FileHandle.standardError.write(Data((reason + "\n").utf8))
    exit(1)
}

func emit(_ data: Data) {
    guard isatty(STDOUT_FILENO) == 0 else { fail("Private pipe required.") }
    FileHandle.standardOutput.write(data)
}

func promptForMailKey() {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let menu = NSMenu()
    let edit = menu.addItem(withTitle: "Edit", action: nil, keyEquivalent: "")
    let actions = NSMenu(title: "Edit")
    actions.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    edit.submenu = actions
    app.mainMenu = menu
    let alert = NSAlert()
    alert.messageText = "YahMail • Read-only test"
    alert.informativeText = "Paste a dedicated AT&T secure mail key for the test account. Never enter your account password. Only the YahMail Test folder will be searched. No mail will be sent. The key is used in memory for this run only."
    let input = NSSecureTextField(frame: NSRect(x:0, y:0, width:345, height:28))
    input.placeholderString = "AT&T secure mail key"
    alert.accessoryView = input
    alert.addButton(withTitle:"Test folder")
    alert.addButton(withTitle:"Cancel")
    alert.window.initialFirstResponder = input
    app.activate(ignoringOtherApps:true)
    guard alert.runModal() == .alertFirstButtonReturn else { fail("Test cancelled.") }
    let key = input.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)
    input.stringValue = ""
    guard key.count == 16, key.allSatisfy({$0.isLetter || $0.isNumber}) else { fail("Expected a 16-character secure mail key.") }
    emit(Data(key.utf8))
}

let args = CommandLine.arguments
guard args.count == 3, args[2].range(of:"^[0-9a-f]{32}$",options:.regularExpression) != nil else { fail("Invalid installation.") }
if args[1] == "test-input" { promptForMailKey(); exit(0) }
let service = "Weingart Labs • YahMail MCP"
let query:[String:Any] = [
    kSecClass as String:kSecClassGenericPassword,
    kSecAttrService as String:service,
    kSecAttrAccount as String:args[2],
    kSecAttrSynchronizable as String:false
]
func getItem() -> Data? {
    var q = query
    q[kSecReturnData as String] = true
    q[kSecMatchLimit as String] = kSecMatchLimitOne
    var result:CFTypeRef?
    let status = SecItemCopyMatching(q as CFDictionary,&result)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let value = result as? Data else {fail("Keychain read failed (\(status)).")}
    return value
}
switch args[1] {
case "init":
    let candidate = FileHandle.standardInput.readDataToEndOfFile()
    guard candidate.count == 64 else {fail("Invalid dashboard key.")}
    var item = query
    item[kSecValueData as String] = candidate
    item[kSecAttrLabel as String] = service
    let status = SecItemAdd(item as CFDictionary,nil)
    guard status == errSecSuccess || status == errSecDuplicateItem else {fail("Could not save to Keychain (\(status)).")}
    guard getItem() == candidate else {fail("Keychain verification failed. Original key retained.")}
case "unlock":
    let auth = LAContext()
    var err:NSError?
    guard auth.canEvaluatePolicy(.deviceOwnerAuthentication,error:&err) else {fail("Mac authentication unavailable.")}
    auth.evaluatePolicy(.deviceOwnerAuthentication,localizedReason:"Start the private YahMail dashboard") { ok,_ in
        guard ok, let key=getItem() else {fail("Dashboard unlock cancelled or key unavailable.")}
        emit(key)
        exit(0)
    }
    RunLoop.main.run()
default: fail("Unknown operation.")
}
