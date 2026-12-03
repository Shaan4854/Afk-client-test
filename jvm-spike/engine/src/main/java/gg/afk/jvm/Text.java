package gg.afk.jvm;

import net.kyori.adventure.text.*;

/** Component -> plain text, without pulling in the adventure plain serializer. */
final class Text {
    private Text() {}

    static String plain(Component c) {
        if (c == null) return "";
        StringBuilder sb = new StringBuilder();
        walk(c, sb);
        return sb.toString();
    }

    private static void walk(Component c, StringBuilder sb) {
        if (c instanceof TextComponent t) sb.append(t.content());
        else if (c instanceof TranslatableComponent t) {
            sb.append(t.key());
            if (!t.arguments().isEmpty()) {
                sb.append(" [");
                boolean first = true;
                for (var a : t.arguments()) {
                    if (!first) sb.append(", ");
                    first = false;
                    walk(a.asComponent(), sb);
                }
                sb.append("]");
            }
        } else if (c instanceof KeybindComponent k) sb.append(k.keybind());
        else if (c instanceof ScoreComponent s) sb.append(s.name());
        else if (c instanceof SelectorComponent s) sb.append(s.pattern());
        for (Component ch : c.children()) walk(ch, sb);
    }

    /** Generic anti-bot / captcha wording (LimboFilter, Sonar, AntiBot plugins, ...). The bot never answers; it only raises a flag for a human. */
    static boolean looksLikeCaptcha(String s) {
        String l = s.toLowerCase();
        return l.contains("captcha") || l.contains("verif") || l.contains("displayed on the map")
                || l.contains("sonar") || l.contains("wrong answer") || l.contains("bot-filter")
                || l.contains("botfilter") || l.contains("bot filter") || l.contains("antibot")
                || l.contains("anti-bot") || l.contains("not a bot") || l.contains("limbofilter");
    }

    static boolean looksLikeSuccess(String s) {
        String l = s.toLowerCase();
        return l.contains("success") || l.contains("passed") || l.contains("verified");
    }
}
