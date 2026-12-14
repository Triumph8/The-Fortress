# Apple's on-device model (FoundationModels) for The Fortress. The app supports iOS 17+ (16.4+ before M6), and the
# framework exists only from iOS 26, so it is weak-linked: on older systems the module loads and
# reports "ios-too-old" instead of the app failing to start.
Pod::Spec.new do |s|
  s.name           = 'FortressFoundationModels'
  s.version        = '0.5.0'
  s.summary        = "Apple's on-device language model for The Fortress"
  s.description    = 'Availability, streaming replies, cancellation and guided (structured) generation through FoundationModels.'
  s.license        = { :type => 'Private', :text => 'Part of The Fortress.' }
  s.author         = 'The Fortress'
  s.homepage       = 'https://github.com/Triumph8/The-Fortress'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => 'https://github.com/Triumph8/The-Fortress.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.weak_frameworks = 'FoundationModels'

  # Core/ is plain Swift over FoundationModels, also built and tested on its own by Package.swift
  # (which, like Tests/, must stay out of the pod: name the files rather than *.swift).
  s.source_files = ['FortressFoundationModelsModule.swift', 'Core/*.swift']
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
