import SwiftUI

struct HomeView: View {
    @Environment(Browser.self) private var browser
    @Environment(\.vesperStill) private var still
    @Environment(\.verticalSizeClass) private var height
    let field: Namespace.ID
    let isSource: Bool

    var body: some View {
        GeometryReader { proxy in
            let compact = height == .compact || proxy.size.height < 500
            let width = min(544, proxy.size.width - (compact ? 36 : 42))
            let perLine = width >= 300 ? 6 : 5
            let size = min(compact ? 44 : 52, (width - CGFloat(perLine - 1) * 9) / CGFloat(perLine))
            let columns = Array(repeating: GridItem(.fixed(size), spacing: 9), count: perLine)
            let links = browser.library.shortcuts
            ZStack(alignment: .top) {
                ScrollView {
                    VStack(spacing: compact ? 15 : 23) {
                        Spacer(minLength: 0)
                        if browser.library.clock && !compact && !browser.isPrivate {
                            TimelineView(.everyMinute) { tick in
                                VStack(spacing: 0) {
                                    Text(tick.date, style: .time)
                                        .font(.system(size: 62, weight: .light, design: .rounded))
                                        .monospacedDigit().minimumScaleFactor(0.7)
                                    Text(tick.date, format: .dateTime.weekday(.wide).month(.wide).day())
                                        .font(.subheadline.weight(.medium))
                                }
                                .shadow(color: .black.opacity(0.18), radius: 8)
                            }
                        }
                        if browser.isPrivate && !compact {
                            VStack(spacing: 9) {
                                Image(systemName: "lock.shield").font(.system(size: 38, weight: .light))
                                Text("Private browsing").font(.title2.weight(.medium))
                                Text("Private tabs stay out of history. Close them all to clear their website data.")
                                    .font(.subheadline).foregroundStyle(.secondary)
                                    .multilineTextAlignment(.center).frame(maxWidth: 330)
                            }
                            .padding(.bottom, 6)
                        }
                        if isSource {
                            Button(action: browser.startSearch) {
                                HStack(spacing: 11) {
                                    Mark(size: 22)
                                        .padding(3)
                                        .background(browser.theme == .paper ? Color(rgb: 0x263834) : .clear,
                                                    in: RoundedRectangle(cornerRadius: 7))
                                    Text("Search \(browser.library.engine.rawValue) or enter address")
                                        .font(.subheadline.weight(.medium))
                                        .lineLimit(1).minimumScaleFactor(0.8)
                                        .foregroundStyle(.primary.opacity(0.87))
                                    Spacer(minLength: 0)
                                    Image(systemName: "magnifyingglass").font(.body.weight(.medium)).opacity(0.72)
                                }
                                .padding(.leading, 14).padding(.trailing, 19)
                                .frame(minHeight: 58)
                                .frost(RoundedRectangle(cornerRadius: 21, style: .continuous), strong: true)
                            }
                            .buttonStyle(Press())
                            .matchedGeometryEffect(id: "field", in: field)
                            .accessibilityLabel("Search or enter address")
                            .accessibilityIdentifier("home-search")
                        } else { Color.clear.frame(height: 58) }

                        if !browser.isPrivate {
                            LazyVGrid(columns: columns, spacing: 10) {
                                ForEach(Array(links.enumerated()), id: \.element.id) { index, link in
                                    Button { browser.go(link.url) } label: {
                                        LinkIcon(link: link, size: min(size * 0.48, 25))
                                            .frame(width: size, height: size)
                                            .frost(RoundedRectangle(cornerRadius: size * 0.32, style: .continuous))
                                    }
                                    .accessibilityLabel(link.title)
                                    .contextMenu {
                                        Button("Open in New Tab", systemImage: "plus.square") { browser.newTab(url: link.url) }
                                        Button("Open Privately", systemImage: "lock") { browser.newTab(url: link.url, privateMode: true) }
                                        Button("Edit", systemImage: "pencil") { browser.edit(link, shortcut: true) }
                                        if index > 0 {
                                            Button("Move Earlier", systemImage: "arrow.left") { move(link, by: -1) }
                                        }
                                        if index + 1 < links.count {
                                            Button("Move Later", systemImage: "arrow.right") { move(link, by: 1) }
                                        }
                                        Button("Remove", systemImage: "minus.circle", role: .destructive) {
                                            browser.library.shortcuts.removeAll { $0.id == link.id }
                                            browser.changed()
                                        }
                                    }
                                }
                                if links.count < Library.shortcutLimit {
                                    Button { browser.edit(nil, shortcut: true) } label: {
                                        Image(systemName: "plus").font(.body.weight(.medium))
                                            .frame(width: size, height: size)
                                            .frost(RoundedRectangle(cornerRadius: size * 0.32, style: .continuous))
                                    }
                                    .accessibilityLabel("Add shortcut")
                                    .accessibilityIdentifier("add-shortcut")
                                }
                            }
                            .buttonStyle(Press())
                            .animation(still ? nil : .vesper, value: links.map(\.id))
                        }
                        Spacer(minLength: 0)
                    }
                    .frame(width: width)
                    .padding(.top, compact ? 42 : 62)
                    .padding(.bottom, compact ? 6 : 40)
                    .frame(minHeight: proxy.size.height)
                    .frame(maxWidth: .infinity)
                }
                .scrollBounceBehavior(.basedOnSize)
                HStack {
                    if browser.isPrivate {
                        Button { browser.setPrivate(false) } label: {
                            Label("Private", systemImage: "lock.fill").font(.caption.weight(.medium))
                                .padding(.horizontal, 15).frame(height: 40).frost(Capsule())
                        }
                        .accessibilityLabel("Switch to regular tabs")
                    }
                    Spacer()
                    SymbolButton("slider.horizontal.3", "Customize Home", font: .body.weight(.medium)) {
                        browser.present(.settings)
                    }
                    .frost(Circle())
                    .accessibilityIdentifier("customize-home")
                }
                .padding(.horizontal, 19).padding(.top, 8)
            }
        }
        .onAppear {
            if !browser.isPrivate { CrashAtlasLocalRecorder.shared.record(.ui, .homeOpened) }
        }
    }

    private func move(_ link: Link, by shift: Int) {
        guard let index = browser.library.shortcuts.firstIndex(where: { $0.id == link.id }),
              browser.library.shortcuts.indices.contains(index + shift) else { return }
        browser.library.shortcuts.swapAt(index, index + shift)
        browser.changed()
    }
}

private struct AddressInput: UIViewRepresentable {
    final class FocusField: UITextField {
        private var focusedOnce = false
        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil, !focusedOnce else { return }
            focusedOnce = true
            DispatchQueue.main.async { [weak self] in
                guard let self, self.window != nil else { return }
                self.becomeFirstResponder()
                self.selectAll(nil)
            }
        }
    }
    @Binding var text: String
    let hint: String
    let submit: () -> Void
    final class Coordinator: NSObject, UITextFieldDelegate {
        var parent: AddressInput
        init(_ value: AddressInput) { parent = value }
        @objc func changed(_ sender: UITextField) { parent.text = sender.text ?? "" }
        func textFieldShouldReturn(_ textField: UITextField) -> Bool {
            parent.submit()
            return false
        }
    }
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIView(context: Context) -> UITextField {
        let field = FocusField()
        field.placeholder = hint
        field.accessibilityIdentifier = "address-input"
        field.accessibilityLabel = "Search or enter address"
        field.delegate = context.coordinator
        field.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .editingChanged)
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.smartDashesType = .no
        field.smartQuotesType = .no
        field.spellCheckingType = .no
        field.keyboardType = .webSearch
        field.returnKeyType = .go
        field.enablesReturnKeyAutomatically = true
        field.clearButtonMode = .whileEditing
        field.font = .preferredFont(forTextStyle: .body)
        field.adjustsFontForContentSizeCategory = true
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return field
    }
    func updateUIView(_ uiView: UITextField, context: Context) {
        context.coordinator.parent = self
        if uiView.text != text { uiView.text = text }
    }
    static func dismantleUIView(_ uiView: UITextField, coordinator: Coordinator) {
        uiView.resignFirstResponder()
    }
}

struct AddressView: View {
    @Environment(Browser.self) private var browser
    @State private var invalid = false
    let field: Namespace.ID
    private var draft: String { browser.searchDraft.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var matches: [BrowserTab] {
        guard !draft.isEmpty else { return [] }
        return Array(browser.tabs.filter {
            $0 !== browser.current && !$0.isHome
                && ($0.title.localizedCaseInsensitiveContains(draft) || $0.domain.localizedCaseInsensitiveContains(draft))
        }.prefix(3))
    }

    var body: some View {
        @Bindable var state = browser
        let results = browser.library.suggestions(draft, privateMode: browser.isPrivate)
        let type = Address.resolve(draft, engine: browser.library.engine)
        return VStack(spacing: 10) {
            HStack(spacing: 6) {
                HStack(spacing: 10) {
                    Image(systemName: browser.isPrivate ? "lock.fill" : "magnifyingglass").font(.callout)
                        .foregroundStyle(.secondary)
                    AddressInput(text: $state.searchDraft, hint: "Search or enter address", submit: submit)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, minHeight: 34)
                    if !draft.isEmpty {
                        Button(action: submit) {
                            Image(systemName: "arrow.up").font(.callout.bold())
                                .frame(width: 34, height: 34)
                                .foregroundStyle(browser.theme.surface)
                                .background(browser.theme.accent, in: Circle())
                                .padding(5).contentShape(Rectangle())
                        }
                        .accessibilityLabel("Go").accessibilityIdentifier("address-go")
                    }
                }
                .padding(.leading, 15).padding(.trailing, 6).padding(.vertical, 5).frame(minHeight: 54)
                .frost(RoundedRectangle(cornerRadius: 20), strong: true)
                .matchedGeometryEffect(id: "field", in: field)
                SymbolButton("xmark", "Cancel", font: .body.weight(.medium), action: browser.cancelSearch)
                    .accessibilityIdentifier("cancel-search")
            }
            if invalid {
                Text("Enter a web address or a search term.").font(.footnote).foregroundStyle(.secondary)
            }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 3) {
                    switch type {
                    case .search:
                        Button(action: submit) {
                            option("magnifyingglass", text: draft, subtitle: "Search \(browser.library.engine.rawValue)")
                        }
                    case .website(let url):
                        Button(action: submit) { option("arrow.right", text: url.absoluteString, subtitle: "Go to website") }
                    case .invalid: EmptyView()
                    }
                    ForEach(matches) { tab in
                        Button { browser.select(tab) } label: {
                            option("square.on.square", text: tab.label, subtitle: "Switch to tab · " + tab.domain)
                        }
                    }
                    ForEach(results) { result in
                        HStack(spacing: 0) {
                            Button { browser.go(result.url) } label: { LinkRow(link: result).padding(.vertical, 7) }
                            SymbolButton("arrow.up.left", "Fill address", font: .footnote.weight(.semibold)) {
                                browser.searchDraft = result.url.absoluteString
                            }.foregroundStyle(.secondary)
                        }
                    }
                }
                .padding(.horizontal, 10)
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
        }
        .buttonStyle(.plain)
        .onChange(of: browser.searchDraft) { invalid = false }
        .padding(.horizontal, 14).padding(.top, 12)
        .frame(maxWidth: 720).frame(maxWidth: .infinity)
        .background { Rectangle().fill(.thickMaterial).ignoresSafeArea() }
    }

    func option(_ icon: String, text: String, subtitle: String) -> some View {
        HStack(spacing: 13) {
            Image(systemName: icon).frame(width: 38, height: 38)
                .background(.primary.opacity(0.08), in: RoundedRectangle(cornerRadius: 12))
            VStack(alignment: .leading, spacing: 3) {
                Text(text).font(.body).lineLimit(1).truncationMode(.middle)
                Text(subtitle).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
        }
        .padding(.vertical, 8).contentShape(Rectangle())
    }

    func submit() { invalid = !browser.submit() }
}
