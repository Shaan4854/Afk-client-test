package gg.afk.jvm;

import java.io.*;
import java.nio.file.*;

/** Desktop/CI launcher: java -jar ... [dataDir] [port]. Android uses BotService instead. */
public final class Main {
    public static void main(String[] args) throws Exception {
        File dir = new File(args.length > 0 ? args[0] : System.getProperty("java.io.tmpdir") + "/afk-jvm");
        int port = args.length > 1 ? Integer.parseInt(args[1]) : 8765;
        Engine e = new Engine(dir, name -> {
            try (InputStream in = Main.class.getResourceAsStream("/ui/" + name)) {
                if (in == null) throw new FileNotFoundException(name);
                return in.readAllBytes();
            }
        }, port);
        e.start();
        Runtime.getRuntime().addShutdownHook(new Thread(e::stopAll));
        Thread.currentThread().join();
    }
}
