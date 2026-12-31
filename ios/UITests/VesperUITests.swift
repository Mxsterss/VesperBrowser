import UIKit
import XCTest

final class VesperUITests: XCTestCase {
    let app = XCUIApplication()

    @MainActor private func capture(_ name: String, landscape: Bool = false) {
        let screenshot = XCUIScreen.main.screenshot()
        let photo = XCTAttachment(screenshot: screenshot)
        photo.name = name
        photo.lifetime = .keepAlways
        add(photo)
        if landscape { checkLandscape(screenshot) }
    }

    // Sample an unobstructed band of the actual rendered picture. Checking for
    // JPEGs in the archive alone will miss a failed resource lookup at runtime.
    @MainActor private func checkLandscape(_ screenshot: XCUIScreenshot) {
        guard let source = screenshot.image.cgImage else { return XCTFail("No screenshot") }
        let w = CGFloat(source.width), h = CGFloat(source.height)
        let region = CGRect(x: 0.05 * w, y: 0.22 * h, width: 0.90 * w, height: 0.14 * h)
        guard let part = source.cropping(to: region.integral) else { return XCTFail("No picture region") }
        var samples = [UInt8](repeating: 0, count: 32 * 12)
        samples.withUnsafeMutableBytes { bytes in
            let context = CGContext(data: bytes.baseAddress, width: 32, height: 12, bitsPerComponent: 8,
                                    bytesPerRow: 32, space: CGColorSpaceCreateDeviceGray(),
                                    bitmapInfo: CGImageAlphaInfo.none.rawValue)
            context?.draw(part, in: CGRect(x: 0, y: 0, width: 32, height: 12))
        }
        let range = Int(samples.max()!) - Int(samples.min()!)
        XCTAssertGreaterThan(range, 14, "The backdrop rendered as a flat color")
    }

    @MainActor private func button(_ id: String, timeout: Double = 10) -> XCUIElement {
        let element = app.buttons[id].firstMatch
        XCTAssertTrue(element.waitForExistence(timeout: timeout), "Expected \(id)")
        return element
    }

    @MainActor private func intro() {
        continueAfterFailure = false
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        if app.buttons["get-started"].waitForExistence(timeout: 9) {
            let start = button("get-started")
            let ready = expectation(for: NSPredicate(format: "isHittable == true AND isEnabled == true"), evaluatedWith: start)
            wait(for: [ready], timeout: 15)
            capture("01 Welcome", landscape: true)
            start.tap()
        }
        XCTAssertTrue(button("home-search").waitForExistence(timeout: 10))
    }

    @MainActor private func visit(_ address: String) {
        button("home-search").tap()
        let input = app.textFields["address-input"]
        XCTAssertTrue(input.waitForExistence(timeout: 6))
        input.typeText(address)
        button("address-go").tap()
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 12))
    }

    @MainActor func testBrowser() {
        intro()
        capture("02 Home", landscape: true)
        button("customize-home").tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 8))
        capture("03 Appearance")
        button("panel-done").tap()
        button("add-shortcut").tap()
        let name = app.textFields["link-name"], address = app.textFields["link-address"]
        XCTAssertTrue(name.waitForExistence(timeout: 5))
        name.tap()
        name.typeText("Test site")
        address.tap()
        address.typeText("example.org")
        button("link-save").tap()
        XCTAssertTrue(button("Test site").exists)
        visit("http://127.0.0.1:18421/start?tab=fixture")
        let page = app.webViews.firstMatch
        XCTAssertTrue(page.staticTexts["Vesper test page"].waitForExistence(timeout: 15))
        XCTAssertEqual(button("page-domain").label, "127.0.0.1:18421")
        capture("04 Web page")
        let centers = ["previous", "next", "new-tab", "all-tabs", "menu"].map { button($0).frame.midX }
        let interval = (centers[4] - centers[0]) / 4
        for i in 1...3 {
            XCTAssertEqual(centers[i], centers[0] + CGFloat(i) * interval, accuracy: 5)
        }
        button("page-domain").tap()
        let input = app.textFields["address-input"]
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        XCTAssertTrue((input.value as? String)?.contains("/start?tab=fixture") == true)
        capture("05 Expanded address")
        XCTAssertLessThanOrEqual(input.frame.height, 56, "Address input grew to fill available space")
        button("cancel-search").tap()
        button("menu").tap()
        button("Find on Page").tap()
        let find = app.textFields["find-input"]
        XCTAssertTrue(find.waitForExistence(timeout: 8))
        find.typeText("Vesper")
        if app.keyboards.firstMatch.exists {
            XCTAssertLessThanOrEqual(find.frame.maxY, app.keyboards.firstMatch.frame.minY + 1)
        }
        capture("11 Find on page")
        button("find-done").tap()
        let next = page.links["Next page"]
        XCTAssertTrue(next.waitForExistence(timeout: 8))
        next.tap()
        XCTAssertTrue(page.staticTexts["Second page"].waitForExistence(timeout: 10))
        button("previous").tap()
        XCTAssertTrue(page.staticTexts["Vesper test page"].waitForExistence(timeout: 10))
        page.links["Save fixture"].tap()
        let confirmation = app.alerts.firstMatch
        XCTAssertTrue(confirmation.waitForExistence(timeout: 12))
        confirmation.buttons["Download"].tap()
        button("menu").tap()
        button("Downloads").tap()
        XCTAssertTrue(app.navigationBars["Downloads"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["fixture.txt"].waitForExistence(timeout: 10)
                      || app.buttons.matching(NSPredicate(format: "label CONTAINS 'fixture.txt'")).firstMatch.exists)
        capture("06 Downloads")
        button("panel-done").tap()
        button("new-tab").tap()
        button("all-tabs").tap()
        XCTAssertTrue(app.navigationBars["Open tabs"].waitForExistence(timeout: 8))
        capture("07 Tabs")
        app.segmentedControls.buttons["Private"].tap()
        XCTAssertTrue(app.navigationBars["Private tabs"].waitForExistence(timeout: 8))
        button("panel-done").tap()
        XCTAssertTrue(app.staticTexts["Private browsing"].waitForExistence(timeout: 8))
        capture("08 Private")
        visit("http://127.0.0.1:18421/private-marker")
        XCTAssertTrue(app.webViews.firstMatch.staticTexts["Private page"].waitForExistence(timeout: 12))
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 6) || app.state == .runningBackgroundSuspended)
        app.terminate()
        app.launch()
        XCTAssertTrue(button("home-search").exists)
        XCTAssertFalse(app.staticTexts["Private browsing"].exists)
        XCTAssertTrue(button("Test site").exists)
        XCTAssertEqual(button("all-tabs").value as? String, "2")
        button("all-tabs").tap()
        button("close-tab").tap()
        button("panel-done").tap()
        XCTAssertEqual(button("all-tabs").value as? String, "1")
    }

    @MainActor func testTabletLayout() {
        intro()
        capture("09 iPad Home", landscape: true)
        button("new-tab").tap()
        XCTAssertEqual(button("all-tabs").value as? String, "2")
        button("all-tabs").tap()
        XCTAssertTrue(app.navigationBars["Open tabs"].waitForExistence(timeout: 6))
        capture("10 iPad Tabs")
        button("panel-done").tap()
        button("customize-home").tap()
        let restore = app.switches["resume-switch"].firstMatch
        XCTAssertTrue(restore.waitForExistence(timeout: 8))
        restore.coordinate(withNormalizedOffset: CGVector(dx: 0.94, dy: 0.5)).tap()
        button("panel-done").tap()
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 8) || app.state == .runningBackgroundSuspended)
        app.terminate()
        app.launch()
        XCTAssertTrue(button("home-search").exists)
        XCTAssertEqual(button("all-tabs").value as? String, "1")
    }
}
