Pod::Spec.new do |s|
  s.name = 'T3Iroh'
  s.version = '1.0.0'
  s.summary = 'Reaches iroh hosts through loopback ports.'
  s.description = 'Dials an environment by its iroh ID and carries the app\'s HTTP and WebSocket traffic to it.'
  s.author = 'T3 Tools'
  s.homepage = 'https://t3tools.com'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  # The host's iroh is packages/iroh; keep both on one release.
  spm_dependency(s,
    url: 'https://github.com/n0-computer/iroh-ffi',
    requirement: { kind: 'exactVersion', version: '2.0.0' },
    products: ['IrohLib']
  )
end
