// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "CapApp-SPM",
    platforms: [.iOS(.v16)],
    products: [.library(name: "CapApp-SPM", targets: ["CapApp-SPM"])],
    dependencies: [
        .package(name: "capacitor-ios", path: "../../node_modules/@capacitor/ios"),
        .package(url: "https://github.com/google/GoogleSignIn-iOS.git", exact: "10.1.0")
    ],
    targets: [
        .target(name: "CapApp-SPM", dependencies: [
            .product(name: "Capacitor", package: "capacitor-ios"),
            .product(name: "GoogleSignIn", package: "GoogleSignIn-iOS")
        ])
    ]
)
