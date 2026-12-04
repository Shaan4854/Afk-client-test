cmake_minimum_required(VERSION 3.18)
project(afknode)
set(NODE_DIR ${CMAKE_SOURCE_DIR}/../nodemobile)
add_library(node SHARED IMPORTED)
set_target_properties(node PROPERTIES IMPORTED_LOCATION ${NODE_DIR}/bin/${ANDROID_ABI}/libnode.so)
add_library(afknode SHARED native-lib.cpp)
target_include_directories(afknode PRIVATE ${NODE_DIR}/include/node)
# 16 KB page-size devices (Android 15+): our own shim must be linked 16 KB-aligned.
# NOTE: this aligns ONLY libafknode.so; libnode.so itself still ships 4 KB-aligned
# (nodejs-mobile v18.20.4), which is why Local mode stays gated on 16 KB devices.
target_link_options(afknode PRIVATE "-Wl,-z,max-page-size=16384" "-Wl,-z,common-page-size=16384")
target_link_libraries(afknode node log)
