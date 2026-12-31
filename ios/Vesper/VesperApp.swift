import SwiftUI
import WebKit

@main @MainActor
struct VesperApp: App {
    @State private var browser: Browser
    @Environment(\.scenePhase) private var phase

    init() {
        let recorder = CrashAtlasLocalRecorder.shared
        recorder.start()
        recorder.observeLifecycle()
        recorder.record(.app, .launch)
        _browser = State(initialValue: Browser())
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(browser)
                .preferredColorScheme(browser.showWelcome ? .dark : browser.theme.scheme)
                .tint(browser.showWelcome ? Color.white : browser.theme.accent)
                .onChange(of: phase) { _, state in
                    if state == .background { browser.saveNow(flush: true) }
                    if state == .active, browser.panel == .downloads { browser.transfers.refresh() }
                }
                .onReceive(NotificationCenter.default.publisher(for: UIApplication.didReceiveMemoryWarningNotification)) { _ in
                    browser.handleMemoryPressure()
                }
        }
    }
}

struct RootView: View {
    @Environment(Browser.self) private var browser
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Environment(\.scenePhase) private var phase
    private var still: Bool { reduced || browser.library.reduceMotion }

    var body: some View {
        @Bindable var state = browser
        @Bindable var transfers = browser.transfers
        return ZStack {
            browser.theme.surface.ignoresSafeArea()
            if browser.showWelcome {
                WelcomeView().transition(.opacity).zIndex(2)
            } else {
                BrowserView()
                    .transition(still ? .identity : .opacity.combined(with: .scale(scale: 0.985)))
            }

            if let notice = browser.notice, browser.panel == nil {
                VStack {
                    Label(notice.title, systemImage: notice.icon)
                        .font(.subheadline.weight(.medium))
                        .padding(.horizontal, 18).padding(.vertical, 12)
                        .frost(Capsule(), strong: true)
                    Spacer()
                }
                .padding(.top, 14)
                .id(notice.id)
                .allowsHitTesting(false)
                .transition(still ? .opacity : .move(edge: .top).combined(with: .opacity))
                .zIndex(3)
            }
            if browser.libraryError {
                VStack {
                    Label("Local library unavailable. Changes won’t be saved.", systemImage: "exclamationmark.triangle")
                        .padding(10).font(.footnote.weight(.medium)).background(.regularMaterial, in: Capsule())
                    Spacer()
                }
                .allowsHitTesting(false)
                .zIndex(4)
            }
            if browser.isPrivate && phase != .active {
                Color.black.ignoresSafeArea().overlay { Mark() }.zIndex(6)
                    .transition(.identity)
            }
        }
        .animation(still ? nil : .vesper, value: browser.notice?.id)
        .animation(still ? nil : .settle, value: browser.showWelcome)
        .sheet(item: $state.panel) { panel in
            PanelView(panel: panel)
                .presentationDragIndicator(.visible)
                .presentationBackground(.regularMaterial)
                .preferredColorScheme(browser.theme.scheme)
                .overlay {
                    if browser.isPrivate && phase != .active {
                        Color.black.ignoresSafeArea().overlay { Mark() }
                    }
                }
        }
        .alert("Save this file?", isPresented: $transfers.asking, presenting: transfers.request) { _ in
            Button("Cancel", role: .cancel) { transfers.answer(false) }
            Button("Download") { transfers.answer(true) }
        } message: { item in
            let note = item.privateMode ? "\n\nThis file will remain in Files after you close private tabs." : ""
            Text(item.name + "\nFiles → On My iPhone or iPad → Vesper → Downloads" + note)
        }
        .alert("Download", isPresented: Binding(get: { transfers.errorMessage != nil }, set: {
            if !$0 { transfers.errorMessage = nil }
        })) {
            Button("OK") { transfers.errorMessage = nil }
        } message: { Text(transfers.errorMessage ?? "") }
        .environment(\.vesperStill, still)
    }
}

private struct WelcomeView: View {
    @Environment(Browser.self) private var browser
    @Environment(\.vesperStill) private var still
    @State private var phase = 0

    var body: some View {
        GeometryReader { proxy in
            let compact = proxy.size.height < 500
            let ready = phase >= 3
            ZStack {
                Color.black.ignoresSafeArea()
                Backdrop(theme: .peak, shade: 0.24)
                    .ignoresSafeArea()
                    .overlay(alignment: .bottom) {
                        LinearGradient(colors: [.clear, .black.opacity(0.7)], startPoint: .top, endPoint: .bottom)
                            .ignoresSafeArea()
                    }
                    .opacity(phase > 1 ? 1 : 0)
                Mark(size: 36)
                    .scaleEffect(still ? 1 : phase == 1 ? 1.24 : 1)
                    .offset(y: phase >= 2 ? -(compact ? 82 : 100) : 0)
                VStack(spacing: compact ? 3 : 7) {
                    Text("Welcome to")
                        .font(.system(.title3, design: .serif))
                    Text("Vesper")
                        .font(.system(size: min(94, proxy.size.width * 0.21, proxy.size.height * 0.18), design: .serif))
                        .italic().tracking(-3)
                        .minimumScaleFactor(0.75)
                        .lineLimit(1)
                }
                .foregroundStyle(.white)
                .shadow(color: .black.opacity(0.22), radius: 15, y: 3)
                .offset(y: ready || still ? 0 : 14)
                .opacity(ready ? 1 : 0)
                VStack {
                    Spacer()
                    Button(action: browser.finishWelcome) {
                        HStack(spacing: 20) {
                            Text("Get started")
                            Image(systemName: "arrow.right")
                        }
                        .font(.body.weight(.medium))
                        .foregroundStyle(Color(rgb: 0x18211e))
                        .padding(.horizontal, 25).padding(.vertical, compact ? 12 : 17)
                        .background(Color(rgb: 0xfffcf4), in: Capsule())
                    }
                    .buttonStyle(Press())
                    .accessibilityIdentifier("get-started")
                    .disabled(!ready)
                    .opacity(ready ? 1 : 0)
                    .offset(y: ready || still ? 0 : 14)
                }
                .padding(.bottom, compact ? 8 : max(35, proxy.size.height * 0.10))
                if !ready {
                    VStack {
                        HStack {
                            Spacer()
                            Button("Skip", action: browser.finishWelcome)
                                .font(.subheadline).buttonStyle(.plain)
                                .foregroundStyle(.white.opacity(0.88)).padding()
                        }
                        Spacer()
                    }
                    .opacity(phase >= 1 ? 1 : 0)
                }
            }
        }
        .statusBarHidden()
        .task {
            CrashAtlasLocalRecorder.shared.record(.app, .welcomeOpened)
            if still { phase = 3; return }
            do {
                try await Task.sleep(for: .milliseconds(1300))
                withAnimation(.easeInOut(duration: 1.1)) { phase = 1 }
                try await Task.sleep(for: .milliseconds(1000))
                withAnimation(.easeInOut(duration: 1.5)) { phase = 2 }
                try await Task.sleep(for: .milliseconds(980))
                withAnimation(.easeOut(duration: 0.8)) { phase = 3 }
            } catch { }
        }
    }
}
