import Capacitor
import Darwin
import UIKit
import StoreKit

class ClikkaViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(ClikkaCue())
    }
}

@objc(ClikkaCue)
class ClikkaCue: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ClikkaCue"
    let jsName = "ClikkaCue"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openAppStore", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStorefront", returnType: CAPPluginReturnPromise)
    ]

    @objc func getStorefront(_ call: CAPPluginCall) {
        Task {
            if let storefront = await Storefront.current,
               let country = Locale(identifier: "und_" + storefront.countryCode).regionCode,
               country.count == 2 {
                call.resolve(["country": country])
            } else {
                call.resolve()
            }
        }
    }

    @objc func openAppStore(_ call: CAPPluginCall) {
        let url = URL(string: "https://apps.apple.com/app/id6829728537")!
        DispatchQueue.main.async {
            UIApplication.shared.open(url) { success in
                if success { call.resolve() }
                else { call.reject("Could not open the App Store") }
            }
        }
    }

    @objc func send(_ call: CAPPluginCall) {
        var destination = sockaddr_in()
        guard let host = call.getString("host"),
              inet_pton(AF_INET, host, &destination.sin_addr) == 1,
              let port = call.getInt("port"), (1...65535).contains(port),
              let bytes = call.getArray("bytes", UInt8.self),
              (8...204).contains(bytes.count), bytes.count % 4 == 0 else {
            call.reject("Invalid OSC destination or message")
            return
        }
        destination.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        destination.sin_family = sa_family_t(AF_INET)
        destination.sin_port = UInt16(port).bigEndian

        let fd = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
        guard fd >= 0 else {
            call.reject("Could not open OSC socket")
            return
        }
        defer { close(fd) }
        let sent = withUnsafePointer(to: &destination) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                sendto(fd, bytes, bytes.count, MSG_DONTWAIT, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        if sent == bytes.count { call.resolve() }
        else { call.reject("Could not send OSC") }
    }
}
