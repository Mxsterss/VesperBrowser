import SwiftUI

struct SettingsView: View {
    @Environment(Browser.self) private var browser
    @Environment(\.vesperStill) private var still
    @State private var confirming: ClearAction?

    enum ClearAction: String, Identifiable {
        case history = "Clear history?", data = "Close all tabs and clear website data?"
        var id: String { rawValue }
        var detail: String {
            switch self {
            case .history: return "This removes visits and recently closed tabs. Open tabs and bookmarks stay in place."
            case .data: return "Vesper will close regular and private tabs and delete history, cookies and cached website data. This signs you out of websites. Bookmarks, shortcuts and downloaded files stay in place."
            }
        }
    }

    private func setting<V>(_ path: WritableKeyPath<Library, V>) -> Binding<V> {
        Binding(get: { browser.library[keyPath: path] }, set: {
            browser.library[keyPath: path] = $0
            browser.changed()
        })
    }

    var body: some View {
        List {
            Section {
                appearance
                if browser.library.theme.landscape != nil {
                    HStack(spacing: 12) {
                        Image(systemName: "sun.max").foregroundStyle(.secondary)
                        Slider(value: setting(\.shade), in: 0.1...0.75, step: 0.01)
                            .accessibilityLabel("Background shade")
                        Image(systemName: "moon").foregroundStyle(.secondary)
                    }
                }
                Toggle("Show clock on Home", isOn: setting(\.clock))
                    .accessibilityIdentifier("clock-switch")
                Toggle("Reduce motion", isOn: setting(\.reduceMotion))
                    .accessibilityIdentifier("motion-switch")
            } header: {
                Text("Appearance")
            } footer: {
                if browser.isPrivate { Text("Private tabs always use a dark, plain background.") }
                else { Text("Vesper also respects Reduce Motion and Reduce Transparency in iOS.") }
            }
            Section {
                Picker("Search engine", selection: setting(\.engine)) {
                    ForEach(SearchEngine.allCases) { engine in Text(engine.rawValue).tag(engine) }
                }
                Toggle("Reopen tabs at launch", isOn: setting(\.resume))
                    .accessibilityIdentifier("resume-switch")
            } header: {
                Text("Browsing")
            } footer: {
                Text("Only the selected tab loads when Vesper starts. Private tabs are never saved. Turn this off to start on Home.")
            }
            Section {
                Toggle("Remember history", isOn: setting(\.rememberHistory))
                Button("Clear History", role: .destructive) { confirming = .history }
                Button("Clear History and Website Data", role: .destructive) { confirming = .data }
                    .disabled(!browser.transfers.active.isEmpty)
            } header: {
                Text("Privacy")
            } footer: {
                if browser.transfers.active.isEmpty {
                    Text("Suggestions come from your device. A search goes to your chosen engine only when you submit it. Private browsing uses a separate temporary WebKit store.")
                } else {
                    Text("Wait for active downloads to finish before clearing website data.")
                }
            }
            Section {
                HStack(spacing: 13) {
                    Mark(size: 32).frame(width: 50, height: 50)
                        .background(Color(rgb: 0x263834), in: RoundedRectangle(cornerRadius: 13))
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Vesper").font(.headline)
                        Text("Version \(version) · WebKit").font(.subheadline).foregroundStyle(.secondary)
                    }
                }
                NavigationLink("Local diagnostics") { DiagnosticsInfo() }
                NavigationLink("Credits") { Credits() }
            }
        }
        .navigationTitle("Settings")
        .disabled(browser.clearing)
        .overlay {
            if browser.clearing {
                ProgressView("Clearing website data…").padding(24).background(.thickMaterial, in: RoundedRectangle(cornerRadius: 20))
            }
        }
        .alert(confirming?.rawValue ?? "Clear?", isPresented: Binding(get: { confirming != nil },
                         set: { if !$0 { confirming = nil } }), presenting: confirming) { action in
            Button("Cancel", role: .cancel) {}
            Button("Clear", role: .destructive) {
                switch action {
                case .history: browser.clearHistory()
                case .data: Task { await browser.clearSiteData() }
                }
            }
        } message: { action in Text(action.detail) }
        .onDisappear { browser.saveNow() }
    }

    private var version: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "" }

    private var appearance: some View {
        ScrollViewReader { reader in
            ScrollView(.horizontal) {
                HStack(spacing: 12) {
                    ForEach(Theme.allCases) { item in
                        let selected = browser.library.theme == item
                        Button {
                            withAnimation(still ? nil : .vesper) { browser.library.theme = item }
                            browser.changed()
                            if !browser.isPrivate { CrashAtlasLocalRecorder.shared.record(.ui, .themeChanged) }
                        } label: {
                            VStack(spacing: 9) {
                                ZStack {
                                    Backdrop(theme: item, shade: browser.library.shade, preview: true)
                                    VStack(spacing: 6) {
                                        Capsule().fill(.white.opacity(0.8)).frame(width: 66, height: 11)
                                            .overlay { Capsule().fill(.black.opacity(0.2)).frame(width: 32, height: 2) }
                                        HStack(spacing: 4) {
                                            ForEach(0..<4) { _ in
                                                RoundedRectangle(cornerRadius: 3).fill(.white.opacity(0.65)).frame(width: 10, height: 10)
                                            }
                                        }
                                    }
                                }
                                .frame(width: 94, height: 110)
                                .clipShape(RoundedRectangle(cornerRadius: 16))
                                .overlay(alignment: .topTrailing) {
                                    if selected {
                                        Image(systemName: "checkmark.circle.fill")
                                            .symbolRenderingMode(.palette)
                                            .foregroundStyle(browser.theme.surface, browser.theme.accent)
                                            .padding(7)
                                            .transition(.scale.combined(with: .opacity))
                                    }
                                }
                                .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(
                                    selected ? browser.theme.accent : .primary.opacity(0.12), lineWidth: selected ? 2 : 1)
                                }
                                Text(item.rawValue)
                                    .font(.caption.weight(selected ? .semibold : .regular))
                                    .foregroundStyle(selected ? .primary : .secondary)
                            }
                        }
                        .buttonStyle(Press())
                        .id(item)
                        .accessibilityLabel(item.rawValue)
                        .accessibilityIdentifier("theme-\(item.rawValue)")
                        .accessibilityAddTraits(selected ? .isSelected : [])
                    }
                }.padding(.vertical, 6)
            }
            .scrollIndicators(.hidden)
            .onAppear { reader.scrollTo(browser.library.theme, anchor: .center) }
        }
    }
}

private struct DiagnosticsInfo: View {
    var body: some View {
        List {
            Section("On this device") {
                Text("Vesper records a short timeline of app events and error codes in Files. It never uploads these reports.")
                Text("The timeline leaves out addresses, page content, search text, passwords, private navigation and form entries.")
                Text("Vesper keeps at most five sessions. Each has up to three 4 MB log files.")
            }
            Section("After a problem") {
                Text("Open Files → Browse → On My iPhone or iPad → Vesper → CrashAtlas. Choose the most recent folder from the time of the issue.")
                Text("Review the files before sharing them. Apple’s separate crash report may include a native stack if the app crashed.")
            }
        }.navigationTitle("Local diagnostics")
    }
}

private struct Credits: View {
    var body: some View {
        List {
            Section("Vesper") {
                Text("Vesper contributors · MIT License")
                Text("Vesper uses Apple’s WebKit on iPhone and iPad.")
            }
            Section("Landscapes") {
                Text("Lake Braies by Luca Bravo. Unsplash License.")
                Text("The Rocky Mountains, Lander’s Peak (1863) by Albert Bierstadt. The Metropolitan Museum of Art, New York. Open Access, public domain.")
            }
            Section("Site icons") {
                Text("Shortcut icons identify their respective sites. The marks belong to their owners.")
            }
        }.navigationTitle("Credits")
    }
}
