#include <jni.h>
#include <string>
#include <cstdlib>
#include <cstring>
#include <android/log.h>
#include "node.h"

extern "C" JNIEXPORT jint JNICALL
Java_com_afk_client_NodeBridge_startNode(JNIEnv *env, jobject, jobjectArray arguments) {
    jsize n = env->GetArrayLength(arguments);
    int total = 0;
    for (int i = 0; i < n; i++) {
        jstring s = (jstring)env->GetObjectArrayElement(arguments, i);
        total += env->GetStringUTFLength(s) + 1;
    }
    char *buf = (char *)calloc(total, 1);
    char **argv = (char **)malloc(sizeof(char *) * n);
    char *cur = buf;
    for (int i = 0; i < n; i++) {
        jstring s = (jstring)env->GetObjectArrayElement(arguments, i);
        const char *c = env->GetStringUTFChars(s, 0);
        strcpy(cur, c);
        argv[i] = cur;
        cur += strlen(c) + 1;
        env->ReleaseStringUTFChars(s, c);
    }
    return jint(node::Start(n, argv));
}
