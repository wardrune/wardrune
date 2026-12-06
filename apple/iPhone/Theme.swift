import SwiftUI

/// iPhone counterpart of the TUI's `src/ui/theme.ts`: the same small vocabulary
/// (charcoal ground, rune-yellow accent, gray labels) carried by native controls.
enum Theme {
    /// Matches the app icon background.
    static let background = Color(red: 0x14 / 255, green: 0x16 / 255, blue: 0x1C / 255)
    static let surface = Color(red: 0x1D / 255, green: 0x20 / 255, blue: 0x28 / 255)
    static let hairline = Color.white.opacity(0.09)
    /// Matches the app icon rune and the TUI's `theme.accent`.
    static let accent = Color(red: 0xF5 / 255, green: 0xC5 / 255, blue: 0x42 / 255)
    static let label = Color(white: 0.58)
    static let danger = Color(red: 1, green: 0.45, blue: 0.42)
    static let success = Color(red: 0.45, green: 0.85, blue: 0.56)
}

/// The TUI header rune ᛉ, drawn with the app icon's geometry.
struct RuneMark: View {
    var size: CGFloat = 24
    var color: Color = Theme.accent

    var body: some View {
        RuneShape()
            .stroke(color, style: StrokeStyle(lineWidth: size * 0.15, lineCap: .round, lineJoin: .round))
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

private struct RuneShape: Shape {
    func path(in rect: CGRect) -> Path {
        // AppIcon.svg: stem 232→792, arms from 312/712 meeting the stem at 512 (a 560-unit span).
        let unit = min(rect.width, rect.height) / 560
        let x = rect.midX
        let top = rect.midY - 280 * unit
        var path = Path()
        path.move(to: CGPoint(x: x, y: top))
        path.addLine(to: CGPoint(x: x, y: top + 560 * unit))
        path.move(to: CGPoint(x: x - 200 * unit, y: top + 40 * unit))
        path.addLine(to: CGPoint(x: x, y: top + 280 * unit))
        path.addLine(to: CGPoint(x: x + 200 * unit, y: top + 40 * unit))
        return path
    }
}

/// Rune plus the tracked wordmark, the TUI's `ᛉ WARDRUNE` header.
struct BrandMark: View {
    var body: some View {
        HStack(spacing: 8) {
            RuneMark(size: 16)
            Text("WARDRUNE")
                .font(.subheadline.weight(.heavy))
                .tracking(3)
                .foregroundStyle(Theme.accent)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Wardrune")
        .accessibilityAddTraits(.isHeader)
    }
}

/// Small uppercase label, the TUI's dim field and section labels.
struct SectionLabel: View {
    let title: String
    var trailing: String?

    var body: some View {
        HStack {
            Text(title)
            Spacer()
            if let trailing { Text(trailing).monospacedDigit() }
        }
        .font(.caption.weight(.semibold))
        .textCase(.uppercase)
        .tracking(1.2)
        .foregroundStyle(Theme.label)
    }
}

/// One labeled value inside a card.
struct FieldRow<Value: View>: View {
    let label: String
    let value: Value

    init(_ label: String, @ViewBuilder value: () -> Value) {
        self.label = label
        self.value = value()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label)
                .font(.caption2.weight(.semibold))
                .textCase(.uppercase)
                .tracking(1.2)
                .foregroundStyle(Theme.label)
            value
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .accessibilityElement(children: .combine)
    }
}

extension FieldRow where Value == Text {
    init(_ label: String, text: String) {
        self.init(label) { Text(text) }
    }
}

/// First letter of an entry name on a soft accent tile.
struct Monogram: View {
    let name: String
    var size: CGFloat = 36

    var body: some View {
        Text(name.first.map { String($0).uppercased() } ?? "•")
            .font(.system(size: size * 0.45, weight: .bold, design: .rounded))
            .foregroundStyle(Theme.accent)
            .frame(width: size, height: size)
            .background(Theme.accent.opacity(0.12), in: .rect(cornerRadius: size * 0.28))
            .accessibilityHidden(true)
    }
}

/// Rounded surface with a hairline border, the TUI's round-bordered card.
private struct CardModifier: ViewModifier {
    let padding: CGFloat

    func body(content: Content) -> some View {
        content
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: .rect(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Theme.hairline))
    }
}

extension View {
    func card(padding: CGFloat = 16) -> some View {
        modifier(CardModifier(padding: padding))
    }

    /// Charcoal ground and nav bar for every screen.
    func wardruneScreen() -> some View {
        background(Theme.background.ignoresSafeArea())
            .toolbarBackground(Theme.background, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
    }
}

struct AccentButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(Theme.background)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(
                Theme.accent.opacity(isEnabled ? (configuration.isPressed ? 0.75 : 1) : 0.45),
                in: .rect(cornerRadius: 14)
            )
    }
}

struct SecondaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(Theme.accent)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(Theme.surface.opacity(configuration.isPressed ? 0.6 : 1), in: .rect(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.hairline))
    }
}

/// Short confirmation, the TUI's green `✓ popup` line.
struct Toast: View {
    let text: String

    var body: some View {
        Label(text, systemImage: "checkmark")
            .font(.subheadline.weight(.medium))
            .foregroundStyle(Theme.success)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(Theme.surface, in: .capsule)
            .overlay(Capsule().strokeBorder(Theme.hairline))
    }
}
