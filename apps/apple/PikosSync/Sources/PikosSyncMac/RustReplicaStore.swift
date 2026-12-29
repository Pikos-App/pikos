#if os(macOS)
    import Foundation
    import PikosReplicaC
    import PikosSync

    /// The workspace as the Mac app's Rust serves it, one JSON call per operation.
    struct RustReplicaStore: ReplicaStore {
        /// Names the operation, since one message such as "database is locked" could come from any.
        struct Failure: LocalizedError {
            let op: String
            let message: String
            var errorDescription: String? { "\(message) (\(op))" }
        }

        func pendingRecords(limit: Int) async throws -> [RecordAddress] {
            let addresses: [WireAddress] = try call("pending", ["limit": limit])
            return addresses.map(\.address)
        }

        func buildRecords(names: [String]) async throws -> [OutgoingRecord] {
            let built: [WireBuilt] = try call("build", ["names": names])
            return built.map {
                OutgoingRecord(
                    record: $0.record.syncRecord,
                    storeName: $0.storeName,
                    builtAt: $0.builtAt,
                    systemFields: $0.systemFields.map { Data($0) })
            }
        }

        func recordsSent(_ sent: [(name: String, builtAt: String)]) async throws -> [String] {
            try call("sent", ["sent": sent.map { WireSent(name: $0.name, builtAt: $0.builtAt) }])
        }

        func applyRecords(_ records: [SyncRecord]) async throws {
            let _: WireApplied = try call("apply", ["records": records.map(WireRecord.init)])
        }

        func engineState() async throws -> Data? {
            let state: [UInt8]? = try call("engine_state", [String: Int]())
            return state.map { Data($0) }
        }

        func setEngineState(_ state: Data) async throws {
            let _: Empty? = try call("set_engine_state", ["state": [UInt8](state)])
        }

        func fetchFinished() async throws {
            let _: Empty? = try call("fetch_finished", [String: Int]())
        }

        func heldFor() async throws -> String? {
            try call("held_for", [String: Int]())
        }

        func hold(_ reason: String) async throws {
            let _: Empty? = try call("hold", ["reason": reason])
        }

        func accountUser() async throws -> String? {
            try call("account_user", [String: Int]())
        }

        func setAccountUser(_ user: String) async throws {
            let _: Empty? = try call("set_account_user", ["user": user])
        }

        func expire() async throws -> [RecordAddress] {
            let addresses: [WireAddress] = try call("expire", [String: Int]())
            return addresses.map(\.address)
        }

        func requeueDeleted(_ storeNames: [String]) async throws {
            let _: Empty? = try call("requeue_deleted", ["store_names": storeNames])
        }

        func retryHeld() async throws -> [RecordAddress] {
            let applied: WireApplied = try call("retry_held", [String: Int]())
            return applied.refetch.map(\.address)
        }

        func missingImages() async throws -> [RecordAddress] {
            let addresses: [WireAddress] = try call("missing_images", [String: Int]())
            return addresses.map(\.address)
        }

        func imagesAsked(_ names: [String]) async throws {
            let _: Empty? = try call("images_asked", ["names": names])
        }

        func saveSystemFields(_ fields: [(name: String, data: Data)]) async throws {
            let records = fields.map { WireNamedData(name: $0.name, data: [UInt8]($0.data)) }
            let _: Empty? = try call("save_system_fields", ["records": records])
        }

        func join(zones: [String]) async throws -> String {
            try call("join", ["zones": zones])
        }

        /// What waits on this device, for the status line.
        func summary() async throws -> (
            pending: Int, needsUpdate: Bool, lastFetch: Date?, lastSent: Date?, lastReceived: Date?
        ) {
            let summary: WireSummary = try call("summary", [String: Int]())
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            return (
                summary.pending, summary.needsUpdate,
                summary.lastFetchAt.flatMap(formatter.date(from:)),
                summary.lastSentAt.flatMap(formatter.date(from:)),
                summary.lastReceivedAt.flatMap(formatter.date(from:))
            )
        }

        /// Hands the line Settings shows to the app, with whether a fetch or send is under way and how far it
        /// has got, which the sidebar shows, and whether sync has stopped, which the banner over the editor shows.
        func report(_ line: SyncStatusLine, status: SyncStatus, progress: SyncProgress) async throws {
            let action =
                switch line.action {
                case .none: "none"
                case .useThisAccount: "useThisAccount"
                case .uploadAgain: "uploadAgain"
                }
            let wire = WireStatus(
                text: line.text, action: action, syncing: progress.isUnderWay, progress: progress.text,
                sentPercent: progress.sentPercent, stopped: status.isStopped, refused: status.refused)
            let _: Empty? = try call("status", wire)
        }

        private func call<Input: Encodable, Output: Decodable>(_ op: String, _ input: Input) throws
            -> Output
        {
            let body: Data
            do {
                body = try JSONEncoder().encode(input)
            } catch {
                throw Failure(op: op, message: "the request didn’t encode: \(error.localizedDescription)")
            }
            var length = 0
            let pointer = body.withUnsafeBytes { bytes in
                pikos_replica_call(
                    op, bytes.bindMemory(to: UInt8.self).baseAddress, body.count, &length)
            }
            guard let pointer else { throw Failure(op: op, message: "the workspace returned nothing") }
            defer { pikos_replica_free(pointer, length) }

            do {
                let reply = try JSONDecoder().decode(
                    Reply<Output>.self, from: Data(bytes: pointer, count: length))
                if reply.full == true { throw DeviceFull() }
                if let message = reply.err { throw Failure(op: op, message: message) }
                guard let ok = reply.ok else {
                    return try JSONDecoder().decode(Output.self, from: Data("null".utf8))
                }
                return ok
            } catch let failure as Failure {
                throw failure
            } catch let full as DeviceFull {
                throw full
            } catch {
                throw Failure(op: op, message: "the reply didn’t read: \(error.localizedDescription)")
            }
        }
    }

    private struct Empty: Codable {}

    private struct Reply<Value: Decodable>: Decodable {
        let ok: Value?
        let err: String?
        /// The device had no room, which `err` then only says for the log.
        let full: Bool?
    }

    private struct WireAddress: Decodable {
        let name: String
        let storeName: String

        enum CodingKeys: String, CodingKey {
            case name
            case storeName = "store_name"
        }

        var address: RecordAddress { RecordAddress(name: name, storeName: storeName) }
    }

    /// A field's value tagged by type, matching the Rust side's `Wire`.
    private enum WireValue: Codable {
        case integer(Int64)
        case real(Double)
        case text(String)

        enum CodingKeys: String, CodingKey {
            case i, r, t
        }

        init(_ value: SyncFieldValue) {
            switch value {
            case .integer(let v): self = .integer(v)
            case .real(let v): self = .real(v)
            case .text(let v): self = .text(v)
            }
        }

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            if let v = try container.decodeIfPresent(Int64.self, forKey: .i) {
                self = .integer(v)
            } else if let v = try container.decodeIfPresent(Double.self, forKey: .r) {
                self = .real(v)
            } else {
                self = .text(try container.decode(String.self, forKey: .t))
            }
        }

        func encode(to encoder: Encoder) throws {
            var container = encoder.container(keyedBy: CodingKeys.self)
            switch self {
            case .integer(let v): try container.encode(v, forKey: .i)
            case .real(let v): try container.encode(v, forKey: .r)
            case .text(let v): try container.encode(v, forKey: .t)
            }
        }

        var value: SyncFieldValue {
            switch self {
            case .integer(let v): .integer(v)
            case .real(let v): .real(v)
            case .text(let v): .text(v)
            }
        }
    }

    private struct WireRecord: Codable {
        let name: String
        let fields: [String: WireValue]

        init(_ record: SyncRecord) {
            name = record.name
            fields = record.fields.mapValues(WireValue.init)
        }

        var syncRecord: SyncRecord {
            SyncRecord(name: name, fields: fields.mapValues(\.value))
        }
    }

    private struct WireBuilt: Decodable {
        let record: WireRecord
        let storeName: String
        let builtAt: String
        let systemFields: [UInt8]?

        enum CodingKeys: String, CodingKey {
            case record
            case storeName = "store_name"
            case builtAt = "built_at"
            case systemFields = "system_fields"
        }
    }

    private struct WireSent: Encodable {
        let name: String
        let builtAt: String

        enum CodingKeys: String, CodingKey {
            case name
            case builtAt = "built_at"
        }
    }

    private struct WireNamedData: Encodable {
        let name: String
        let data: [UInt8]
    }

    private struct WireStatus: Encodable {
        let text: String
        let action: String
        let syncing: Bool
        let progress: String
        let sentPercent: Int?
        let stopped: Bool
        let refused: Int

        enum CodingKeys: String, CodingKey {
            case text, action, syncing, progress, stopped, refused
            case sentPercent = "sent_percent"
        }
    }

    private struct WireSummary: Decodable {
        let pending: Int
        let needsUpdate: Bool
        let lastFetchAt: String?
        let lastSentAt: String?
        let lastReceivedAt: String?

        enum CodingKeys: String, CodingKey {
            case pending
            case needsUpdate = "needs_update"
            case lastFetchAt = "last_fetch_at"
            case lastSentAt = "last_sent_at"
            case lastReceivedAt = "last_received_at"
        }
    }

    private struct WireApplied: Decodable {
        let changed: Int
        let held: Int
        let refetch: [WireAddress]
    }
#endif
