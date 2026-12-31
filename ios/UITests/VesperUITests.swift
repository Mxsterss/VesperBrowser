import XCTest

final class VesperUITests: XCTestCase {
    let app = XCUIApplication()

    @MainActor private func capture(_ name: String) {
        let photo = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        photo.name = name
        photo.lifetime = .keepAlways
        add(photo)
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
            capture("01 Welcome")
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
        capture("02 Home")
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
        button("page-domain").tap()
        let input = app.textFields["address-input"]
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        XCTAssertTrue((input.value as? String)?.contains("/start?tab=fixture") == true)
        capture("05 Expanded address")
        button("cancel-search").tap()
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
        capture("09 iPad Home")
        button("new-tab").tap()
        XCTAssertEqual(button("all-tabs").value as? String, "2")
        button("all-tabs").tap()
        XCTAssertTrue(app.navigationBars["Open tabs"].waitForExistence(timeout: 6))
        capture("10 iPad Tabs")
    }
}
