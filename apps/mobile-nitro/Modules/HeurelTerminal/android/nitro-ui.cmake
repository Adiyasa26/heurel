set(HEUREL_REPO_ROOT "${CMAKE_CURRENT_LIST_DIR}/../../../../..")
set(HEUREL_GHOSTTY_JNILIBS "${HEUREL_REPO_ROOT}/apps/mobile/modules/heurel-terminal/android/src/main/jniLibs")

add_library(heurel-ghostty-vt SHARED IMPORTED)
set_target_properties(
  heurel-ghostty-vt
  PROPERTIES IMPORTED_LOCATION "${HEUREL_GHOSTTY_JNILIBS}/${ANDROID_ABI}/libghostty-vt.so"
)

target_include_directories(
  HeurelTerminal
  PRIVATE "${HEUREL_REPO_ROOT}/native/libghostty-vt/include"
)

target_link_libraries(HeurelTerminal heurel-ghostty-vt log)

# HeurelTerminal is linked into NitroUIRuntime as a STATIC archive without --whole-archive,
# so lld drops HeurelTerminalJni.cpp.o because its Java_* JNI exports are only resolved via dlsym.
target_sources(
  NitroUIRuntime
  PRIVATE "${CMAKE_CURRENT_LIST_DIR}/src/main/cpp/HeurelTerminalJni.cpp"
)
target_include_directories(
  NitroUIRuntime
  PRIVATE "${HEUREL_REPO_ROOT}/native/libghostty-vt/include"
)
target_link_libraries(NitroUIRuntime PRIVATE heurel-ghostty-vt log)
