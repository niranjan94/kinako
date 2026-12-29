# iroh's own Swift package as a pod. React Native builds each pod that has a Swift package into one
# shared folder, where the module maps of two such pods, this and ClerkExpo, collide.
Pod::Spec.new do |s|
  # The host's iroh is packages/iroh; keep both on one release.
  s.name = 'IrohLib'
  s.version = '2.0.0'
  s.summary = 'Swift bindings for iroh.'
  s.homepage = 'https://github.com/n0-computer/iroh-ffi'
  s.license = { :type => 'MIT OR Apache-2.0' }
  s.author = 'n0-computer'
  s.platform = :ios, '18.0'
  s.swift_version = '5.9'
  s.source = { :git => 'https://github.com/n0-computer/iroh-ffi.git', :tag => "v#{s.version}" }
  # `releaseChecksum` in the tag's Package.swift.
  s.prepare_command = <<-SH
    set -e
    curl -fsSLo iroh.zip https://github.com/n0-computer/iroh-ffi/releases/download/v#{s.version}/IrohLib.xcframework.zip
    echo '7efda4522c6a8b527a3a9f98520b0dedadde132f601947aa9c7d2bf16acf17ad  iroh.zip' | shasum -a 256 -c -
    unzip -q iroh.zip && rm iroh.zip
  SH
  s.static_framework = true
  s.source_files = 'IrohLib/Sources/IrohLib/*.swift'
  s.vendored_frameworks = 'Iroh.xcframework'
  s.frameworks = 'SystemConfiguration', 'Network'
  s.libraries = 'resolv'
end
