# On-device images for The Fortress (D23). Apple's Stable Diffusion code is published only as a
# Swift package, which a pod cannot depend on, so it lives in the app target
# (../app/FortressImagesEngineImpl.swift, added with the package by plugins/with-mlx.js). This pod
# is the Expo module: it finds that engine at run time through the FortressImagesEngine protocol.
Pod::Spec.new do |s|
  s.name           = 'FortressImages'
  s.version        = '0.7.0'
  s.summary        = 'On-device image generation for The Fortress'
  s.description    = 'Status, image generation with progress and cancellation, and keeping model files out of backups.'
  s.license        = { :type => 'Private', :text => 'Part of The Fortress.' }
  s.author         = 'The Fortress'
  s.homepage       = 'https://github.com/Triumph8/The-Fortress'
  s.platforms      = { :ios => '17.0' }
  s.swift_version  = '5.9'
  s.source         = { :git => 'https://github.com/Triumph8/The-Fortress.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.source_files = ['FortressImagesModule.swift']
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
