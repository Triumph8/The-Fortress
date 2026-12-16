# On-device embeddings for The Fortress's semantic search: Apple's NaturalLanguage framework.
# The sentence embeddings iOS already has, and Apple's contextual embedding, whose files iOS fetches
# from Apple only when the owner asks (decision D20). No library text leaves the device.
Pod::Spec.new do |s|
  s.name           = 'FortressEmbeddings'
  s.version        = '0.5.0'
  s.summary        = 'On-device sentence embeddings for The Fortress'
  s.description    = 'Lists the sentence embeddings built into iOS and turns library passages and searches into vectors with them.'
  s.license        = { :type => 'Private', :text => 'Part of The Fortress.' }
  s.author         = 'The Fortress'
  s.homepage       = 'https://github.com/Triumph8/The-Fortress'
  s.platforms      = { :ios => '17.0' }
  s.swift_version  = '5.9'
  s.source         = { :git => 'https://github.com/Triumph8/The-Fortress.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'NaturalLanguage'

  # Core/ is plain Swift over NaturalLanguage, also built and tested on its own by Package.swift
  # (which, like Tests/, must stay out of the pod: name the files rather than *.swift).
  s.source_files = ['FortressEmbeddingsModule.swift', 'Core/*.swift']
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
