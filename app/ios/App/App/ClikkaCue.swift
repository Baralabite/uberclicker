import Capacitor
import Darwin
import Network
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
        CAPPluginMethod(name: "lanStart", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lanStop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lanStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lanPointer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lanSend", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openAppStore", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStorefront", returnType: CAPPluginReturnPromise)
    ]

    private let lanQueue = DispatchQueue(label: "org.clikka.lan")
    private var lan: LanRemote?

    @objc func lanStart(_ call: CAPPluginCall) {
        guard let id = call.getString("transmitterId"), id.range(of: "^[a-f0-9]{32}$", options: .regularExpression) != nil,
              let name = call.getString("transmitterName"), !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              name.utf8.count <= 80, !name.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 }) else {
            call.reject("Invalid LAN remote identity")
            return
        }
        lanQueue.async {
            self.lan?.stop()
            self.lan = nil
            do {
                self.lan = try LanRemote(id: id, name: name, queue: self.lanQueue)
                call.resolve()
            } catch {
                call.reject("Could not start LAN discovery")
            }
        }
    }

    @objc func lanStop(_ call: CAPPluginCall) {
        lanQueue.async {
            self.lan?.stop()
            self.lan = nil
            call.resolve()
        }
    }

    @objc func lanStatus(_ call: CAPPluginCall) {
        lanQueue.async {
            var status: [String: Any] = ["ready": self.lan?.ready ?? false, "receivers": self.lan?.receivers ?? 0]
            status["pointers"] = self.lan?.pointers ?? 0
            if let error = self.lan?.error { status["error"] = error }
            call.resolve(status)
        }
    }

    @objc func lanPointer(_ call: CAPPluginCall) {
        let active = call.getBool("active") ?? false
        let x = call.getDouble("x") ?? -1, y = call.getDouble("y") ?? -1
        guard !active || ((0...1).contains(x) && (0...1).contains(y)) else {
            call.reject("Invalid pointer position")
            return
        }
        lanQueue.async {
            self.lan?.point(active: active, x: x, y: y)
            call.resolve()
        }
    }

    @objc func lanSend(_ call: CAPPluginCall) {
        guard let button = call.getString("button"), ["previous", "next"].contains(button),
              let key = call.getString("idempotencyKey") else {
            call.reject("Invalid LAN cue")
            return
        }
        lanQueue.async {
            guard let lan = self.lan, lan.validKey(key) else {
                call.reject("LAN remote is stopped or the cue is invalid")
                return
            }
            call.resolve(["receivers": lan.broadcast(button: button, key: key)])
        }
    }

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

// All listeners, connections and outgoing frames are owned by one serial queue.
private final class LanRemote {
    private final class Peer {
        let connection: NWConnection
        var ready = false
        var sending = false
        var pointer = false
        var pending: Data?
        init(_ connection: NWConnection) { self.connection = connection }
    }

    let id: String
    let name: String
    let queue: DispatchQueue
    let listener: NWListener
    let timer: DispatchSourceTimer
    private var peers: [ObjectIdentifier: Peer] = [:]
    private(set) var ready = false
    private(set) var error: String?
    var receivers: Int { peers.values.filter { $0.ready && !$0.pointer }.count }
    var pointers: Int { peers.values.filter { $0.ready && $0.pointer }.count }

    init(id: String, name: String, queue: DispatchQueue) throws {
        self.id = id
        self.name = name
        self.queue = queue
        let parameters = NWParameters.tcp
        if let tcp = parameters.defaultProtocolStack.transportProtocol as? NWProtocolTCP.Options { tcp.noDelay = true }
        listener = try NWListener(using: parameters)
        timer = DispatchSource.makeTimerSource(queue: queue)
        let txt = NetService.data(fromTXTRecord: ["v": Data("1".utf8), "pointer": Data("1".utf8), "id": Data(id.utf8), "name": Data(name.utf8)])
        listener.service = NWListener.Service(name: "Clikka-" + id, type: "_clikka._tcp", txtRecord: txt)
        listener.stateUpdateHandler = { [weak self] state in
            guard let self else { return }
            switch state {
            case .ready: self.ready = true; self.error = nil
            case .failed, .waiting: self.ready = false; self.error = "LAN discovery unavailable. Check Wi-Fi and Local Network access."
            default: self.ready = false
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            guard let self, self.peers.count < 8 else { connection.cancel(); return }
            self.accept(connection)
        }
        listener.start(queue: queue)
        timer.schedule(deadline: .now() + 5, repeating: 5)
        timer.setEventHandler { [weak self] in _ = self?.broadcast() }
        timer.resume()
    }

    func validKey(_ key: String) -> Bool {
        key.range(of: "^" + id + ":[a-f0-9]{8}:[a-f0-9]{8}$", options: .regularExpression) != nil &&
            !key.split(separator: ":").dropFirst().contains("00000000")
    }

    private func frame(button: String? = nil, key: String? = nil) -> Data {
        var message: [String: Any] = ["v": 1, "type": button == nil ? "hello" : "cue", "transmitterId": id, "transmitterName": name]
        if let button, let key {
            message["button"] = button
            message["idempotencyKey"] = key
        }
        var data = (try? JSONSerialization.data(withJSONObject: message)) ?? Data()
        data.append(10)
        return data
    }

    private func accept(_ connection: NWConnection) {
        let peer = Peer(connection)
        let key = ObjectIdentifier(connection)
        peers[key] = peer
        connection.stateUpdateHandler = { [weak self, weak peer] state in
            guard let self, let peer else { return }
            switch state {
            case .ready:
                peer.ready = true
                _ = self.send(self.frame(), to: peer)
                connection.receive(minimumIncompleteLength: 1, maximumLength: 1) { [weak self, weak peer] data, _, done, error in
                    guard !done, error == nil, data == Data("P".utf8), let peer else {
                        self?.remove(key)
                        return
                    }
                    peer.pointer = true
                    peer.connection.receive(minimumIncompleteLength: 1, maximumLength: 1) { [weak self] _, _, _, _ in
                        self?.remove(key)
                    }
                }
            case .cancelled, .failed: self.remove(key)
            default: break
            }
        }
        connection.start(queue: queue)
    }

    private func remove(_ key: ObjectIdentifier) {
        if let peer = peers.removeValue(forKey: key) {
            peer.connection.stateUpdateHandler = nil
            peer.connection.cancel()
        }
    }

    private func send(_ data: Data, to peer: Peer) -> Bool {
        let key = ObjectIdentifier(peer.connection)
        // No unbounded backlog when a listener stops reading.
        if peer.sending {
            if peer.pointer { peer.pending = data; return true }
            remove(key)
            return false
        }
        peer.sending = true
        peer.connection.send(content: data, completion: .contentProcessed { [weak self, weak peer] error in
            if error != nil { self?.remove(key) }
            else if let peer {
                peer.sending = false
                if let data = peer.pending {
                    peer.pending = nil
                    _ = self?.send(data, to: peer)
                }
            }
        })
        return true
    }

    func point(active: Bool, x: Double, y: Double) {
        var message: [String: Any] = ["v": 1, "type": "pointer", "transmitterId": id, "active": active]
        if active { message["x"] = x; message["y"] = y }
        guard var data = try? JSONSerialization.data(withJSONObject: message) else { return }
        data.append(10)
        for peer in peers.values where peer.ready && peer.pointer { _ = send(data, to: peer) }
    }

    @discardableResult
    func broadcast(button: String? = nil, key: String? = nil) -> Int {
        let data = frame(button: button, key: key)
        return Array(peers.values).filter { peer in
            guard peer.ready, button == nil ? !peer.sending : !peer.pointer else { return false }
            return send(data, to: peer)
        }.count
    }

    func stop() {
        ready = false
        timer.cancel()
        listener.stateUpdateHandler = nil
        listener.newConnectionHandler = nil
        listener.cancel()
        for key in Array(peers.keys) { remove(key) }
    }
}
