import CoreImage
import CoreImage.CIFilterBuiltins
import SwiftUI

struct QRCode: View {
    private static let context = CIContext()
    private let image: CGImage
    let label: String

    init?(_ text: String, label: String) {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage,
              let image = Self.context.createCGImage(output, from: output.extent)
        else { return nil }
        self.image = image
        self.label = label
    }

    var body: some View {
        GeometryReader { geometry in
            let side = min(geometry.size.width, geometry.size.height)
            let modules = CGFloat(image.width)
            let codeSide = side * modules / (modules + 8)
            Image(decorative: image, scale: 1)
                .interpolation(.none)
                .resizable()
                .frame(width: codeSide, height: codeSide)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(.white)
        }
        .aspectRatio(1, contentMode: .fit)
        .accessibilityLabel(label)
    }
}
