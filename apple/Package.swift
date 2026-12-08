// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "WardruneApple",
    platforms: [.macOS(.v14), .iOS(.v17)],
    targets: [
        .target(name: "WardruneCore", path: "Shared"),
        .testTarget(
            name: "WardruneCoreTests", dependencies: ["WardruneCore"], path: "Tests",
            resources: [.copy("Fixtures")]
        )
    ]
)
