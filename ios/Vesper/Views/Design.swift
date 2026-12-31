import ImageIO
import SwiftUI

extension Theme {
    var surface: Color {
        switch self {
        case .lake: return Color(rgb: 0x182b2d)
        case .peak: return Color(rgb: 0x362f27)
        case .pine: return Color(rgb: 0x19302c)
        case .slate: return Color(rgb: 0x202c36)
        case .graphite: return Color(rgb: 0x1e2021)
        case .clay: return Color(rgb: 0x3b2b26)
        case .paper: return Color(rgb: 0xf0efe9)
        }
    }

    var accent: Color {
        switch self {
        case .lake, .pine: return Color(rgb: 0xb8eddb)
        case .peak, .clay: return Color(rgb: 0xffd5ab)
        case .slate: return Color(rgb: 0xbadcf6)
        case .graphite: return Color(rgb: 0xe7eeed)
        case .paper: return Color(rgb: 0x1f6555)
        }
    }

    var scheme: ColorScheme { self == .paper ? .light : .dark }
}

extension Color {
    init(rgb: Int) {
        self.init(.sRGB, red: Double((rgb >> 16) & 255) / 255,
                  green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
    }
}

extension Browser {
    var theme: Theme { isPrivate ? .graphite : library.theme }
}

struct MotionKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    var vesperStill: Bool {
        get { self[MotionKey.self] }
        set { self[MotionKey.self] = newValue }
    }
}

extension Animation {
    static let vesper = Animation.spring(response: 0.35, dampingFraction: 0.86)
    static let settle = Animation.timingCurve(0.18, 0.81, 0.25, 1, duration: 0.32)
}

struct Mark: View {
    var size: CGFloat = 38
    var body: some View {
        Image("LaunchMark").resizable().scaledToFit()
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

// The photographs are shared, loose JPEG resources, outside Assets.car. Resolve
// the extension explicitly. Decode off the UI thread and share small versions
// between all the tab cards instead of retaining a full-size bitmap per card.
private actor Landscapes {
    static let shared = Landscapes()
    private let cache = NSCache<NSString, CGImage>()

    private init() { cache.totalCostLimit = 28 * 1024 * 1024 }

    func image(_ name: String, preview: Bool) -> CGImage? {
        let pixels = preview ? 560 : 2560
        let key = "\(name)-\(pixels)" as NSString
        if let result = cache.object(forKey: key) { return result }
        guard let file = Bundle.main.url(forResource: name, withExtension: "jpg"),
              let source = CGImageSourceCreateWithURL(file as CFURL, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: pixels,
            kCGImageSourceShouldCacheImmediately: true
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        cache.setObject(image, forKey: key, cost: image.bytesPerRow * image.height)
        return image
    }
}

struct Backdrop: View {
    let theme: Theme
    var shade = 0.30
    var preview = false
    @State private var bitmap: CGImage?

    var body: some View {
        GeometryReader { proxy in
            ZStack {
                theme.surface
                if theme.landscape != nil, let bitmap {
                    Image(decorative: bitmap, scale: 1).resizable().scaledToFill()
                        .frame(width: proxy.size.width, height: proxy.size.height)
                        .clipped()
                        .overlay(.black.opacity(shade))
                        .overlay(alignment: .top) {
                            if !preview {
                                LinearGradient(colors: [.black.opacity(0.33), .clear],
                                               startPoint: .top, endPoint: .bottom)
                                    .frame(height: min(185, proxy.size.height * 0.26))
                            }
                        }
                }
            }
        }
        .task(id: theme) {
            guard let name = theme.landscape else { bitmap = nil; return }
            let result = await Landscapes.shared.image(name, preview: preview)
            if !Task.isCancelled { bitmap = result }
        }
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

private struct Frosted<S: InsettableShape>: ViewModifier {
    let shape: S
    let strong: Bool
    @Environment(\.accessibilityReduceTransparency) private var opaque
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let color = scheme == .dark ? Color(rgb: 0x171d1e) : Color(rgb: 0xfafaf8)
        return content
            .background {
                Group {
                    if opaque {
                        shape.fill(color)
                    } else if #available(iOS 26, *) {
                        shape.fill(.clear)
                            .glassEffect(.regular.tint(color.opacity(strong ? 0.56 : 0.25)), in: shape)
                    } else {
                        shape.fill(.regularMaterial)
                            .overlay { shape.fill(color.opacity(strong ? 0.56 : 0.18)) }
                            .overlay { shape.strokeBorder(.primary.opacity(0.12), lineWidth: 0.7) }
                    }
                }
                .shadow(color: .black.opacity(scheme == .dark ? 0.14 : 0.06), radius: 11, y: 4)
            }
            .contentShape(shape)
    }
}

extension View {
    func frost<S: InsettableShape>(_ shape: S, strong: Bool = false) -> some View {
        modifier(Frosted(shape: shape, strong: strong))
    }
}

struct Press: ButtonStyle {
    @Environment(\.vesperStill) private var still
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(enabled ? (configuration.isPressed ? 0.70 : 1) : 0.35)
            .scaleEffect(still || !configuration.isPressed ? 1 : 0.94)
            .animation(still ? nil : .spring(response: 0.22, dampingFraction: 0.77), value: configuration.isPressed)
    }
}

struct SymbolButton: View {
    let icon: String
    let title: String
    var font: Font = .system(size: 18, weight: .medium)
    var action: () -> Void
    init(_ icon: String, _ title: String, font: Font = .system(size: 18, weight: .medium),
         action: @escaping () -> Void) {
        self.icon = icon
        self.title = title
        self.font = font
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Image(systemName: icon).font(font)
                .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(Press())
        .accessibilityLabel(title)
    }
}

struct LinkIcon: View {
    let link: Link?
    var size: CGFloat = 23
    @Environment(\.colorScheme) var scheme
    var body: some View {
        Group {
            if let link, let art = link.artwork {
                if art == "WikipediaMark" {
                    Image(art).resizable().scaledToFit().padding(size * 0.12)
                        .background(.white.opacity(0.85), in: Circle())
                } else if art == "GithubMark" && scheme == .light {
                    Image(art).resizable().renderingMode(.template).scaledToFit().foregroundStyle(.black)
                } else {
                    Image(art).resizable().scaledToFit()
                }
            } else if let link {
                Text(String(Address.domain(link.url).prefix(1)).uppercased())
                    .font(.system(size: size * 0.72, weight: .semibold, design: .rounded))
            } else {
                Image(systemName: "globe").resizable().scaledToFit().foregroundStyle(.secondary)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

struct LinkRow: View {
    let link: Link
    var detail: String? = nil
    var body: some View {
        HStack(spacing: 13) {
            LinkIcon(link: link, size: 20)
                .frame(width: 38, height: 38).background(.primary.opacity(0.07), in: RoundedRectangle(cornerRadius: 12))
            VStack(alignment: .leading, spacing: 3) {
                Text(link.title).font(.body).foregroundStyle(.primary).lineLimit(1)
                Text(detail ?? Address.domain(link.url)).font(.caption).foregroundStyle(.secondary)
                    .lineLimit(1).truncationMode(.middle)
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
    }
}
