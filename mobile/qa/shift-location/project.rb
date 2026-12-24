# Build only the simulator UI runner. TLink.app is already installed by simctl.
require 'xcodeproj'

project = Xcodeproj::Project.new('Shift.xcodeproj')
target = project.new_target(:ui_test_bundle, 'ShiftUITests', :ios, '16.4', nil, :swift)
target.source_build_phase.add_file_reference(project.main_group.new_file('ShiftUITests.swift'))
target.build_configurations.each do |config|
  config.build_settings['GENERATE_INFOPLIST_FILE'] = 'YES'
  config.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = 'example.tlink.ShiftUITests'
  config.build_settings['SWIFT_VERSION'] = '5.0'
  config.build_settings['TARGETED_DEVICE_FAMILY'] = '1'
end
project.save

scheme = Xcodeproj::XCScheme.new
scheme.configure_with_targets(nil, target)
scheme.save_as(project.path, target.name, true)
