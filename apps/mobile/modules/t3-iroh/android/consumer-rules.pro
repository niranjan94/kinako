# iroh's bindings are reached by name from native code, through JNA.
-keep class com.sun.jna.** { *; }
-keep class computer.iroh.** { *; }
-dontwarn java.awt.**
