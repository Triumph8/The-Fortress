# Documents on the iPhone for The Fortress: PDF text and details (PDFKit) and text recognition
# (Vision) for images and scanned pages. Both frameworks are part of iOS; nothing is downloaded
# and nothing leaves the device.
Pod::Spec.new do |s|
  s.name           = 'FortressDocuments'
  s.version        = '0.5.0'
  s.summary        = 'PDF text and on-device text recognition for The Fortress'
  s.description    = 'Reads the text layer and details of PDFs with PDFKit, and recognises text in images and scanned PDF pages with Vision.'
  s.license        = { :type => 'Private', :text => 'Part of The Fortress.' }
  s.author         = 'The Fortress'
  s.homepage       = 'https://github.com/Triumph8/The-Fortress'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => 'https://github.com/Triumph8/The-Fortress.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'PDFKit', 'Vision', 'ImageIO'

  # Core/ is plain Swift over PDFKit and Vision, also built and tested on its own by Package.swift
  # (which, like Tests/, must stay out of the pod: name the files rather than *.swift).
  s.source_files = ['FortressDocumentsModule.swift', 'Core/*.swift']
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
