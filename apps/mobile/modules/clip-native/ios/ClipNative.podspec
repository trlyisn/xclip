Pod::Spec.new do |s|
  s.name                  = 'ClipNative'
  s.version               = '1.0.0'
  s.summary               = 'Zero-pod native iOS Expo module for xclip.lol'
  s.description           = 'Provides iOS 16+ UIPasteControl, CryptoKit E2EE primitives, ImageIO transcoding, AVFoundation QR scanning, and UIScene-safe App Switcher privacy blur.'
  s.license               = 'MIT'
  s.author                = 'xclip.lol'
  s.homepage              = 'https://xclip.lol'
  s.ios.deployment_target = '16.4'
  s.source                = { git: '' }
  s.static_framework      = true
  s.swift_version         = '5.9'

  s.dependency 'ExpoModulesCore'

  s.frameworks = [
    'UIKit',
    'UniformTypeIdentifiers',
    'ImageIO',
    'AVFoundation',
    'Foundation',
    'Security'
  ]

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = '**/*.{h,m,mm,swift}'
end
