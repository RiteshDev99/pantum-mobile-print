cmake_minimum_required(VERSION 3.22.1)

project("pantum_jbig")

set(CMAKE_C_STANDARD 99)

add_library(
    pantum_jbig
    SHARED
    src/main/cpp/libjbig/jbig.c
    src/main/cpp/libjbig/jbig_ar.c
    src/main/cpp/pantum_jbig_jni.c
)

target_include_directories(
    pantum_jbig
    PRIVATE
    src/main/cpp/libjbig
)

find_library(
    log-lib
    log
)

target_link_libraries(
    pantum_jbig
    ${log-lib}
)

