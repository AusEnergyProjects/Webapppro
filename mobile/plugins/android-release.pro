# Expo derives JS error codes from the concrete exception's simple name.
# Merging or renaming DatabaseNotFoundException breaks first sign-in.
-keep class expo.modules.** extends expo.modules.kotlin.exception.CodedException

# AppLoaderProvider looks up this class by its Android manifest name.
-keep class expo.modules.adapters.react.apploader.RNHeadlessAppLoader {
    public <init>();
}
