# Expo derives JS error codes from the concrete exception's simple name.
# Merging or renaming DatabaseNotFoundException breaks first sign-in.
-keep class expo.modules.** extends expo.modules.kotlin.exception.CodedException

# AppLoaderProvider looks up this class by its Android manifest name.
-keep class expo.modules.adapters.react.apploader.RNHeadlessAppLoader {
    public <init>();
}

# LocationTaskOptions uses Expo's reflection path. R8 removed the annotation
# descriptor and replaced the JS options conversion with a null throw in build 27.
-keep @interface expo.modules.kotlin.records.Field { *; }
-keep @interface expo.modules.kotlin.records.Required { *; }
-keep class expo.modules.kotlin.records.ReflectionRecordConversionStrategy** { *; }
