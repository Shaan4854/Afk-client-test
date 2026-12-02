package com.afk.client

object NodeBridge {
    init { System.loadLibrary("c++_shared"); System.loadLibrary("node"); System.loadLibrary("afknode") }
    external fun startNode(arguments: Array<String>): Int
}
