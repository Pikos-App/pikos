import Foundation
import Network
import XCTest

/// A calendar server on this Mac that stops answering partway, to hold the app where a slow one would.
final class CalendarServer {
    enum Answers {
        case nothing
        /// Signing in and the calendars' names, but never their events.
        case calendarsOnly([String])
    }

    let address: String
    private let listener: NWListener

    init(answering answers: Answers) throws {
        let listener = try NWListener(using: .tcp, on: .any)
        let isReady = XCTestExpectation(description: "the server is listening")
        listener.stateUpdateHandler = { if case .ready = $0 { isReady.fulfill() } }
        listener.newConnectionHandler = { connection in
            connection.start(queue: .global())
            Self.read(connection, after: "", answers)
        }
        listener.start(queue: .global())
        XCTAssertEqual(XCTWaiter.wait(for: [isReady], timeout: 10), .completed, "the server is listening")

        self.listener = listener
        address = "http://127.0.0.1:\(try XCTUnwrap(listener.port))"
    }

    func stop() {
        listener.cancel()
    }

    private static func read(_ connection: NWConnection, after start: String, _ answers: Answers) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { data, _, isDone, _ in
            guard let data, !isDone else { return }

            let request = start + String(decoding: data, as: UTF8.self)
            guard let body = body(for: request, answers) else {
                read(connection, after: request, answers)
                return
            }

            let head = "HTTP/1.1 207 Multi-Status\r\nContent-Type: application/xml\r\n"
                + "Content-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n"
            connection.send(content: Data((head + body).utf8), completion: .contentProcessed { _ in connection.cancel() })
        }
    }

    private static func body(for request: String, _ answers: Answers) -> String? {
        guard case .calendarsOnly(let names) = answers, request.contains("</d:propfind>") else { return nil }

        if request.contains("current-user-principal") {
            return multistatus(["/": "<d:current-user-principal><d:href>/me/</d:href></d:current-user-principal>"])
        }
        if request.contains("calendar-home-set") {
            return multistatus(["/me/": "<c:calendar-home-set><d:href>/calendars/</d:href></c:calendar-home-set>"])
        }
        guard request.contains("supported-calendar-component-set") else { return nil }

        let calendars = names.enumerated().map { index, name in
            (
                "/calendars/\(index)/",
                "<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>\(name)</d:displayname>"
            )
        }
        return multistatus(Dictionary(uniqueKeysWithValues: calendars))
    }

    private static func multistatus(_ properties: [String: String]) -> String {
        let responses = properties.sorted { $0.key < $1.key }.map { path, property in
            "<d:response><d:href>\(path)</d:href><d:propstat><d:prop>\(property)</d:prop>"
                + "<d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>"
        }
        return #"<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">"#
            + responses.joined() + "</d:multistatus>"
    }
}
