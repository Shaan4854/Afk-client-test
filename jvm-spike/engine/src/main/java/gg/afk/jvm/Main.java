package gg.afk.jvm;

import java.io.*;
import java.nio.file.*;

/** Desktop/CI launcher: java -jar ... [dataDir] [port]. Android uses BotService instead. */
public final class Main {
    public static void main(String[] args) throws Exception {
        if (args.length > 0 && args[0].equals("selftest")) { selftest(); return; }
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

    /** Generic captcha wording must be flagged; ordinary chat must not. */
    static void selftest() {
        String[] yes = {"Please type the captcha displayed on the map", "[LimboFilter] Enter the captcha code in chat", "Bot-Filter: you must verify you are not a bot",
            "Kicked: failed captcha verification", "Wrong answer, try again", "AntiBot check: solve the captcha", "You have to pass the verification (Sonar)"};
        String[] no = {"Welcome to the server!", "<Steve> hello", "Steve joined the game", "Your balance is 100 coins", "Daily reward claimed"};
        int bad = 0;
        for (String s : yes) if (!Text.looksLikeCaptcha(s)) { System.out.println("MISSED: " + s); bad++; }
        for (String s : no) if (Text.looksLikeCaptcha(s)) { System.out.println("FALSE POSITIVE: " + s); bad++; }
        System.out.println(bad == 0 ? "selftest ok" : "selftest FAILED");
        if (bad != 0) System.exit(1);
    }
}
