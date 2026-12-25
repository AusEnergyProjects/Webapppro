import Foundation
import XCTest

#if targetEnvironment(simulator)
final class ShiftUITests: XCTestCase {
    // Pause the test while the host injects movement and checks screenshots on this simulator.
    private func observe(_ phase: String) async throws {
        print("Shift QA: " + phase)
        var request = URLRequest(url: URL(string: "http://127.0.0.1:39172/qa/" + phase)!)
        request.httpMethod = "POST"
        request.timeoutInterval = 240
        let (_, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, phase)
    }

    @MainActor
    func testLockedShift() async throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "au.com.australianenergyassessments.field")
        let phone = XCUIDevice.shared
        // XCTest has no public lock button. This simulator-only selector is also used by
        // WebDriverAgent. Never substitute a Home press for a screen-off assertion.
        let lock = NSSelectorFromString("pressLockButton")
        guard phone.responds(to: lock) else {
            XCTFail("This simulator does not support the XCTest lock button.")
            return
        }
        let health = URL(string: "http://127.0.0.1:39172/observe")!
        let (_, response) = try await URLSession.shared.data(from: health)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            XCTFail("The simulator could not reach the local test server.")
            return
        }
        print("Shift QA: launching fixture build")
        app.launch()
        let name = app.textFields["field-name"]
        let pin = app.secureTextFields["field-pin"]
        let submit = app.buttons["Open my schedule"]
        XCTAssertTrue(name.waitForExistence(timeout: 90))
        if !submit.isHittable { app.swipeUp() }
        name.tap()
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let keyboardTutorial = springboard.buttons["Continue"].firstMatch
        if keyboardTutorial.waitForExistence(timeout: 2) {
            keyboardTutorial.tap()
            name.tap()
        }
        // Observe each controlled input change before sending the next key. A burst
        // ending in Return can move focus while iOS is still committing the username.
        var typed = ""
        for character in "Fixture" {
            typed.append(character)
            name.typeText(String(character))
            XCTAssertEqual(name.value as? String, typed)
        }
        name.typeText("\n")
        XCTAssertEqual(name.value as? String, "Fixture")
        XCTAssertTrue(pin.waitForExistence(timeout: 20))
        if !pin.isHittable { app.swipeUp() }
        pin.tap()
        for digit in "000000" { pin.typeText(String(digit)) }
        XCTAssertEqual(name.value as? String, "Fixture")
        if !submit.isHittable { app.swipeUp() }
        XCTAssertTrue(submit.isEnabled && submit.isHittable)
        print("Shift QA: submitting synthetic field form")
        submit.tap()

        let share = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Share location for a shift")).firstMatch
        let deadline = Date().addingTimeInterval(90)
        repeat {
            // The new simulator can offer password saving and notifications on first login.
            for label in ["Not Now", "Don’t Allow", "Don't Allow"] {
                let button = springboard.alerts.buttons[label].firstMatch
                if button.exists && button.isHittable { button.tap() }
            }
            if share.exists && share.isHittable { break }
            try await Task.sleep(nanoseconds: 500_000_000)
        } while Date() < deadline
        XCTAssertTrue(share.isHittable)
        share.tap()
        let disclosure = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "TLink collects your precise location")).firstMatch
        XCTAssertTrue(disclosure.waitForExistence(timeout: 45))
        let oneHour = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "1 hour")).firstMatch
        XCTAssertTrue(oneHour.waitForExistence(timeout: 20))
        oneHour.tap()
        let start = app.buttons["Start sharing for 1 hour"]
        XCTAssertTrue(start.waitForExistence(timeout: 20))
        try await observe("disclosure")
        start.tap()
        let active = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Sharing location until")).firstMatch
        XCTAssertTrue(active.waitForExistence(timeout: 90))
        let stop = app.buttons["Stop sharing location"]
        XCTAssertTrue(stop.exists)
        try await observe("sharing")

        print("Shift QA: locking simulator")
        _ = phone.perform(lock)
        try await observe("locked")
        phone.press(.home)
        try await Task.sleep(nanoseconds: 1_000_000_000)
        phone.press(.home)
        try await Task.sleep(nanoseconds: 1_000_000_000)
        XCTAssertNotEqual(app.state, .notRunning)
        app.activate()
        print("Shift QA: stopping and confirming shift closed")
        XCTAssertTrue(stop.waitForExistence(timeout: 30))
        stop.tap()
        XCTAssertTrue(share.waitForExistence(timeout: 30))
        share.tap()
        XCTAssertTrue(disclosure.waitForExistence(timeout: 30))
        app.buttons["Cancel"].tap()
        XCTAssertTrue(share.waitForExistence(timeout: 20))
        XCTAssertFalse(stop.exists)
        try await observe("stopped")
    }
}
#endif
