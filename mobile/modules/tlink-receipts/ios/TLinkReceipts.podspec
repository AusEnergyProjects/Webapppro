Pod::Spec.new do |s|
  s.name = 'TLinkReceipts'
  s.version = '1.0.0'
  s.summary = 'On-device receipt recognition for TLink expenses'
  s.license = { :type => 'Proprietary' }
  s.author = 'Australian Energy Assessments'
  s.homepage = 'https://ausenergyassessments.com'
  s.source = { :git => '' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.frameworks = 'ImageIO', 'Vision'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
