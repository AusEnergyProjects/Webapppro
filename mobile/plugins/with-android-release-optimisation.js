// Expo config plugins run as CommonJS during prebuild.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AndroidConfig, withGradleProperties, withAppBuildGradle } = require('expo/config-plugins');

module.exports = function withAndroidReleaseOptimisation(config) {
  config = withGradleProperties(config, mod => {
    AndroidConfig.BuildProperties.updateAndroidBuildProperty(
      mod.modResults, 'android.enableMinifyInReleaseBuilds', 'true',
    );
    return mod;
  });

  return withAppBuildGradle(config, mod => {
    // SDK 57's default proguard-android.txt disables optimisation even with R8 enabled.
    const gradle = mod.modResults;
    const defaultRules = /getDefaultProguardFile\((['"])proguard-android(?:-optimize)?\.txt\1\)/;
    if (!defaultRules.test(gradle.contents)) {
      throw new Error('Check the Android release rules in the new Expo Gradle template before publishing.');
    }
    gradle.contents = gradle.contents.replace(defaultRules, 'getDefaultProguardFile("proguard-android-optimize.txt")');
    const expoRules = '"../../plugins/android-release.pro"';
    if (!gradle.contents.includes(expoRules)) {
      gradle.contents = gradle.contents.replace(defaultRules, `$&, ${expoRules}`);
    }
    return mod;
  });
};
