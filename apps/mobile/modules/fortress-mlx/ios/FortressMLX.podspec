# MLX models for The Fortress (M6b). MLX is published only as a Swift package, which a pod cannot
# depend on, so the MLX code itself lives in the app target (../app/FortressMLXEngineImpl.swift,
# added with the Swift packages by plugins/with-mlx.js). This pod is the Expo module: it finds that
# engine at run time through the FortressMLXEngine protocol and passes requests and events.
Pod::Spec.new do |s|
  s.name           = 'FortressMLX'
  s.version        = '0.6.0'
  s.summary        = 'MLX on-device models for The Fortress'
  s.description    = 'Status, streaming generation and cancellation for MLX models, and keeping model files out of backups.'
  s.license        = { :type => 'Private', :text => 'Part of The Fortress.' }
  s.author         = 'The Fortress'
  s.homepage       = 'https://github.com/Triumph8/The-Fortress'
  s.platforms      = { :ios => '17.0' }
  s.swift_version  = '5.9'
  s.source         = { :git => 'https://github.com/Triumph8/The-Fortress.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.source_files = ['FortressMLXModule.swift']
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
