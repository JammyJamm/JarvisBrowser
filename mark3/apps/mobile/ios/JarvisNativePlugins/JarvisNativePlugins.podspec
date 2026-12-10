Pod::Spec.new do |s|
  s.name             = 'JarvisNativePlugins'
  s.version          = '1.0.0'
  s.summary          = 'Native WKWebView multi-tab engine, Keychain secure storage, network and verified bundle updater for Jarvis Browser.'
  s.description      = 'Local Capacitor plugin pod providing WKWebView tab management, Keychain storage, network inspection, and SHA-256 verified web bundle staging.'
  s.homepage         = 'https://github.com/JammyJamm/JarvisBrowser'
  s.license          = 'MIT'
  s.author           = { 'Jarvis Browser' => 'dev@jarvis.browser' }
  s.source           = { :path => '.' }
  s.source_files     = 'Sources/**/*.swift'
  s.ios.deployment_target = '14.0'
  s.swift_version    = '5.0'
  s.dependency 'Capacitor'
  s.dependency 'ZIPFoundation', '~> 0.9'
  s.frameworks = 'WebKit', 'Security', 'Network', 'NetworkExtension', 'CryptoKit'
end
